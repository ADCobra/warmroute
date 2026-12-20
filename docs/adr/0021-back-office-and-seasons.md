# 0021. A separate back office, and a slower summer

**Status:** Accepted · 2026-12-19

## Context
Night plans, webhooks, flags, costs and erasure requests need more rights and more time than a claim. And a winter service should not run at winter speed all year.

## Decision
These features run in their own Lambda function, `Office`, with the same code. The API function keeps only the rights a claim needs.

Timed jobs follow the season. November to February: lapsed claims are freed every minute, and the forecast is checked three times an evening. March to October: hourly, and once.

Each night the cost of every city's requests is added up from the logs, with a forecast for the month and a warning for an unusual day.

## Consequences
- A mistake in a webhook cannot slow down a claim.
- Two functions to deploy and watch.
- The seasonal saving is small: about $0.16 a month with 2 cities and about $8 with 100, because almost everything is already paid per use. The firewall, alarms and encryption key cost the same all year.
- In summer a lapsed claim can wait up to an hour before it is free again.
