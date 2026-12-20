# API errors or SLO burn

**Trigger:** `Api5xxAlarm`, `LambdaErrorsAlarm`, `SloFastBurnAlarm` or `SloSlowBurnAlarm`.

1. Open the CloudWatch dashboard (`DashboardUrl` output). Look at "API requests and errors" and the log table "Slowest and failed requests".
2. Open a failing request's `xrayTraceId` in X-Ray. Common causes:
   - `TransactionConflict` spikes and `WriteRetries` near 8: heavy contention on one demo. Expected during a rush; if requests fail with 503 `RETRY_LATER` (8 attempts used), split the city by zone (RFC 0001).
   - Bedrock or Location timeouts: those features fall back (keyword parser, straight lines). If errors persist, check service quotas.
   - DynamoDB throttling: the table is on-demand; check account limits.
3. If the errors started with a deploy, check CodeDeploy: a canary should have rolled back already. Otherwise redeploy the previous version (`sam deploy` from the last good build).
4. Is the `Chaos` parameter set? It must be empty outside game days.
5. **Done when** the 5xx ratio is back under 0.5% for 30 minutes and the burn alarms are OK.
