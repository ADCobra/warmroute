# RFC 0001: WarmRoute as a platform for many cities

- **Status:** Implemented (demo), proposed for production
- **Authors:** WarmRoute team
- **Date:** 2026-12-19
- **Related:** ADRs 0001–0015, [threat model](../threat-model.md), [SLOs](../slo.md), [runbooks](../runbooks/README.md)

## 1. Summary
WarmRoute started as one city's tool: a coordinator sees shelters' needs, volunteers claim bundles, and the planner decides where each bundle goes. This RFC turns it into a platform that many NGO networks in many cities can share safely, that keeps working with poor signal, that can explain and replay every decision, and that plans for the night that might happen, not only the one reported so far.

## 2. Goals and non-goals
**Goals**
1. A bundle is never double-claimed, under any interleaving, failure or retry (proved on a model, tested on the code).
2. Every change is recorded, auditable and replayable ("rewind the night").
3. Phones update within 2 s of a change without polling.
4. Volunteers can work offline; their taps are applied once, in order, with clear outcomes.
5. Tenants (NGO networks) are isolated; people can do only what their role allows.
6. Coordinators can test "what if" before acting, against uncertainty.
7. Shelters without smartphones can check in; government relief cells get open data.
8. The whole thing runs in a browser with no AWS account, using the same engine.

**Non-goals:** payments or donations handling; routing volunteers turn by turn; storing personal data about people in shelters (only counts).

## 3. Architecture

See the diagram in [architecture.md](../architecture.md).

The engine (`shared/engine`) is pure TypeScript with a `Store` interface and runs unchanged in Lambda, in tests (memory) and in the browser (localStorage). AWS services are adapters with local fallbacks.

## 4. Design

### 4.1 Claims (consistency)
One item per bundle, each with its own revision; a claim is a conditional transaction on that item that also stores the journal entry and the idempotency receipt (ADR 0008). The claim guard re-checks the bundle's status, version and expiry inside DynamoDB. `formal/ClaimProtocol.tla` models phones that read, write conditionally, lose acknowledgements and retry; the invariants are *NoDoubleClaim*, *WinnerOwns* and *OneWrite*, plus the liveness property that every phone gets an answer. The same state machine is explored exhaustively in `backend/test/model.test.ts` (and in the app) and a mutation without the revision check is shown to fail.

### 4.2 Event sourcing and CQRS
Commands append to a journal in the same write as the state (ADR 0003). Replay runs the journal through the engine with the recorded clock and forecast; a test checks equality with the live state at every point. Read models (per volunteer, per shelter, per hour) are projections; in AWS the projector also files the log in S3.

### 4.3 Real-time
WebSocket push from the stream (ADR 0006); BroadcastChannel in the browser mock; polling as a fallback.

### 4.4 Offline-first
HLC-stamped taps, `/sync` batches applied in clock order, LWW headcounts, and explicit conflict rules (ADR 0004).

### 4.5 Multi-tenancy and security
Pool model with tenant-prefixed keys; Cognito groups as roles; least-privilege IAM per function and per city (ADR 0014); WAF on sign-in; open endpoints limited to open data and signed webhooks (ADR 0005, threat model).

### 4.6 Planning under uncertainty
Monte Carlo what-if with a seeded generator; robust P80 plan suggested only when it lowers the bad-night shortfall (ADR 0007). The live planner remains the min-cost-flow optimiser.

### 4.7 Data and ML
Journal → Firehose → S3 (Parquet, partitioned by tenant and day) → Glue table with partition projection → Athena workgroup with saved queries. Demand forecast: least squares on the lake sample, P10/P50/P90 per shelter. A SageMaker or Bedrock model can replace it behind the same `GET /insights` contract.

### 4.8 Reliability
SLOs with burn-rate alarms; canary deploys with automatic rollback; chaos store wrapper (tests and a `Chaos` stack parameter for game days); k6 thresholds that encode the SLOs.

## 5. Alternatives considered
- **AppSync instead of WebSocket API.** Richer subscriptions, but a second API style next to REST. Rejected for now.
- **Events table as the only source of truth (state derived on read).** Makes every read a replay; keeping the live items as well makes a read one query.
- **Full CRDT for claims.** A claim needs one winner; CRDTs give convergence, not consensus.
- **Silo (stack per tenant).** Strongest isolation, highest cost. Kept as an option for a large tenant.
- **Step Functions for the evening job.** One Lambda call with retries and a DLQ is enough.

## 6. Scaling
The first version kept a city in one item. It now has one item per bundle and shelter (ADR 0008) and plans in the background (ADR 0009). Cities share no keys, so they scale apart; more cities mean more cells (ADR 0010). A single city is limited by one DynamoDB partition, about 1,000 write units a second. A district beyond that splits by zone.

## 7. Rollout
1. Deploy with `AuthMode=demo` and sandboxes (hackathon).
2. Create the Cognito users per tenant; switch to `AuthMode=cognito`.
3. Point WhatsApp/IVR providers at the webhooks with `IntegrationSecretParam` set.
4. Run a k6 `night` profile and a chaos game day on staging; check the SLO dashboard.

## 8. Open questions
- Who verifies a new NGO before it becomes a tenant?
- Should open data be delayed (e.g. one hour) to avoid pointing people at a specific footpath camp in real time?
- Weather per tenant city (today the forecast uses Ranchi's coordinates for every tenant).
