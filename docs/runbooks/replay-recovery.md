# Rebuild read models or recover state

The journal is the source of truth for history (ADRs 0003 and 0008). Each entry is an item under `TENANT#<city>#live#J#…`, kept for 90 days.

**Events missing from Athena** (for example after a projector outage):
1. Wait 15 minutes: Firehose writes in batches.
2. Look in the lake bucket under `errors/` for rows Firehose could not convert, and in the dead-letter queue for failed stream batches.
3. Streams keep changes for 24 hours. After that, copy the missing entries from the journal items into Firehose, in the shape of `lakeRow()` in `backend/src/projector.ts`. Copying one twice is harmless if queries count distinct `id`.

**The plan is stuck** (`PlanLagAlarm`, or the status page says changes are waiting):
1. Check the Optimiser's logs for `planning failed`. Claims are not affected.
2. Any later donation or headcount in that city makes it plan everything that is waiting.

**State looks wrong** (a bad manual edit, a bug):
1. `POST /events/replay {"seq": N}` returns the state right after entry N. Compare it with `GET /state`.
2. To roll back, restore the table with point-in-time recovery to just before the bad change. It restores into a new table; copy the city's items back from there.
3. **Done when** `GET /state` matches the replay of the full journal.
