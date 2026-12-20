# WarmRoute API contract

The source of truth is [`shared/contract.ts`](../shared/contract.ts). This page explains it.
Change either file only with the team's agreement.

## Ownership

| Folder | Owner |
|---|---|
| `frontend/` | Claude |
| `backend/`, `infra/` | Codex |
| `shared/`, `docs/` | Changes need the user's OK |

## Endpoints

All bodies are JSON. CORS is on. Base URL comes from `VITE_API_URL` in the frontend.

| Method | Path | Body | Success | Errors |
|---|---|---|---|---|
| GET | `/state` | | `State` | |
| POST | `/bundles/{id}/claim` | `{ volunteerId, requestId }` | `Bundle` | `409 { error: "ALREADY_CLAIMED", alternativeBundleId? }` |
| POST | `/bundles/{id}/pickup` | `{ volunteerId, requestId? }` | `Bundle` | `400` if not claimed by this volunteer |
| POST | `/bundles/{id}/deliver` | `{ volunteerId, requestId }` | `Bundle` | `400` if not in transit with this volunteer |
| POST | `/bundles/{id}/release` | `{ volunteerId, requestId? }` | `Bundle` | `400` if not this volunteer's |
| POST | `/shelters/{id}/external-donation` | `{ item, quantity, requestId }` | `State` | |
| POST | `/demo/reset` | `{ requestId? }` | `State` | |
| POST | `/demo/forecast` | `{ minTempC, requestId? }` | `State` | |
| POST | `/shelters/{id}/checkin` | `{ text }` | `CheckinProposal` (changes nothing) | `400 INVALID_CHECKIN` |
| POST | `/shelters/{id}/headcount` | `{ people, kind, requestId }` | `State` | `400 INVALID_HEADCOUNT` |
| POST | `/demo/forecast-check` | `{ minTempC?, requestId? }` | `State` (fetches tonight's forecast, or uses `minTempC`, and re-plans; run by EventBridge at 4, 7 and 10 PM IST) | `400 INVALID_TEMPERATURE` |
| POST | `/routes` | `{ pointId, shelterId }` | `RouteInfo` (Amazon Location Service road route, or a straight-line estimate) | `404 ROUTE_NOT_FOUND` |
| POST | `/bundles/{id}/photo-upload` | `{ volunteerId, contentType }` | `PhotoUpload` (presigned S3 PUT, 5 min) | `400` unless this volunteer is delivering it; `501` without a bucket |
| POST | `/bundles/{id}/photo` | `{ volunteerId, key, requestId? }` | `Bundle` with `photo` | `400` unless delivered by this volunteer and the key belongs to this bundle |
| POST | `/bundles/{id}/photo-view` | | `PhotoView` (presigned S3 GET, 10 min) | `404 NO_PHOTO` |
| GET | `/events` | | `EventsView` (journal, newest first, and read models) | `403` for volunteer / shelter |
| POST | `/events/replay` | `{ seq }` | `State` right after entry `seq` (read-only) | `400 INVALID_SEQ` |
| POST | `/sync` | `{ deviceId, ops: SyncOp[] }` (≤ 50) | `SyncResult` | `400 INVALID_SYNC` |
| POST | `/whatif` | `WhatIfRequest` | `WhatIfResult` (read-only) | |
| GET | `/insights` | | `InsightsView` | |
| POST | `/inbox/{id}/confirm` · `/dismiss` | `{ requestId }` | `State` | `404`, `409 ALREADY_RESOLVED` |
| POST | `/integrations/whatsapp` | `{ from, text }` + `x-signature` | `{ accepted, reply }` | `401 BAD_SIGNATURE` |
| POST | `/integrations/ivr` | `{ from, digits }` + `x-signature` | `{ accepted, reply }` | `401 BAD_SIGNATURE` |
| GET | `/open/v1/shelters` · `/open/v1/needs.csv` | | open data (CC BY 4.0) | |
| GET | `/tenants` | | `TenantInfo[]` | |
| POST | `/tours` | `{ volunteerId?, start? }` | `TourPlan`: tonight's multi-stop routes | |
| GET | `/lite` | | `LiteView`: a volunteer's evening in under 1 KB | |
| POST | `/briefing/draft` · `/briefing/{id}/{decision}` | | drafts the night plan; a coordinator approves or rejects it | `403` for other roles |
| GET | `/ai-log` | | `AiLogView` | `403` for volunteer / shelter |
| POST | `/inbox/{id}/reveal` | | the original message; opening it is logged | `403` unless coordinator |
| POST | `/volunteers/{id}/forget` | | erases a volunteer | refused while they hold a bundle |
| GET | `/flags` · `/experiments` · `/costs` | | `FlagsView`, `ExperimentView`, `CostsView` | |
| GET, POST | `/webhooks`, `/webhooks/{id}/test`, `/webhooks/{id}/delete` | | `WebhooksView` | `403` unless coordinator |

[openapi.yaml](openapi.yaml) has the exact bodies, roles and errors, and the contract tests check it against the server.

The platform endpoints are also described in [openapi.yaml](openapi.yaml).

**Journal.** Every committed write appends a `JournalEntry` to the demo's journal in the same conditional write
(`State.journalSeq` is the latest). Replays of an idempotent request add nothing. See ADR 0003.

**Tenants and roles.** With Cognito, the tenant and role come from the token (`custom:tenant`, `cognito:groups`).
In the demo, `x-warmroute-tenant` (`ranchi`, `dhanbad`), `x-warmroute-role` (`coordinator`, `volunteer`, `shelter`,
`viewer`) and `x-warmroute-user` stand in. A role that may not do something gets `403 FORBIDDEN`; an unknown tenant
gets `403 UNKNOWN_TENANT`. Without these headers the caller is the Ranchi coordinator, as before.

**Offline sync.** `POST /sync` applies a phone's queued taps in hybrid-logical-clock order and answers each with
`applied`, `duplicate`, `reconciled`, `lost-race` (with `alternativeBundleId`), `superseded` or `rejected`. Headcounts
sent with `hlc` are last-writer-wins. See ADR 0004.

**Low-stock alerts.** After every change the engine compares coverage before and after. When a shelter drops below
`LOW_STOCK_RATIO` (half) of tonight's need for an item, it adds a `StockAlert` to `State.alerts`, logs it, and publishes
it to the Amazon SNS topic. Only the crossing alerts; a shelter that stays low does not alert again. A failed publish
never blocks the write.

**Impact.** Every re-plan stores `lastPlan.impact = { before, after }` (`PlanMetrics`: people kept warm, worst-off shelter coverage, gap between shelters, cold hours avoided). `before` keeps every bundle where it was headed after the triggering change; `after` is the new plan. `State.lastMove` keeps the last re-plan that moved a bundle.

**Offline volunteers.** The frontend queues claim, pick-up, deliver and cancel taps on the phone while there is no
connection and sends them together to `/sync` when it returns. Each tap gets its `requestId` and clock when it
happens, so a resend is safe.

**Idempotency keys.** Every write accepts an idempotency key: `requestId` in the body, or an `Idempotency-Key` header
(the body wins if both are sent). Keys are non-empty strings of up to 128 characters (`400 INVALID_ID` otherwise). The receipt is
written in the same DynamoDB transaction as the change, so a repeat with the same key returns the saved result and
changes nothing (`x-wr-outcome` says "Duplicate request"). The same key with a different body is
`400 REQUEST_ID_REUSED`. Receipts are scoped to the demo generation, so a reset starts fresh.

**Planner.** `State.planner` says which planner made tonight's plan: `method` (`min-cost-flow` or `greedy`),
`objective` and `greedyObjective`, `kmSaved`, `minCoverage` and a one-line `summary`. See [optimiser.md](optimiser.md).

**Sandboxes.** Send `x-warmroute-sandbox: <id>` (3 to 32 of `a-z 0-9 -`) to use a private copy of the demo.
Without it, requests use the shared `live` demo. Sandboxes expire after 3 days (DynamoDB TTL).

**Trace headers.** Every response carries `x-wr-store`, `x-wr-attempts`, `x-wr-conflicts`, `x-wr-outcome`
(URI-encoded) and `x-wr-ms`, which the "Under the hood" panel shows.

## Bundle lifecycle

```
available --claim--> claimed --pickup--> in_transit --deliver--> delivered
    ^                   |                    |
    +----release--------+                    |
    +----claim expires (15 min)              |
    +----release (cancel mid-route)----------+
```

- A claim is a conditional write: of N simultaneous claims on one bundle, exactly one succeeds.
- `requestId` (or the `Idempotency-Key` header) makes every write idempotent.
- Expiry is checked inside the claim condition using `claimExpiresAt`; DynamoDB TTL is not used for it.
  A 1-minute EventBridge rule releases expired claims and re-runs allocation.

## Allocation rules

Re-run after every change. Pure function, no LLM (`shared/engine/allocate.ts`). The rules below are the greedy
plan; the min-cost-flow optimiser (`shared/engine/optimise.ts`, [optimiser.md](optimiser.md)) then improves it and is
used only when it is strictly better and never less fair.
A fresh plan follows rules 1 to 5. Every later re-plan is **stable**: it starts from the current
destinations and only redirects a bundle when its shelter no longer needs it at all, or when it is
unclaimed and another shelter is behind by at least 15 percentage points of coverage. Claimed bundles
move only in the first case. `State.lastPlan` records what moved and how many stayed.

1. **Need** per shelter and item = total people x per-person rule (`ShelterStatus.need`).
   Per-person rule: below 5 °C, 2 per person; otherwise 1.
   **Covered** = received externally + delivered + in transit + allocated (`ShelterStatus.covered`).
   Remaining need = need − covered.
2. **Locked**: `delivered` and `in_transit` bundles stay with their shelter. A delivery is never undone.
3. **Fair minimum**: give the next bundle to the shelter with the lowest coverage ratio (covered ÷ need).
4. **Tie-breaks**: higher priority first (share of children and elderly; outdoor shelters rank higher), then shorter distance.
5. **Reason**: every allocation gets a plain-English reason built from the numbers.
