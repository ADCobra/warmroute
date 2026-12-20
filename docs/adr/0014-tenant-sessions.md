# 0014. Database access is per city, enforced by IAM

**Status:** Accepted · 2026-12-19 · extends [0005](0005-tenant-in-partition-key.md)

## Context
Keys start with the city, but the API could read every key. One bug in how a key is built would be enough to show one NGO another's data.

## Decision
The functions have no DynamoDB access of their own. For each city they take on `TenantRole` with a session tag, `tenant=<city>`. Its policy allows only keys matching `TENANT#${aws:PrincipalTag/tenant}#*`. Only this stack's functions may take the role, and only for this cell's cities. With sign-in on, the city comes from the verified Cognito token.

The webhook secret lives in SSM Parameter Store as a SecureString. The function knows only its name.

## Consequences
- A wrong key is refused by AWS, even if our code is wrong.
- The first request for a city on a new Lambda instance waits for one STS call. Sessions are then reused for up to an hour.
- This is checked by the template linter and code review only. It needs a test on a real account, which is in the [game day plan](../game-days.md).
