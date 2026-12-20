# 0020. Standard Webhooks, and a client generated from the OpenAPI file

**Status:** Accepted · 2026-12-19

## Context
Partner NGOs want to know when a shelter runs low, without asking every minute, and to use the API from their own systems.

## Decision
Webhooks follow the [Standard Webhooks](https://www.standardwebhooks.com) format, so existing libraries can check our signatures. Events carry ids and quantities, never names. A queue sends them, with 5 tries over about 10 minutes. After 10 failures in a row the webhook is switched off. Addresses must use HTTPS and must not lead into a private network, which is checked again when sending.

The TypeScript SDK is generated from `docs/openapi.yaml`, the file the contract tests hold the server to. CI fails when the two differ.

## Consequences
- An event can arrive twice. Receivers must remember `webhook-id`.
- Events missed while a webhook is off are not sent again.
- The SDK is not on npm yet, and only TypeScript is generated.
