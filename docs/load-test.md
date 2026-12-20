# Load test results

Run on 19 December 2026 against the **local API on a Mac**, with the production write path and an in-memory table. This shows that the code keeps up and never double-claims. It says nothing about AWS latency, which adds the network, Lambda and DynamoDB. Run the same command against the deployed API for that.

Mix: 40% reading the state, 55% claiming and releasing, 5% donations, over 50 cities. Requests start on schedule whether or not earlier ones have finished, so delays are not hidden.

| | 200 requests/s for 30 s | 1,000 requests/s for 20 s |
|---|---:|---:|
| Requests | 6,000 | 20,000 |
| p50 | 2.8 ms | 2.1 ms |
| **p95** | **12.0 ms** | **17.6 ms** |
| p99 | 31.1 ms | 39.6 ms |
| p95, claims only | 19.1 ms | 21.3 ms |
| Claims refused, already taken (409) | 217 | 843 |
| Unexpected errors | 0 | 0 |
| Read / write units per 1,000 requests | 9,553 / 4,964 | 11,545 / 5,116 |

**Cost per 1,000 requests: $0.0063**, for API Gateway, Lambda (40 ms assumed) and DynamoDB at Mumbai prices, with no free allowance.

100 people claiming one bundle at once: 1 succeeded, 99 were rejected.

```bash
cd backend && npm run local
node scripts/load-test.mjs http://127.0.0.1:8787 --rate 200 --seconds 30
node scripts/race-test.mjs http://127.0.0.1:8787
```

On AWS the API is limited to 100 requests a second per cell by default, so use `--rate 80` or raise the limit in `infra/template.yaml` first. Each test city is a private sandbox that expires after 3 days.
