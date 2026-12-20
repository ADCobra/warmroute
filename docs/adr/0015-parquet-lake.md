# 0015. History goes to S3 as Parquet through Firehose

**Status:** Accepted · 2026-12-19

## Context
The projector wrote one JSON file to S3 and one item to an `EventLog` table for each event. Small files are slow and costly to query, and the table repeated the journal.

## Decision
The projector sends events to Amazon Data Firehose, which converts them to Parquet and files them by city and day. Athena reads only the columns and days a query needs. The `EventLog` table is gone: each journal entry is already its own item and expires from DynamoDB after 90 days. Visitors' sandboxes are left out of the lake.

## Consequences
- New events can take up to 15 minutes to appear in Athena.
- A retry can write an event twice. Count distinct `id` values where that matters.
- The format is set by the Glue table. A new column must be added there first.
