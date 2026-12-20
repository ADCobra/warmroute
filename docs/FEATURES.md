# Advanced features, and how real each one is

Checked on 20 December 2026. Live demo: https://main.d1b4iaenv35567.amplifyapp.com

## Live on AWS

| Feature | What it does | Checked on AWS |
|---|---|---|
| Atomic claims | A conditional DynamoDB transaction on one item per bundle, so a bundle cannot be claimed twice | 100 claims at once: 1 success, 99 rejections |
| Idempotent requests | A repeated request returns the saved result and changes nothing | The same claim sent twice was counted once |
| Retries with random waits | The app asks again when AWS is too busy | Tested against the live API. **The site needs one more deploy to get it** |
| Event sourcing | Every change is written to a journal in the same transaction; any moment can be replayed | Journal and rewind page |
| CQRS and live updates | A DynamoDB stream feeds a projector, which pushes changes to phones over WebSocket | Messages received during a delivery |
| Background planner | Min-cost flow plans all bundles together and is used only when it beats the simple rules | Re-planned after a donation and a cold snap |
| Queues and dead letters | Check-ins and night plans wait in SQS; failures are kept | WhatsApp-style check-in went through the queue |
| City isolation | Every request uses a short IAM session that can reach only one city's keys | In use on every request |
| Field encryption | Original check-in messages are sealed with KMS | Sealed message stored |
| Feature flags | AWS AppConfig, polled once a minute | Flags served from AppConfig |
| SLOs and burn-rate alarms | Alarms on how fast the error budget is used | Three alarms fired when our 100-claim test overloaded the account |
| Tracing and cost per request | X-Ray, JSON logs, and a price on every request | Traces and cost page |
| Multi-stop routing | Vehicle routing with capacity and time windows, on Amazon Location road times | 71 km shared, 213 km as separate trips (sample data) |
| Offline sync | Taps are saved on the phone and sent in order | Two offline claims sent to the live API |
| Photo uploads | Private S3 bucket, short-lived signed links | Upload and view |
| Bulkhead | Admin work runs in its own Lambda, away from claims | Both functions in use |
| Infrastructure as code | AWS SAM, about 150 resources | Deployed with one command |

Deployed but not tried on AWS yet: signed webhooks to partner NGOs.

## Run only on our computer

- Model check of the claim protocol: every order of three phones racing (also a TLA+ model in `formal/`)
- Property tests: the planner against the simple rules on 400 random nights
- Fault injection on the claim path
- Load-test scripts, and a typed API client generated from OpenAPI
- GitHub Actions workflow (written; it runs once the code is on GitHub)

## Built, not switched on

- Claude on Bedrock for check-ins, chat and night plans: **waiting on AWS** to unlock the new account. Built-in rules answer until then
- Data lake (Firehose, Parquet, Glue, Athena): **waiting on AWS** to enable Firehose
- Canary releases with rollback: **waiting on AWS** to enable CodeDeploy
- Second region with failover, extra cells, and an edge cache
- Sign-in with Cognito and a web firewall. The demo is open on purpose
- Fair test of a new planner (switchback experiment), behind a flag

## Simulated

- WhatsApp and phone lines: the endpoints are real, but no phone provider is connected
- Past nights used for the demand forecast
- Shelters, people and donations are sample data. The weather is real
