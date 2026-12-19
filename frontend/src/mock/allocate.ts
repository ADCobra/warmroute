import {
  ITEMS,
  perPersonFor,
  type Allocation,
  type Bundle,
  type CollectionPoint,
  type Item,
  type Shelter,
  type ShelterStatus,
} from '../../../shared/contract';
import { distanceKm, formatKm } from '../geo';

/**
 * Mock allocation engine, following docs/api-contract.md.
 * The production engine lives in backend/ (Codex). This one lets the
 * frontend run end to end before the backend is deployed.
 */

export interface AllocationResult {
  bundles: Bundle[];
  allocations: Allocation[];
  statuses: ShelterStatus[];
}

export function totalPeople(s: Shelter): number {
  return s.people.adults + s.people.children + s.people.elderly;
}

/** Higher = more urgent. Share of children and elderly, plus a bump for sleeping outdoors. */
export function priorityOf(s: Shelter): number {
  const total = totalPeople(s) || 1;
  return (s.people.children + s.people.elderly) / total + (s.kind === 'outdoor' ? 0.25 : 0);
}

const LOCKED = new Set(['delivered', 'in_transit']);

export function allocate(
  shelters: Shelter[],
  points: CollectionPoint[],
  bundlesIn: Bundle[],
  minTempC: number,
): AllocationResult {
  const perPerson = perPersonFor(minTempC);
  const pointById = new Map(points.map((p) => [p.id, p]));
  const bundles = bundlesIn.map((b) => ({ ...b }));
  const allocations: Allocation[] = [];
  const statuses: ShelterStatus[] = [];

  for (const item of ITEMS) {
    const need = new Map<string, number>();
    const covered = new Map<string, number>();
    const delivered = new Map<string, number>();

    for (const s of shelters) {
      need.set(s.id, totalPeople(s) * perPerson);
      covered.set(s.id, s.receivedExternal[item] ?? 0);
      delivered.set(s.id, 0);
    }

    // 1. Locked bundles count towards their shelter and never move.
    for (const b of bundles) {
      if (b.item !== item || !LOCKED.has(b.status) || !b.shelterId) continue;
      covered.set(b.shelterId, (covered.get(b.shelterId) ?? 0) + b.quantity);
      if (b.status === 'delivered') {
        delivered.set(b.shelterId, (delivered.get(b.shelterId) ?? 0) + b.quantity);
      }
    }

    const remaining = (id: string) => (need.get(id) ?? 0) - (covered.get(id) ?? 0);
    const ratio = (id: string) => {
      const n = need.get(id) ?? 0;
      return n === 0 ? 1 : (covered.get(id) ?? 0) / n;
    };

    const byId = (a: Bundle, b: Bundle) => a.id.localeCompare(b.id, undefined, { numeric: true });
    // Claimed bundles first, so volunteers already on the job are the last to be redirected.
    const movable = bundles
      .filter((b) => b.item === item && (b.status === 'claimed' || b.status === 'available'))
      .sort((a, b) => (a.status === b.status ? b.quantity - a.quantity || byId(a, b) : a.status === 'claimed' ? -1 : 1));

    // 2. Fair targets: water-fill the movable stock, always topping up the least-covered shelter.
    const target = new Map<string, number>(shelters.map((s) => [s.id, 0]));
    {
      const sim = new Map(covered);
      const simRatio = (id: string) => ((need.get(id) ?? 0) === 0 ? 1 : (sim.get(id) ?? 0) / need.get(id)!);
      for (const b of [...movable].sort((a, b) => b.quantity - a.quantity || byId(a, b))) {
        const open = shelters.filter((s) => (need.get(s.id) ?? 0) - (sim.get(s.id) ?? 0) > 0);
        if (open.length === 0) break;
        open.sort((x, y) => simRatio(x.id) - simRatio(y.id) || priorityOf(y) - priorityOf(x));
        const s = open[0];
        sim.set(s.id, (sim.get(s.id) ?? 0) + b.quantity);
        target.set(s.id, (target.get(s.id) ?? 0) + b.quantity);
      }
    }
    const given = new Map<string, number>(shelters.map((s) => [s.id, 0]));
    const room = (id: string) => (target.get(id) ?? 0) - (given.get(id) ?? 0);

    const assign = (b: Bundle, s: Shelter, reason: string) => {
      b.shelterId = s.id;
      covered.set(s.id, (covered.get(s.id) ?? 0) + b.quantity);
      given.set(s.id, (given.get(s.id) ?? 0) + b.quantity);
      allocations.push({ bundleId: b.id, shelterId: s.id, reason });
    };

    // 3. Keep each bundle where it was already going while that shelter is within its fair share,
    //    so a change moves as few bundles (and volunteers) as possible.
    const unplaced: Bundle[] = [];
    for (const b of movable) {
      const prev = b.shelterId ? shelters.find((s) => s.id === b.shelterId) : undefined;
      if (prev && room(prev.id) >= b.quantity) {
        const lead =
          b.status === 'claimed'
            ? `Already claimed for ${prev.name}, which still needs it`
            : `${prev.name}'s fair share is ${target.get(prev.id)} of the ${movableTotal(movable)} ${item}s available`;
        assign(b, prev, explain(prev, item, lead, pointById.get(b.pointId), perPerson));
      } else {
        unplaced.push(b);
      }
    }

    // 4. Place the rest with the shelter furthest below its fair share, then by priority and distance.
    for (const b of unplaced) {
      const point = pointById.get(b.pointId);
      let options = shelters.filter((s) => room(s.id) > 0);
      if (options.length === 0) options = shelters.filter((s) => remaining(s.id) > 0);
      if (options.length === 0) {
        b.shelterId = undefined;
        continue;
      }
      options.sort((x, y) => {
        const r = ratio(x.id) - ratio(y.id);
        if (Math.abs(r) > 0.001) return r;
        const p = priorityOf(y) - priorityOf(x);
        if (Math.abs(p) > 0.001) return p;
        return point ? distanceKm(point, x) - distanceKm(point, y) : 0;
      });
      const s = options[0];
      const lead = `${s.name} was the least covered (${Math.round(ratio(s.id) * 100)}%)`;
      assign(b, s, explain(s, item, lead, point, perPerson));
    }

    for (const s of shelters) {
      statuses.push({
        shelterId: s.id,
        item,
        need: need.get(s.id) ?? 0,
        covered: covered.get(s.id) ?? 0,
        delivered: delivered.get(s.id) ?? 0,
      });
    }
  }

  return { bundles, allocations, statuses };
}

function movableTotal(bundles: Bundle[]): number {
  return bundles.reduce((n, b) => n + b.quantity, 0);
}

function explain(
  s: Shelter,
  item: Item,
  lead: string,
  point: CollectionPoint | undefined,
  perPerson: number,
): string {
  const parts = [lead];
  const { children, elderly } = s.people;
  if (children + elderly > 0 && (children + elderly) / totalPeople(s) >= 0.3) {
    parts.push(`${children} children and ${elderly} elderly`);
  }
  if (s.kind === 'outdoor') parts.push('people sleeping outdoors');
  if (perPerson > 1) parts.push(`${perPerson} ${item}s per person below 5°C`);
  if (point) parts.push(`${formatKm(distanceKm(point, s))} from ${point.name}`);
  return parts.join(' · ');
}
