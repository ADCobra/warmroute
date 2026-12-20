# 0009. The optimiser runs from DynamoDB Streams

**Status:** Accepted · 2026-12-19

## Context
Every donation and headcount used to wait for a full re-plan of the city. The plan touches many bundles, so running it inside the request is slow and collides with claims.

## Decision
A change saves at once and answers with `planPending: true`. Its journal entry carries `plan = 1`. A stream filter wakes the optimiser Lambda only for those entries, gathers 2 seconds of them, and plans each city once. It writes only the bundles that move, each on condition that nobody changed it in the meantime. If someone did, it reads again and plans again. The optimiser also sends the low-stock alerts.

The browser demo still plans inline, because it has no stream.

## Consequences
- A busy minute costs one plan per city every 2 seconds, however many changes arrive.
- For a few seconds the map shows correct coverage but the old destinations. The screen says it is re-planning.
- A claim always beats the optimiser: a bundle claimed while it was thinking stays where it is.
- Delivery from a stream is at least once. Planning twice changes nothing (tested).
- If the optimiser stops, claims still work. `PlanLagAlarm` fires and the public status page says so.
- DynamoDB advises at most two readers per stream shard, and one for global tables. We have two (optimiser and projector). If a cell with a standby shows throttled stream reads, put Kinesis Data Streams or one fan-out function in between.
