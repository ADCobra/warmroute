# Move a cell to the standby region

Use this when Mumbai is failing for a cell and AWS expects it to last more than about 15 minutes. Background in [ADR 0011](../adr/0011-active-passive-regions.md).

1. Check that it is the region. `https://<api host>/open/v1/status` fails and the AWS Health Dashboard shows an incident in ap-south-1. If only our latest release is broken, [roll back](canary-rollback.md) instead.
2. With an API domain, Route 53 has already moved traffic. Without one, rebuild the web app with the standby's `ApiHost` and `WebSocketUrl`.
3. Start the standby's background work: `bash infra/failover.sh prod <cell> standby`
4. The script also tries to switch off the Mumbai stack. If it cannot, note it: **this must be done before traffic returns.**
5. Tell coordinators: claims from the last moments before the outage may be missing, so check the bundles already on the road. Sign-in, photos and Athena stay unavailable.
6. **Done when** the standby's status says `ok`, and a test claim in a sandbox works.

**Going back:** wait until Mumbai has been healthy for an hour and the table's `ReplicationLatency` is back under a few seconds. Choose a quiet hour. Run `bash infra/failover.sh prod <cell> primary`, then check the status in Mumbai. With a domain, traffic returns by itself as soon as Mumbai's health check passes, so keep the Mumbai stack's health check failing or the record on the standby until you are ready.
