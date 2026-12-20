# Canary rolled back

**Trigger:** CodeDeploy deployment failed; traffic returned to the previous version.

1. Nothing to do for users: the old version is serving 100%.
2. In CodeDeploy, open the deployment and note which alarm stopped it (`CanaryErrorsAlarm` or `Api5xxAlarm`).
3. Find the error in the new version's logs (filter by the alias version in X-Ray or the log group).
4. Fix, run `npm test` (includes the race, chaos and model-check tests), then deploy again.
5. **Done when** a canary completes and the alarms stay OK for 15 minutes.
