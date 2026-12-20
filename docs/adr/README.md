# Architecture decision records

Short records of the decisions that shape WarmRoute, in the format from Michael Nygard: context, decision, consequences. A decision that is replaced keeps its file and is marked *Superseded*.

| # | Decision | Status |
|---|----------|--------|
| [0001](0001-single-item-snapshot.md) | One DynamoDB item per demo, written with a conditional transaction | Superseded by 0008 |
| [0002](0002-shared-engine.md) | One engine for Lambda and the browser mock | Accepted |
| [0003](0003-journal-in-the-same-write.md) | Event journal written in the same conditional write as the state | Accepted |
| [0004](0004-hlc-offline-sync.md) | Hybrid logical clocks and server-side rules for offline sync | Accepted |
| [0005](0005-tenant-in-partition-key.md) | Tenant isolation by partition-key prefix | Accepted |
| [0006](0006-websocket-from-stream.md) | Real-time updates pushed from the DynamoDB Stream | Accepted |
| [0007](0007-robust-plan-guarded.md) | Robust (P80) planning is advisory, and only when it helps | Accepted |
| [0008](0008-one-item-per-bundle.md) | One DynamoDB item per bundle and shelter | Accepted |
| [0009](0009-async-optimiser.md) | The optimiser runs from DynamoDB Streams | Accepted |
| [0010](0010-cells.md) | Each group of cities is its own cell | Accepted |
| [0011](0011-active-passive-regions.md) | A standby in Hyderabad, not active-active | Accepted |
| [0012](0012-edge-reads.md) | CloudFront serves the public data | Accepted |
| [0013](0013-checkin-queue.md) | Check-ins wait in a queue | Accepted |
| [0014](0014-tenant-sessions.md) | Database access is per city, enforced by IAM | Accepted |
| [0015](0015-parquet-lake.md) | History goes to S3 as Parquet through Firehose | Accepted |
| [0016](0016-night-plan-approved-by-a-person.md) | AI drafts the night plan, a person approves it | Accepted |
| [0017](0017-sealed-fields.md) | Private fields are masked, then sealed with KMS | Accepted |
| [0018](0018-flags-and-switchback.md) | Feature flags in AppConfig, and a switchback test of the optimiser | Accepted |
| [0019](0019-routes-after-the-plan.md) | Routes are planned after the fair plan, not with it | Accepted |
| [0020](0020-webhooks-and-generated-client.md) | Standard Webhooks, and a client generated from the OpenAPI file | Accepted |
| [0021](0021-back-office-and-seasons.md) | A separate back office, and a slower summer | Accepted |
| [0022](0022-chat-helper-reads-only.md) | The chat helper only reads | Accepted |
