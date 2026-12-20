# 0013. Check-ins wait in a queue

**Status:** Accepted · 2026-12-19

## Context
WhatsApp and phone check-ins arrive together, at dusk, and some need a model call that takes seconds. A provider also retries when a webhook is slow, which makes a rush worse.

## Decision
The webhook checks the signature, reads the message with the keyword rules to answer the caller, masks the phone number, puts the message in SQS and returns. A worker takes messages from the queue and runs at most 5 batches at once. Messages are grouped by city, which makes it a fair queue: one city's flood does not delay the others. Four failures send a message to the dead-letter queue.

## Consequences
- A rush makes check-ins slower, not the API.
- A message delivered twice is filed once, because its id is the idempotency key.
- The caller's instant reply comes from the rules. The coordinator sees the careful reading and confirms it.
- Lambda reserves concurrency per function, not per tenant. Inside a cell, fairness comes from the queue. A city that needs capacity of its own gets its own cell, where `ApiReservedConcurrency` applies to it alone.
