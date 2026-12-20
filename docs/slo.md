# Service level objectives

| SLI | Objective (30 days) | Measured by |
|-----|---------------------|-------------|
| Availability: share of API requests that do not return 5xx | **99.5%** | API Gateway `5xx` / `Count` |
| Claim latency: p95 of `POST /bundles/{id}/claim` | **< 1.5 s** | `WarmRoute/Latency` (EMF), k6 |
| Freshness: phones see a committed change | **< 2 s** for 99% | WebSocket push from the projector |
| Correctness: bundles with two owners | **0, always** | model check, race test, k6 `double_claims` |

Lost claim races (409) are correct behaviour, not errors.

## Error budget
0.5% of requests over 30 days. At 20,000 requests a night that is about 3,000 failed requests a month.

## Alerts (multi-window burn rate)
| Alarm | Window | Fires when the 5xx ratio exceeds | Budget burnt | Action |
|-------|--------|---------------------------------|--------------|--------|
| `SloFastBurnAlarm` | 1 h | 14.4 × 0.5% = 7.2% | 2% in an hour | Page (ops topic) |
| `SloSlowBurnAlarm` | 6 h | 6 × 0.5% = 3% | 5% in six hours | Ticket |

## When the budget is spent
Freeze feature deploys until it recovers; spend the time on the top error from the dashboard's log query. Canary deploys (10% for 5 minutes, automatic rollback on `CanaryErrorsAlarm` or `Api5xxAlarm`) protect the budget during releases.

## Testing against the SLOs
- `node scripts/load-test.mjs <url>` (no install needed): p50, p95 and p99 per operation and cost units. Results in [load-test.md](load-test.md).
- `npm run load-test` (k6, `backend/scripts/load.k6.js`): thresholds encode the SLOs and fail the run on a miss.
- `npm run chaos-test`: 100 racing claims with injected lost races, errors, lost acknowledgements and delays.
- In the app: **More → Reliability** shows the browser's own SLIs and lets you switch chaos on.
