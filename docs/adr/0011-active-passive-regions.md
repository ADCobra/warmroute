# 0011. A standby in Hyderabad, not active-active

**Status:** Accepted · 2026-12-19

## Context
A regional outage in Mumbai on a cold night would stop every cell there. DynamoDB Global Tables can accept writes in both regions, but copies are merged by last writer wins, and transactions hold only within the region where they ran. Two volunteers claiming one bundle in different regions could both win.

## Decision
Run active-passive. The table is replicated to ap-south-2 (Hyderabad), where a second stack is deployed with its optimiser, live updates and schedules switched off. With a domain configured, Route 53 checks `/open/v1/status` and sends traffic to the standby after about 90 seconds of failures. The check fails only when claims are down, never for a late plan or a missing forecast. A person then runs `infra/failover.sh` to start the standby's background work ([runbook](../runbooks/region-failover.md)).

## Consequences
- Claims made in the last second or so before an outage may be missing in Hyderabad, because replication is asynchronous.
- Going back is a manual step. Both regions must never take claims together.
- Every write is paid for twice: at 100,000 deliveries a month that adds about $2.
- Not covered: Cognito user pools are regional, so sign-in to the standby needs its own users. Photos, the data lake and the hosted web app stay in Mumbai. Phones that already opened the app keep working from their saved copy.
- A standby is worth having only if it is practised. See the [game day plan](../game-days.md).
