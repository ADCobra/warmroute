import type { Bundle, State, TimeWindow, Tour, TourPlan, TourStop } from '../contract';
import { straightLineMatrix } from './routes';
import type { Matrix, RouteMatrix } from './types';

/*
 * Delivery routes for one night: a vehicle routing problem with pick-ups before drop-offs, a capacity
 * per volunteer and time windows everywhere (docs/routing.md).
 *
 * The fair plan (optimise.ts) has already decided which shelter gets each bundle. This decides who
 * drives it, with what else on board, and in what order. Nothing here changes the plan or claims
 * anything: a volunteer who accepts a route claims its bundles one by one, so the usual rule that only
 * one person can win a bundle still holds.
 *
 * Method: regret insertion (place first the bundle that would lose most by waiting), then moves of one
 * bundle or a whole shipment to a better place until none helps. Same input, same answer.
 */

/** Minutes to load or unload at a stop. */
export const STOP_MINUTES = 5;
/** A minute until the last blanket arrives counts as much as a minute of anyone's driving: spreads the work out. */
const LAST_DROP = 1;
/** More open bundles than this are left for the next round, so planning stays quick. */
export const MAX_JOBS = 80;

const DEFAULTS = { capacity: 10, vehicle: 'scooter' as const, shift: { from: '18:00', to: '23:00' } };
const ALL_DAY: TimeWindow = { from: '00:00', to: '30:00' };

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const clockOf = (minutes: number) => {
  const m = Math.round(minutes) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
function span(w: TimeWindow) {
  const from = minutesOf(w.from), to = minutesOf(w.to);
  return { from, to: to < from ? to + 1440 : to };
}
/** Minutes past midnight in India. */
export const istMinutes = (iso: string) => {
  const d = new Date(Date.parse(iso) + 5.5 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
/** Tonight's routes start now during the evening; at any other time they are planned for 6 PM. */
export const tourStart = (iso: string) => {
  const now = istMinutes(iso);
  return now >= 17 * 60 && now < 22 * 60 ? now : 18 * 60;
};

export interface Job { b: Bundle; from: number; to: number; aboard: boolean; owner?: number }
export interface Visit { site: number; up: Job[]; down: Job[] }
interface Vehicle { site: number; capacity: number; from: number; to: number }
export interface Problem { vehicles: Vehicle[]; windows: { from: number; to: number }[]; minutes: number[][]; start: number }

interface Timing { arrive: number[]; leave: number[]; begin: number; end: number }

/** Drives a route. Undefined if it overloads the vehicle, or misses a window or the end of the shift. */
export function drive(p: Problem, v: number, visits: Visit[]): Timing | undefined {
  const car = p.vehicles[v];
  const begin = Math.max(p.start, car.from);
  const t: Timing = { arrive: [], leave: [], begin, end: begin };
  let load = 0;
  for (const x of visits) for (const j of x.down) if (j.aboard) load += j.b.quantity;
  if (load > car.capacity) return undefined;
  let at = car.site, now = begin;
  for (const x of visits) {
    now += p.minutes[at][x.site];
    const w = p.windows[x.site];
    t.arrive.push(now);
    now = Math.max(now, w.from);
    if (now > w.to) return undefined;
    for (const j of x.down) load -= j.b.quantity;
    for (const j of x.up) load += j.b.quantity;
    if (load > car.capacity) return undefined;
    now += STOP_MINUTES;
    t.leave.push(now);
    at = x.site;
  }
  if (visits.length && now > car.to) return undefined;
  t.end = now;
  return t;
}

/** Every way to add a bundle to a route: at a stop already there, or at a new stop in any gap. */
export function* placements(visits: Visit[], job: Job): Generator<Visit[]> {
  const copy = () => visits.map(x => ({ ...x, up: x.up, down: x.down }));
  function* drop(list: Visit[], after: number): Generator<Visit[]> {
    for (let i = after; i < list.length; i++) {
      if (list[i].site === job.to) yield list.map((x, n) => (n === i ? { ...x, down: [...x.down, job] } : x));
    }
    for (let i = after; i <= list.length; i++) yield [...list.slice(0, i), { site: job.to, up: [], down: [job] }, ...list.slice(i)];
  }
  if (job.aboard) { yield* drop(copy(), 0); return; }
  for (let i = 0; i < visits.length; i++) {
    if (visits[i].site === job.from) yield* drop(visits.map((x, n) => (n === i ? { ...x, up: [...x.up, job] } : x)), i + 1);
  }
  for (let i = 0; i <= visits.length; i++) {
    yield* drop([...visits.slice(0, i), { site: job.from, up: [job], down: [] }, ...visits.slice(i)], i + 1);
  }
}

/** Minutes the volunteer is out, and minutes from the start of the night to their last drop-off. */
const spent = (p: Problem, v: number, visits: Visit[]) => {
  if (!visits.length) return { out: 0, last: 0 };
  const t = drive(p, v, visits);
  return t ? { out: t.end - t.begin, last: t.end - p.start } : { out: Infinity, last: Infinity };
};
/** Everyone's time together, plus the wait for the last blanket of the night. */
export function costOf(p: Problem, routes: Visit[][]) {
  const each = routes.map((r, v) => spent(p, v, r));
  return each.reduce((n, x) => n + x.out, 0) + LAST_DROP * Math.max(0, ...each.map(x => x.last));
}

export function solve(p: Problem, jobs: Job[], first: (job: Job) => boolean = () => false) {
  let routes: Visit[][] = p.vehicles.map(() => []);
  let left: Job[] = [];
  const key = (j: Job) => [j.from, j.to, j.b.quantity, j.aboard, j.owner ?? ''].join();

  /** The cheapest place for a bundle on each route. */
  function options(base: Visit[][], job: Job) {
    const each = base.map((r, v) => spent(p, v, r));
    const sum = each.reduce((n, x) => n + x.out, 0);
    const found: { v: number; visits: Visit[]; cost: number }[] = [];
    base.forEach((r, v) => {
      if (job.owner !== undefined && job.owner !== v) return;
      const others = Math.max(0, ...each.filter((_, i) => i !== v).map(x => x.last));
      let best: { v: number; visits: Visit[]; cost: number } | undefined;
      for (const visits of placements(r, job)) {
        const mine = spent(p, v, visits);
        if (mine.out === Infinity) continue;
        const cost = sum - each[v].out + mine.out + LAST_DROP * Math.max(others, mine.last);
        if (!best || cost < best.cost - 1e-9) best = { v, visits, cost };
      }
      if (best) found.push(best);
    });
    return found.sort((a, b) => a.cost - b.cost || a.v - b.v);
  }
  function insertAll(base: Visit[][], list: Job[]) {
    let now = base;
    const open = [...list];
    const failed: Job[] = [];
    while (open.length) {
      const seen = new Map<string, ReturnType<typeof options>>();
      let pick = 0, regret = -Infinity;
      for (const [i, j] of open.entries()) {
        const k = key(j);
        if (!seen.has(k)) seen.set(k, options(now, j));
        const o = seen.get(k)!;
        // Nowhere to go scores highest, so it is set aside at once; only one route left comes next.
        const r = !o.length ? Infinity : o.length === 1 ? 1e6 - o[0].cost : o[1].cost - o[0].cost;
        if (r > regret) { regret = r; pick = i; }
      }
      const [job] = open.splice(pick, 1);
      const best = seen.get(key(job))![0];
      if (best) now = now.map((r, v) => (v === best.v ? best.visits : r));
      else failed.push(job);
    }
    return { routes: now, failed };
  }
  const without = (r: Visit[], gone: Set<Job>) => r.map(x => ({ ...x, up: x.up.filter(j => !gone.has(j)), down: x.down.filter(j => !gone.has(j)) }))
    .filter(x => x.up.length || x.down.length);

  // Bundles someone already holds come first, then the shelters the coordinator put first, then the rest.
  for (const tier of [jobs.filter(j => j.owner !== undefined), jobs.filter(j => j.owner === undefined && first(j)), jobs.filter(j => j.owner === undefined && !first(j))]) {
    const r = insertAll(routes, tier);
    routes = r.routes;
    left.push(...r.failed);
  }

  let cost = costOf(p, routes);
  for (let round = 0; round < 12; round++) {
    let better = false;
    const groups = new Map<string, Job[]>();
    routes.forEach((r, v) => r.forEach(x => x.down.forEach(j => {
      for (const g of [`1:${j.b.id}`, `2:${v}:${j.from}:${j.to}`, `3:${v}:${j.from}`, `4:${v}:${j.to}`, `5:${v}`]) groups.set(g, [...(groups.get(g) ?? []), j]);
    })));
    for (const g of groups.values()) {
      const gone = new Set(g);
      if (!g.every(j => routes.some(r => r.some(x => x.down.includes(j))))) continue;
      const tried = insertAll(routes.map(r => without(r, gone)), g);
      if (tried.failed.length) continue;
      const c = costOf(p, tried.routes);
      if (c < cost - 1e-6) { routes = tried.routes; cost = c; better = true; }
    }
    if (left.length) {
      const r = insertAll(routes, left);
      if (r.failed.length < left.length) { routes = r.routes; left = r.failed; cost = costOf(p, routes); better = true; }
    }
    if (!better) break;
  }
  return { routes, left, cost };
}

export interface TourOptions { start: number; matrix?: RouteMatrix; now: string; /** Shelters to serve first. */ focus?: string[] }

export async function planTours(state: Pick<State, 'shelters' | 'points' | 'bundles' | 'volunteers'>, o: TourOptions): Promise<TourPlan> {
  const { points, shelters } = state;
  const volunteers = state.volunteers.filter(v => !v.left);
  const places = [...points, ...shelters];
  const lookup = o.matrix ?? straightLineMatrix;
  // Volunteers are only ever a starting place, so they are origins but never destinations.
  let m: Matrix = await lookup([...places, ...volunteers], places);
  if (m.minutes.flat().some(x => !Number.isFinite(x))) m = await straightLineMatrix([...places, ...volunteers], places);
  const site = new Map(places.map((x, i) => [x.id, i]));
  const p: Problem = {
    start: o.start,
    minutes: m.minutes,
    windows: places.map(x => span(x.open ?? ALL_DAY)),
    vehicles: volunteers.map((v, i) => ({ site: places.length + i, capacity: v.capacity ?? DEFAULTS.capacity, ...span(v.shift ?? DEFAULTS.shift) })),
  };
  const jobs = state.bundles.flatMap((b): Job[] => {
    if (!b.shelterId || b.status === 'delivered') return [];
    const held = b.status === 'in_transit' || (b.status === 'claimed' && !!b.claimExpiresAt && b.claimExpiresAt > o.now);
    const owner = held ? volunteers.findIndex(v => v.id === b.volunteerId) : -1;
    return [{ b, from: site.get(b.pointId)!, to: site.get(b.shelterId)!, aboard: b.status === 'in_transit', ...(owner >= 0 && { owner }) }];
  }).sort((a, b) => Number(b.owner !== undefined) - Number(a.owner !== undefined)).slice(0, MAX_JOBS);
  const focus = new Set((o.focus ?? []).map(id => site.get(id)));
  const { routes, left } = solve(p, jobs, j => focus.has(j.to));

  const round = (x: number) => Math.round(x * 10) / 10;
  let km = 0, separate = 0;
  const tours = routes.map((visits, v): Tour => {
    const who = volunteers[v];
    const t = drive(p, v, visits)!;
    let at = p.vehicles[v].site, mine = 0, alone = at;
    let load = visits.reduce((n, x) => n + x.down.filter(j => j.aboard).reduce((a, j) => a + j.b.quantity, 0), 0);
    const stops = visits.map((x, i): TourStop => {
      mine += m.km[at][x.site];
      at = x.site;
      const list = [...x.down, ...x.up];
      const items = list.reduce((n, j) => n + j.b.quantity, 0);
      load += x.up.length ? items : -items;
      const { id, name, lat, lng } = places[x.site];
      return { kind: x.up.length ? 'pickup' : 'dropoff', placeId: id, name, lat, lng, arrive: clockOf(t.arrive[i]), leave: clockOf(t.leave[i]),
        bundleIds: list.map(j => j.b.id).sort(), items, load };
    });
    for (const x of visits) for (const j of x.down) {
      separate += (j.aboard ? 0 : m.km[alone][j.from]) + m.km[j.aboard ? alone : j.from][j.to];
      alone = j.to;
    }
    km += mine;
    return { volunteerId: who.id, name: who.name, vehicle: who.vehicle ?? DEFAULTS.vehicle, capacity: p.vehicles[v].capacity, shift: who.shift ?? DEFAULTS.shift,
      start: { lat: who.lat, lng: who.lng, at: clockOf(t.begin) }, stops, km: round(mine), minutes: visits.length ? Math.round(t.end - t.begin) : 0, finish: clockOf(t.end) };
  });
  const biggest = Math.max(0, ...p.vehicles.map(x => x.capacity));
  return {
    startsAt: clockOf(o.start), source: m.source, tours, km: round(km), separateKm: round(separate), pairs: m.minutes.length * places.length,
    unserved: left.map(j => ({ bundleId: j.b.id, reason: j.b.quantity > biggest ? 'capacity' as const : 'time' as const })),
  };
}
