# 0001. One DynamoDB item per demo, written with a conditional transaction

**Status:** Superseded by [0008](0008-one-item-per-bundle.md) · 2026-12-12. The browser demo still stores its state this way.

## Context
A claim must have exactly one winner even when 100 phones tap at once. A night in one city has a few hundred bundles, a handful of shelters and four to forty volunteers: the whole state is a few tens of kilobytes. Plans are global (moving one bundle can change where every other bundle should go), so partial updates of separate items would need multi-item locking.

## Decision
Keep each demo's whole state in one item (`pk`), with a `revision`. Every write is a `TransactWriteItems` that checks `revision = :seen` and, for claims, a guard on the bundle's status, version and claim expiry. The request's idempotency receipt is written in the same transaction (`attribute_not_exists`). On a failed condition the engine re-reads and retries (up to 8 times, with jitter).

## Consequences
- One winner per bundle is guaranteed by DynamoDB, not by application locks. The model check and the 100-claim race test cover it.
- Throughput per demo is bounded by one item's write rate (about 1,000 WCU/s, item ≤ 400 KB). That is ample for one city per night; a city with thousands of bundles would split by zone (see the RFC, *Scaling beyond one item*).
- The journal shares the item, so it is compacted at 400 entries (ADR 0003).
