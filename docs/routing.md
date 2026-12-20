# Delivery routes

The fair plan decides **which shelter gets each bundle** ([optimiser.md](optimiser.md)). Routing decides **who drives it, with what else on board, and in what order**. It never changes the plan and never claims anything: a volunteer still claims each bundle, so only one person can win it.

Code: `shared/engine/vrp.ts`, `shared/engine/routes.ts`. API: `POST /tours`. Page: `#/routes`.

## The rules a route must keep

- A bundle is picked up before it is dropped off, on the same trip.
- The load never goes above what the vehicle can carry. Default: 10 items.
- Every stop falls inside the opening hours of that place, and the trip ends inside the volunteer's free hours. Default: 18:00 to 23:00.
- Each stop takes 5 minutes.
- Bundles a volunteer already holds stay with that volunteer.
- Shelters named first in the approved [night plan](adr/0016-night-plan-approved-by-a-person.md) are placed first.

Routes start now between 17:00 and 22:00 IST, and at 18:00 at any other time.

## What it minimises

Everyone's minutes on the road added together, plus the minutes until the last drop-off of the night. The second part spreads the work, so one person is not sent out until midnight while others are done at eight.

## How

1. **Regret insertion.** Place first the bundle that would lose most by waiting: the one whose best and second-best routes differ most.
2. **Improvement.** Take out one bundle, a shipment, or a whole route, and put it back in the cheapest place. Keep it only if the total falls. Stop when nothing helps, or after 12 rounds.

This is a heuristic. It gives good routes quickly, with the same answer for the same input, but it does not prove they are the shortest possible. At most 80 bundles are planned at once. Any that do not fit are listed with a reason, capacity or time.

## Driving times

On AWS, times come from Amazon Location Service (`CalculateRouteMatrix`). Each matrix is saved for a day, because places rarely move and Amazon bills every pair. Without Amazon Location, or if it fails, straight-line distance at 25 km/h is used, and the page says so.

Volunteers' positions are sent to Amazon Location as starting points, without names.

## On the demo night

13 bundles, 4 volunteers, straight-line distances: about **36 km** together, against about **124 km** if every bundle were its own trip. The exact figures move a little with the starting time.

## Not included

- Live traffic, or re-routing while someone is driving.
- Return trips: a route ends at its last drop-off.
- Volunteers who change vehicle during the night.
