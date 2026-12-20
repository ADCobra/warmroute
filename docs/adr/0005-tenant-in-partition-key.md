# 0005. Tenant isolation by partition-key prefix

**Status:** Accepted · 2026-12-19

## Context
Several NGO networks in several cities should share one deployment without seeing each other's shelters, volunteers or history. Separate stacks per tenant are simple but costly to run and upgrade.

## Decision
Pool model: one table, with the tenant in every key (`t#<tenant>#live`, `t#<tenant>#sbx#<id>`; the original Ranchi tenant keeps `live` for compatibility). The tenant comes from the verified Cognito token (`custom:tenant`, immutable, admin-set) and never from the request body. Roles are Cognito groups and are checked in the engine before any read or write. For people and tools outside the app, an IAM policy restricts DynamoDB reads with `dynamodb:LeadingKeys` = `t#${aws:PrincipalTag/tenant}#*`.

## Consequences
- A bug in a handler cannot reach another tenant's item, because the key is derived in one place (`sandboxKey`) and tested.
- Noisy-neighbour risk is limited by per-route throttling; a very large tenant could move to its own stack (silo) with the same code.
- The demo accepts tenant/role headers when `AuthMode=demo`; production uses `AuthMode=cognito`.
