import { optimise } from './optimise';
import { ITEMS, perPersonFor, type Bundle, type State, type Shelter, type CollectionPoint, type Item, type ShelterStatus } from '../contract';

/** Straight-line distance in km. */
export function distanceKm(a: Pick<CollectionPoint, 'lat' | 'lng'>, b: Pick<CollectionPoint, 'lat' | 'lng'>) {
  const rad = Math.PI / 180;
  const h = Math.sin((a.lat - b.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((a.lng - b.lng) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(h, 1)));
}

export function totalPeople(s: Pick<Shelter, 'people'>) {
  return s.people.adults + s.people.children + s.people.elderly;
}

export function priority(s: Shelter) {
  const { children, elderly } = s.people;
  return (children + elderly) / (totalPeople(s) || 1) + (s.kind === 'outdoor' ? 0.25 : 0);
}

/**
 * A re-plan only redirects an unclaimed bundle when the shelter it is going to is at
 * least this much better covered (as a fraction of need) than the shelter that is
 * furthest behind. Small differences are not worth changing anyone's directions.
 */
export const REBALANCE_MARGIN = 0.15;

type Input = Pick<State, 'shelters' | 'points' | 'bundles' | 'forecast'>;
type Row = { shelter: Shelter; status: ShelterStatus; priority: number };

const frac = (r: Row, extra = 0) => r.status.need === 0 ? Infinity : (r.status.covered + extra) / r.status.need;

/**
 * Decide where every undelivered bundle goes.
 *
 * Fresh plan (stable = false): each bundle goes to the shelter with the lowest coverage,
 * then the higher share of children, older people and people sleeping outdoors, then the
 * shortest distance.
 *
 * Re-plan (stable = true): start from the current destinations and change as little as
 * possible. A bundle only moves when (1) its shelter no longer needs it at all, or
 * (2) it is not yet claimed and another shelter is short by a clear margin.
 * Bundles on the way or delivered never move.
 */
export function greedyAllocate(input: Input, stable = false) {
  const bundles: Bundle[] = input.bundles.map(b => ({ ...b }));
  const allocations: State['allocations'] = [];
  const statuses: State['statuses'] = [];
  const perPerson = perPersonFor(input.forecast.minTempC);
  const points = new Map(input.points.map(p => [p.id, p]));
  const reasons = new Map<string, string>();

  const describe = (r: Row, point: CollectionPoint) => {
    const { children, elderly } = r.shelter.people;
    return `${children} children and ${elderly} older adults, ${r.shelter.kind === 'outdoor' ? 'sleeping outdoors' : 'indoors'}. ` +
      `${distanceKm(point, r.shelter).toFixed(1)} km from ${point.name}.`;
  };
  const cov = (r: Row, item: Item) => `${r.status.covered}/${r.status.need} ${item}s`;

  for (const item of ITEMS) {
    const rows: Row[] = input.shelters.map(s => {
      const status = { shelterId: s.id, item, need: totalPeople(s) * perPerson, covered: s.receivedExternal[item], delivered: 0 };
      statuses.push(status);
      return { shelter: s, status, priority: priority(s) };
    });
    const rowOf = new Map(rows.map(r => [r.shelter.id, r]));

    const movable: Bundle[] = [];
    for (const b of bundles) {
      if (b.item !== item) continue;
      if (b.status === 'available' || b.status === 'claimed') {
        movable.push(b);
        continue;
      }
      const row = b.shelterId ? rowOf.get(b.shelterId) : undefined;
      if (!row) throw new Error('Missing destination for ' + b.id);
      row.status.covered += b.quantity;
      if (b.status === 'delivered') row.status.delivered += b.quantity;
    }

    const pool: Bundle[] = [];
    if (stable) {
      // 1. Keep the current plan.
      for (const b of movable) {
        const row = b.shelterId ? rowOf.get(b.shelterId) : undefined;
        if (row) row.status.covered += b.quantity;
        else pool.push(b);
      }
      // 2. Free bundles a shelter no longer needs at all (unclaimed ones first, so
      //    volunteers already on a job are redirected only when it is unavoidable).
      for (const row of rows) {
        const here = movable.filter(b => b.shelterId === row.shelter.id && !pool.includes(b))
          .sort((a, b) => Number(a.status === 'claimed') - Number(b.status === 'claimed'));
        for (const b of here) {
          if (row.status.covered - b.quantity < row.status.need) continue;
          row.status.covered -= b.quantity;
          pool.push(b);
          reasons.set(b.id, `${row.shelter.name} no longer needs it (${cov(row, item)} after help from elsewhere).`);
        }
      }
    } else {
      pool.push(...movable);
    }

    // 3. Place every unplaced bundle where coverage is lowest.
    for (const b of pool) {
      const point = points.get(b.pointId)!;
      const candidates = rows.filter(r => r.status.covered < r.status.need);
      candidates.sort((x, y) =>
        x.status.covered * y.status.need - y.status.covered * x.status.need ||
        y.priority - x.priority ||
        distanceKm(point, x.shelter) - distanceKm(point, y.shelter) ||
        x.shelter.id.localeCompare(y.shelter.id)
      );
      const best = candidates[0];
      if (!best) {
        delete b.shelterId;
        continue;
      }
      const freed = reasons.get(b.id);
      reasons.set(b.id, (freed ? `Redirected: ${freed} ` : '') +
        `${best.shelter.name} had the lowest coverage (${cov(best, item)}). ${describe(best, point)}`);
      b.shelterId = best.shelter.id;
      best.status.covered += b.quantity;
    }

    // 4. Fix clear unfairness by moving unclaimed bundles, one at a time.
    if (stable) {
      for (let guard = 0; guard < 50; guard++) {
        const short = rows.filter(r => r.status.covered < r.status.need).sort((x, y) => frac(x) - frac(y))[0];
        if (!short) break;
        let pick: { b: Bundle; from: Row; after: number } | undefined;
        for (const b of movable) {
          if (b.status !== 'available' || !b.shelterId || b.shelterId === short.shelter.id) continue;
          const from = rowOf.get(b.shelterId)!;
          const after = frac(from, -b.quantity);
          // Worth it only for a clear gap, and never leave the giver worse off than the receiver was.
          if (frac(from) - frac(short) < REBALANCE_MARGIN || after <= frac(short)) continue;
          if (!pick || after > pick.after) pick = { b, from, after };
        }
        if (!pick) break;
        const { b, from } = pick;
        const point = points.get(b.pointId)!;
        from.status.covered -= b.quantity;
        reasons.set(b.id, `Redirected from ${from.shelter.name} (${cov(from, item)} without it) to ` +
          `${short.shelter.name}, which was further behind (${cov(short, item)}). ${describe(short, point)}`);
        b.shelterId = short.shelter.id;
        short.status.covered += b.quantity;
      }
    }

    for (const b of movable) {
      if (!b.shelterId) continue;
      const row = rowOf.get(b.shelterId)!;
      const reason = reasons.get(b.id) ??
        `Still going to ${row.shelter.name} (${cov(row, item)} planned). ${describe(row, points.get(b.pointId)!)}`;
      allocations.push({ bundleId: b.id, shelterId: b.shelterId, reason });
    }
  }
  return { bundles, statuses, allocations };
}

export type Plan = ReturnType<typeof greedyAllocate> & { planner?: import('../contract').PlannerInfo };

/**
 * Plan every undelivered bundle. Runs the greedy rules above and a min-cost-flow optimiser
 * (optimise.ts) on the same input, scores both with one objective, and keeps the optimiser's
 * plan only when it is strictly better and never less fair. See docs/optimiser.md.
 */
export function allocate(input: Input, stable = false, version: import('../contract').OptimiserVersion = 'v1'): Plan {
  return optimise(input, greedyAllocate(input, stable), stable, version);
}
