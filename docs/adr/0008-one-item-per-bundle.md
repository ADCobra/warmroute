# 0008. One DynamoDB item per bundle and shelter

**Status:** Accepted · 2026-12-19 · supersedes [0001](0001-single-item-snapshot.md)

## Context
ADR 0001 kept a whole city in one item. Every write in that city competed for the same item, so two volunteers claiming different bundles could still collide and retry, and the item could not grow past 400 KB or about 1,000 write units a second.

## Decision
Give every bundle, shelter, inbox message and plan its own item, under one partition per city:

| pk | sk | What |
|---|---|---|
| `TENANT#ranchi#live` | `BUNDLE#B1`, `SHELTER#sh-a`, `INBOX#…`, `WHY#sh-a`, `PLAN`, `META` | the live state |
| `TENANT#ranchi#live#J#<chapter>#<shard>` | `<time>#<id>` | the journal, spread over 4 shards |
| `TENANT#ranchi#live#R#<request id>` | `R` | idempotency receipts |

A claim reads one bundle and writes three items in one transaction: the bundle (only if its `rev` is unchanged), a new journal entry and a receipt (only if absent). Reading the city is one query.

## Consequences
- One winner per bundle is still decided by DynamoDB. Claims on different bundles share no item, so they never retry.
- A city's live items share one partition key. Its limit is about 1,000 write units a second, or roughly 500 claims a second in one city, since a claim uses two units there. Cities never share a partition key. A city that outgrows this splits by zone.
- Journal entries no longer have a gapless sequence number. They are ordered by time, and `seq` is worked out when they are read.
- A claim costs about 6 write units instead of rewriting the whole state.
- A transaction holds at most 100 items, so one plan moves at most 90 bundles and the next run continues.
