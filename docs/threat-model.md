# Threat model

Method: STRIDE per element, on the AWS deployment (`infra/template.yaml`). Reviewed 2026-12-19.

## What we protect
- **Shelter locations and headcounts.** People sleeping rough are vulnerable; exact counts of children at a named footpath camp must not be public.
- **Volunteer identities and phone numbers.**
- **Integrity of claims and deliveries.** A forged "delivered" means a shelter goes without blankets on a cold night.
- **Availability on cold nights**, when it matters most.

## Data flow
Phone (PWA) → API Gateway HTTP API (+ Cognito JWT) → Lambda (engine) → DynamoDB (one item per bundle, shelter and journal entry) → Stream → optimiser and projector Lambdas → S3 lake, WebSocket API → phones. Side paths: SNS alerts, S3 photos (presigned), Bedrock (check-in reading and night plans), Location routes, KMS, AppConfig, webhooks to partners, WhatsApp/IVR webhooks, open data API.

## Threats and mitigations

| # | STRIDE | Threat | Mitigation | Where |
|---|--------|--------|------------|-------|
| T1 | Spoofing | Someone claims or delivers as another volunteer | Cognito JWT; a volunteer may act only as their own `custom:volunteerId` | `authorize()` in service.ts |
| T2 | Spoofing | Forged WhatsApp / IVR webhook adds fake headcounts | HMAC-SHA256 over the raw body, constant-time compare; check-ins wait in the inbox for a coordinator | integrations.ts, platform.ts |
| T3 | Tampering | Two writers race and corrupt state | Conditional transaction on the bundle's own `rev`, receipts | ADR 0008 |
| T4 | Tampering | Replayed request applies twice | Idempotency receipts in the same transaction (kept as long as the demo); reusing a key with a different body is refused (400 REQUEST_ID_REUSED) | service.ts |
| T5 | Tampering | A tenant writes into another tenant | Tenant from token only; key prefix derived in one function; IAM refuses other cities' keys to the API itself | ADRs 0005, 0014 |
| T6 | Repudiation | "I never cancelled that" | Append-only journal with actor and request id; point-in-time recovery; S3 lake | ADR 0003 |
| T7 | Info disclosure | Open data leaks people's details | Open API returns shelter-level totals only: no volunteer data, no phone numbers, no free text | integrations.ts `openShelters` |
| T8 | Info disclosure | Caller phone numbers stored | Masked before storage (`+919xxxxx210`) | `maskPhone` |
| T9 | Info disclosure | Photos of people at shelters | Private bucket, block public access, presigned URLs for minutes, 7-day expiry | template PhotoBucket |
| T10 | Info disclosure | Prompt injection in a check-in message makes Bedrock emit wrong numbers | Bedrock output is schema-validated and bounded; a person confirms every check-in | bedrock.ts, inbox |
| T11 | DoS | Flood of requests on a cold night | API throttling (100 rps, burst 150), WAF rate rule on sign-in, Lambda concurrency; SLO burn alarms | template |
| T12 | DoS | Projector poison record blocks the stream | Bisect on error, 5 retries, partial batch failures, DLQ | template Projector |
| T13 | Elevation | Volunteer calls coordinator endpoints | Role matrix enforced in the engine for every action (tested: 403) | `ALLOWED` in service.ts |
| T14 | Elevation | User edits their own tenant attribute | `custom:tenant` is immutable and not in the client's write attributes | template UserPoolClient |
| T15 | Elevation | Over-broad Lambda IAM | Per-function policies scoped to one table, bucket prefix, topic or queue | template |
| T16 | Info disclosure | Live updates carry data to a phone in another city | With sign-in on, the socket needs a valid Cognito token and joins that token's city | ws.ts, ADR 0006 |
| T17 | Info disclosure | A shared cache serves private data | CloudFront forwards no cookies, sign-in or sandbox names, and serves only `/open` and `/tenants` | edge.yaml, ADR 0012 |
| T18 | DoS | A flood of check-ins from one city | Queue, fair by city, with limited workers | ADR 0013 |
| T19 | Info disclosure | The webhook secret leaks from a template or a log | SSM SecureString read at run time; if it cannot be read, webhooks are refused | config.ts |
| T20 | Info disclosure | Someone who can read the table reads check-in messages | Words masked; original sealed with KMS per city, opened only with a log entry, erased within a day | ADR 0017 |
| T21 | Info disclosure | A webhook address points into our own network | HTTPS only; private addresses refused when added and again when sending; no redirects | webhooks.ts |
| T22 | Spoofing | Forged webhook sent to a partner | Standard Webhooks signature with a timestamp; secret shown once and stored sealed | ADR 0020 |
| T23 | Tampering | The model invents a number or an instruction in the night plan | Read-only tools, number check, approval by a person, rules as fallback | ADR 0016 |
| T24 | Tampering | A bad flag change breaks planning | Gradual rollout, back by itself on an alarm; unreadable flags fall back to safe defaults | ADR 0018 |

## Residual risks
- Names in journal summaries stay for up to 90 days after an erasure request.
- `AuthMode=demo` trusts role headers. It is for the public hackathon demo only, with sandboxes and fictional data.
- The weather forecast is fetched from Open-Meteo; a wrong forecast changes need. The evening re-check and the coordinator's own cold-snap button limit the impact.
- WAF cannot attach to an HTTP API; the API relies on its throttles. Moving to a REST API or CloudFront would allow a web ACL on the API itself.
