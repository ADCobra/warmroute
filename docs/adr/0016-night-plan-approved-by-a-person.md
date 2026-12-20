# 0016. AI drafts the night plan, a person approves it

**Status:** Accepted · 2026-12-19

## Context
Coordinators asked one question every evening: what do I do first? Claude can answer it in plain English and Hindi. But a wrong number costs someone a blanket, and nobody should have to trust a model they cannot check.

## Decision
Claude on Amazon Bedrock gets four read-only tools (tonight, what-if, demand, routes) and one to hand in the plan. Drivers are numbered and messages are left out, so no personal data reaches it.

The draft is checked before anyone sees it: its shape, and every number of 10 or more must appear in a tool result. The model gets one chance to correct it. After a second refusal, an error or a timeout, fixed rules write the plan.

A coordinator approves or rejects. Approval changes one thing: the routes serve the named shelters first. The fair plan never depends on it. If the temperature or a headcount changes, an unapproved draft is out of date and cannot be approved.

Drafts, tool calls, token counts and decisions go into the journal, shown on the AI log.

## Consequences
- The night works without Bedrock, only with plainer text.
- The number check cannot catch a right number in the wrong place, or a number below 10. That is why a person reads it.
- The Hindi is checked for its script and number of steps, not its meaning.
- Claude's cost is recorded as tokens, not included in the per-city cost.
