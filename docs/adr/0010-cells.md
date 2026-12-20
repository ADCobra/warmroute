# 0010. Each group of cities is its own cell

**Status:** Accepted · 2026-12-19

## Context
One shared stack means one bad deploy or one overloaded table can stop relief in every city on the same cold night.

## Decision
A cell is a complete copy of the stack with a fixed list of cities (`infra/cells.json`). Cells share nothing at run time. Production deploys them one after another, so a bad release stops at the first. Each cell refuses cities that are not its own with `421 WRONG_CELL`. The web app knows each city's cell from a small map built into it (`VITE_CELLS`). The demo environment runs both cities in one cell to save money.

## Consequences
- A failure reaches one cell's cities at most.
- Capacity grows by adding cells, and each one is a size we have already tested.
- Each cell has fixed costs, about $3 a month for metrics and alarms, plus $8 for the sign-in firewall.
- Moving a city between cells means copying its partition and then rebuilding the web app. There is no tool for this yet.
- Sign-in is per cell: a person who works in two cells needs an account in each.
