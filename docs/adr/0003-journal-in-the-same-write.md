# 0003. Event journal written in the same conditional write as the state

**Status:** Accepted · 2026-12-19. The principle stands; [0008](0008-one-item-per-bundle.md) made each entry its own item and [0015](0015-parquet-lake.md) removed the `EventLog` table.

## Context
We want audit history, replay ("rewind the night") and read models (CQRS). Writing events to a separate table after the state write risks the two disagreeing when a Lambda dies between them. Writing events *first* and deriving state on read makes every read a replay.

## Decision
Each committed command appends a `JournalEntry {seq, at, action, data, requestId, actor, summary}` to the snapshot item in the **same** conditional write as the new state. Entries carry what replay needs that is not in the command: the resolved forecast for ticks and forecast checks. A DynamoDB Stream delivers new entries to a projector Lambda, which writes them to the `EventLog` table (pk, seq) and the S3 data lake, and pushes a WebSocket message. In the item, the journal is compacted to a `snapshot` entry after 400 entries; the full history stays in `EventLog` and S3.

## Consequences
- State and journal can never disagree; replaying the journal through the engine gives the current state exactly (tested, including at every intermediate point).
- Idempotent replays of a request add no entry.
- The projector is at-least-once; `EventLog` writes are idempotent by (pk, seq), and S3 keys include the seq.
- Item size grows with the journal; compaction bounds it.
