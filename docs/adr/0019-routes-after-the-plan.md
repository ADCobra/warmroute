# 0019. Routes are planned after the fair plan, not with it

**Status:** Accepted · 2026-12-19

## Context
Planning destinations and driving together could save more kilometres. It would also let a short drive outweigh a shelter that is further behind.

## Decision
The fair plan comes first. A separate step builds multi-stop routes for it, with capacity, opening hours and volunteers' free hours ([routing.md](../routing.md)). It is our own insertion and improvement method in the shared engine, so the browser demo and Lambda give the same answer. Driving times come from Amazon Location's route matrix, saved for a day.

## Consequences
- Fairness is never traded for distance.
- Some kilometres are left on the table.
- The method is a heuristic, with no proof that a route is the shortest. A solver such as OR-Tools would need a container and could not run in the browser.
- A route is a suggestion. Bundles are still claimed one by one.
