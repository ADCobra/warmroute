import { ITEMS, type State } from '../../shared/contract';
import { distanceKm, totalPeople } from '../../shared/engine/allocate';

/**
 * Numbers about people, not bundles: what the plan means tonight.
 * "Warm" counts people whose blankets are planned (or already there); jackets are tracked in the item totals.
 */
export function impact(state: State) {
  let people = 0, planned = 0, warmNow = 0, children = 0, childrenPlanned = 0, short = 0;
  for (const s of state.shelters) {
    const total = totalPeople(s);
    let planFrac = 1, nowFrac = 1;
    for (const item of ITEMS) {
      const st = state.statuses.find((x) => x.shelterId === s.id && x.item === item);
      if (!st || st.need === 0) continue;
      short += Math.max(0, st.need - st.covered);
      if (item !== 'blanket') continue;
      planFrac = st.covered / st.need;
      nowFrac = (st.delivered + s.receivedExternal[item]) / st.need;
    }
    people += total;
    planned += Math.floor(Math.min(1, planFrac) * total);
    warmNow += Math.floor(Math.min(1, nowFrac) * total);
    children += s.people.children;
    childrenPlanned += Math.floor(Math.min(1, planFrac) * s.people.children);
  }
  const trips = new Set<string>();
  let km = 0;
  for (const b of state.bundles) {
    if (!b.shelterId || b.status === 'delivered') continue;
    const key = b.pointId + '>' + b.shelterId;
    if (trips.has(key)) continue;
    trips.add(key);
    const p = state.points.find((x) => x.id === b.pointId);
    const s = state.shelters.find((x) => x.id === b.shelterId);
    if (p && s) km += distanceKm(p, s);
  }
  return { people, planned, warmNow, children, childrenPlanned, short, trips: trips.size, km: Math.round(km) };
}
