# Architecture

```mermaid
flowchart LR
  subgraph People
    V[Volunteers and coordinators<br/>installable web app, offline queue]
    W[WhatsApp and phone<br/>signed webhooks]
    P[Public, press, relief cells]
  end
  R53[Route 53<br/>failover by health check]
  CF[CloudFront<br/>open data and status, Brotli]
  subgraph Cell["One cell, one group of cities: Mumbai, ap-south-1"]
    AM[Amplify Hosting<br/>web app]
    CG[Cognito + WAF]
    API[API Gateway<br/>HTTP API]
    L[Lambda API<br/>arm64, canary releases]
    STS[IAM TenantRole<br/>one session per city]
    DB[(DynamoDB<br/>one item per bundle and shelter)]
    OPT[Lambda optimiser<br/>one plan per city every 2 s]
    PRJ[Lambda projector]
    WS[API Gateway<br/>WebSocket API]
    Q[(SQS check-ins<br/>fair by city)]
    WK[Lambda check-in worker]
    BR[Bedrock<br/>Haiku, then a larger Claude]
    FH[Data Firehose] --> S3[(S3 Parquet)] --> AT[Glue + Athena]
    SNS[SNS alerts]
    DLQ[(SQS dead letters)]
    EB[EventBridge<br/>every minute, and 4, 7, 10 PM]
  end
  subgraph Standby["Standby: Hyderabad, ap-south-2"]
    API2[Same stack<br/>background work off]
    DB2[(DynamoDB replica)]
  end
  V --> AM
  V -->|sign in| CG
  V --> R53 --> API --> L
  R53 -.->|if Mumbai fails| API2 --> DB2
  P --> CF --> API
  CF -.->|on 5xx| API2
  W --> API
  L --> STS -->|only TENANT#city keys| DB
  L -->|queue check-ins| Q --> WK --> BR
  WK --> DB
  DB -->|stream: plan = 1| OPT -->|conditional moves| DB
  OPT --> SNS
  DB -->|stream: all changes| PRJ --> FH
  PRJ --> WS -->|about 1 KB per change| V
  EB --> L
  Q & OPT & PRJ -.->|after retries| DLQ
  DB -.->|global table| DB2
```

The path of one claim: the phone calls the API, the function takes a database session for that city, reads that bundle, and writes the bundle, a journal entry and a receipt in one conditional transaction. Nothing else has to finish before the volunteer gets an answer. A moment later the stream updates every open screen.

**The back office.** Night plans, webhooks, flags, costs and erasure requests run in a second function, `Office`, behind the same API. It drafts plans with Bedrock through a queue, asks Amazon Location for the route matrix, seals private fields with KMS, and reads its flags from AppConfig. Partner webhooks leave through their own SQS queue.

## Decisions and what they cost us

| Choice | We gain | We accept | ADR |
|---|---|---|---|
| One item per bundle | Claims never block each other | Reading a city is a query; 90 moves per plan | [0008](adr/0008-one-item-per-bundle.md) |
| Plan after the answer, not before | Fast writes, one plan for many changes | Destinations a few seconds old | [0009](adr/0009-async-optimiser.md) |
| Cells | A failure stays in one group of cities | Fixed cost per cell; moving a city is manual | [0010](adr/0010-cells.md) |
| Active-passive regions | Never two winners for one bundle | A person completes the failover | [0011](adr/0011-active-passive-regions.md) |
| Cache only public data | Public traffic cannot slow volunteers | Public numbers up to a minute old | [0012](adr/0012-edge-reads.md) |
| Queue check-ins | A rush cannot overload the API | Check-ins appear a few seconds later | [0013](adr/0013-checkin-queue.md) |
| A database session per city | AWS refuses another city's data | One extra call on a cold start | [0014](adr/0014-tenant-sessions.md) |
| Parquet through Firehose | Cheap history queries | Up to 15 minutes' delay | [0015](adr/0015-parquet-lake.md) |
| A person approves the AI plan | No model decides who gets a blanket | Someone must read it | [0016](adr/0016-night-plan-approved-by-a-person.md) |
| A chat helper that only reads | A question can never change anything | It points to the page instead of doing the job | [0022](adr/0022-chat-helper-reads-only.md) |
| Mask first, then seal with KMS | Reading the table is not enough | A key per cell; some harmless words hidden | [0017](adr/0017-sealed-fields.md) |
| Flags and hourly switchback | New planners tried safely | Two plans per change during a test | [0018](adr/0018-flags-and-switchback.md) |
| Routes after the fair plan | Distance never beats fairness | Not the shortest possible driving | [0019](adr/0019-routes-after-the-plan.md) |
| A separate back-office function | Extras cannot slow a claim | Two API functions | [0021](adr/0021-back-office-and-seasons.md) |
| Serverless, no VPC | Almost nothing to pay when idle | AWS limits and cold starts | [cost model](cost-model.md) |

## Environments

| | demo | staging | prod |
|---|---|---|---|
| Cells | 1 | 1 | one per city group |
| Standby region, edge cache | no | yes | yes |
| Sign-in and signed webhooks | no | yes | required by the template |
| Fault injection | allowed | allowed | refused by the template |

All three use the same template (`infra/environments.json`, `infra/cells.json`).
