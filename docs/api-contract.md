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
| POST | `/bundles/{id}/pickup` | `{ volunteerId }` | `Bundle` | `400` if not claimed by this volunteer |
| POST | `/bundles/{id}/deliver` | `{ volunteerId, requestId }` | `Bundle` | `400` if not in transit with this volunteer |
| POST | `/bundles/{id}/release` | `{ volunteerId }` | `Bundle` | `400` if not this volunteer's |
| POST | `/shelters/{id}/external-donation` | `{ item, quantity, requestId }` | `State` | |
| POST | `/demo/reset` | | `State` | |
| POST | `/demo/forecast` | `{ minTempC }` | `State` | |
| POST | `/shelters/{id}/checkin` | `{ text }` | `CheckinProposal` (changes nothing) | `400 INVALID_CHECKIN` |
| POST | `/shelters/{id}/headcount` | `{ people, kind, requestId }` | `State` | `400 INVALID_HEADCOUNT` |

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
- `requestId` makes claim, deliver and external-donation idempotent.
- Expiry is checked inside the claim condition using `claimExpiresAt`; DynamoDB TTL is not used for it.
  A 1-minute EventBridge rule releases expired claims and re-runs allocation.

## Allocation rules

Re-run after every change. Pure function, no LLM (`shared/engine/allocate.ts`).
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
