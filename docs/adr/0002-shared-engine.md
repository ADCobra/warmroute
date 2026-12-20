# 0002. One engine for Lambda and the browser mock

**Status:** Accepted · 2026-12-12

## Context
Judges open the demo link without an AWS account, and the network at a hackathon is unreliable. A mock that re-implements the logic drifts from the real thing.

## Decision
All rules live in `shared/engine` behind a small `Store` interface (read, receipt, save). Lambda passes a DynamoDB store; the browser passes a `localStorage` store with the same compare-and-set semantics; tests and replay pass an in-memory store.

## Consequences
- The demo runs the production code path, including retries, receipts and the journal.
- AWS-only features (SNS, S3, Location, Bedrock, WebSocket) are adapters with local fallbacks, so the engine stays pure and fast to test.
- The engine must avoid Node-only APIs (it uses Web Crypto and `structuredClone`).
