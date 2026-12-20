# 0007. Robust (P80) planning is advisory, and only when it helps

**Status:** Accepted · 2026-12-19

## Context
Tonight's headcount and temperature are uncertain. Planning for the worst case wastes bundles on shelters that may not need them; planning for the expected night leaves bad nights short.

## Decision
`POST /whatif` samples scenarios (lognormal headcounts, normal temperature error, seeded) and reports the expected and 90th-percentile shortfall, plus each shelter's chance of running low. It also plans for the 80th-percentile night and suggests that plan only if it lowers the bad-night shortfall. It never changes the live plan; a coordinator acts on it.

## Consequences
- Reproducible answers (fixed seed), so a demo and a test see the same numbers.
- The live planner stays the deterministic optimiser (docs/optimiser.md), which keeps re-plans stable and explainable.
