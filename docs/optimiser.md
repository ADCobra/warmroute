# The min-cost-flow optimiser

Code: [`shared/engine/optimise.ts`](../shared/engine/optimise.ts). Tests: [`backend/test/optimiser.test.ts`](../backend/test/optimiser.test.ts).

WarmRoute used to plan with greedy rules: give the next bundle to the shelter with the lowest coverage, break ties by priority and distance. Greedy is easy to explain, but it decides one bundle at a time, so it can send a far-away bundle to a shelter that a closer one could have served just as well. The optimiser decides all bundles together and keeps greedy as a safety net.

## What it optimises

Lower is better, summed over shelters and items:

```
J = Σ need · d²                          d = shortfall ratio, 1 − covered/need (never below 0)
  − 0.3 · priority · min(covered, need)  children, older people and outdoor sleepers break near-ties
  + 0.02 · km                            driving for every bundle still to move
  + 0.3 · quantity                       for each bundle a re-plan redirects or makes spare
```

- **Coverage.** `need · d²` is convex. One more bundle of `q` items is worth about `2 · q · d`, so it is worth most where the shortfall ratio is largest. That is the greedy rule "lowest coverage first", decided for every bundle at once.
- **Fairness.** Because the squared shortfall punishes the worst-off shelter most, the plan lifts the bottom first.
- **Moves.** In a re-plan, redirecting a bundle costs `2 × REBALANCE_MARGIN` per item. A bundle moves only when that buys as much as a 15-point coverage gap, the same stability rule the greedy re-plan uses. Delivered and on-the-way bundles never move, and claimed bundles keep their destination.

## How it solves it

For each item it builds a flow network: source → each open bundle (capacity 1) → each shelter (cost: driving, plus the move cost when the bundle leaves its current shelter) → a chain of "slots" per shelter → sink. Each slot is one bundle-sized step of remaining need, and its cost is the exact change in `J` for that step. Since `J` is convex the slot costs rise, so successive shortest paths (Bellman-Ford on the residual graph, stopping when no negative-cost path is left) give the minimum-cost assignment.

Slots assume the item's median bundle size, so with mixed sizes the flow is an approximation. A final `polish` step tries every single-bundle move (to another shelter or to spare) against the exact objective and keeps any that lower it.

## Why it can never be worse than greedy

The optimiser's plan is used only if both hold:

1. its exact objective is strictly lower than the greedy plan's, and
2. its sorted coverage is at least as fair (leximin: compare the worst-off shelter, then the next, and so on).

Otherwise the greedy plan stands. Every plan records which planner won in `State.planner` (`method`, both objectives, `kmSaved`, `minCoverage`, `summary`), and the coordinator screen shows it.

## Tests

`npm test` in `backend/` runs a property test over 400 seeded random nights (random shelters, headcounts, bundle sizes, claims, deliveries, temperatures) and, for each one, a fresh plan and a stable re-plan. It checks that:

- the objective is never above greedy's, and the night is never less fair;
- delivered and on-the-way bundles never move, and claimed bundles keep greedy's destination;
- every status and allocation adds up;
- re-planning again with nothing changed moves a bundle only for a strictly fairer night or to free a bundle its shelter no longer needs.

A typical run: the optimiser wins on 214 of 400 nights, is strictly fairer on 94, and saves about 2,800 km of driving in total. On the Ranchi demo night (8 °C) it plans the same coverage as greedy with 14 km less driving.
