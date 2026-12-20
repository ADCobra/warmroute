# 0017. Private fields are masked, then sealed with KMS

**Status:** Accepted · 2026-12-19

## Context
Check-in messages can hold names, phone numbers and illnesses. DynamoDB's own encryption does not help against someone who may read the table. The numbers are all the plan needs.

## Decision
A list of known check-in words decides what is kept; everything else becomes `•••`. The plan, journal and data lake get only that copy.

The original is encrypted on its own with an AWS KMS key, in a separate record. It is erased when a coordinator answers, and expires after a day at most. The city and field are part of the encryption context, and IAM compares the city with the caller's session. Opening an original is logged. Webhook secrets use the same method.

## Consequences
- Masking by allow-list hides harmless words too. That is the safer mistake.
- The key costs $1 a month per cell, plus requests.
- The browser demo has no KMS. Its key sits next to the data and protects nothing, and the page says so.
- Names in journal summaries stay until the entry expires after 90 days, also after an erasure request ([privacy note](../privacy-dpdp.md)).
