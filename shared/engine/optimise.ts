import { ITEMS, perPersonFor, type Allocation, type Bundle, type Item, type OptimiserVersion, type PlannerInfo, type Shelter, type ShelterStatus, type State } from '../contract';
import { distanceKm, priority, REBALANCE_MARGIN, totalPeople, type Plan } from './allocate';

/*
 * Min-cost-flow optimiser for one cold night.
 *
 * Objective (lower is better), summed over items and shelters:
 *
 *   J = Σ need·d²                 d = shortfall ratio (1 − covered/need, floored at 0)
 *     − TIE · priority · min(covered, need)
 *     + KM  · km driven by each bundle still to move
 *     + MOVE · quantity           for every bundle redirected away from its current shelter or made spare (re-plans only)
 *
 * need·d² is convex, and its marginal value for one bundle of q items is about 2·q·d: the next bundle is
 * worth most where the shortfall ratio is largest, which is the greedy rule "lowest coverage first",
 * but decided for all bundles at once. Priority (children, older people, sleeping outdoors) and
 * distance only break near-ties. MOVE = 2·REBALANCE_MARGIN, so a re-plan redirects an unclaimed bundle
 * only when the gain is worth a 15-point coverage gap, the same stability rule as the greedy re-plan.
 *
 * Network, per item: source → each open bundle (capacity 1) → each shelter (cost: km, plus MOVE if it
 * leaves its current shelter) → sink through "slots" (one per bundle-sized step of remaining need, cost
 * = the exact change in J for that step). Slot costs rise step by step because J is convex, so
 * successive shortest paths (Bellman-Ford on the residual graph, stopping when no negative-cost path is
 * left) find the minimum-cost assignment. Steps assume the item's median bundle size; with mixed sizes
 * that is an approximation, so the result is re-scored exactly before it is used.
 *
 * Safety: delivered and on-the-way bundles never move, claimed bundles keep the greedy plan's
 * destination, and the optimiser's plan is used only when its exact objective is strictly lower than
 * the greedy plan's AND its sorted coverage is at least as fair (leximin). Otherwise the greedy plan
 * stands, so the optimiser can never make tonight worse than the greedy rules would.
 */

type Input = Pick<State, 'shelters' | 'points' | 'bundles' | 'forecast'>;

// A getter, not a constant: allocate.ts and this file import each other, so REBALANCE_MARGIN
// is only defined once both modules have loaded.
export const WEIGHTS = { TIE: 0.3, KM: 0.02, get MOVE() { return 2 * REBALANCE_MARGIN; } };
/** Version 2 counts a kilometre four times as much. It runs only as an experiment (flags.ts). */
export const WEIGHTS_V2: Weights = { TIE: 0.3, KM: 0.08, get MOVE() { return 2 * REBALANCE_MARGIN; } };
type Weights = { readonly TIE: number; readonly KM: number; readonly MOVE: number };
const SCALE = 1e6;
const EPS = 1e-9;

/** Exact objective of a plan. `original` gives each bundle's destination before the re-plan. */
export function objective(input: Input, bundles: Bundle[], original?: Map<string, string | undefined>, w: Weights = WEIGHTS) {
  const perPerson = perPersonFor(input.forecast.minTempC);
  const points = new Map(input.points.map(p => [p.id, p]));
  const shelters = new Map(input.shelters.map(s => [s.id, s]));
  let j = 0;
  for (const item of ITEMS) {
    for (const s of input.shelters) {
      const need = totalPeople(s) * perPerson;
      if (need === 0) continue;
      const covered = s.receivedExternal[item] + bundles.filter(b => b.item === item && b.shelterId === s.id).reduce((n, b) => n + b.quantity, 0);
      const d = Math.max(0, 1 - covered / need);
      j += need * d * d - w.TIE * priority(s) * Math.min(covered, need);
    }
  }
  for (const b of bundles) {
    if (b.status !== 'available' && b.status !== 'claimed') continue;
    // Changing a bundle's directions costs MOVE, whether it goes elsewhere or becomes spare.
    const from = original?.get(b.id);
    if (from && from !== b.shelterId) j += w.MOVE * b.quantity;
    if (b.shelterId) j += w.KM * distanceKm(points.get(b.pointId)!, shelters.get(b.shelterId)!);
  }
  return j;
}

/** Coverage ratios of every shelter and item, lowest first (for the leximin fairness check). */
export function sortedCoverage(statuses: ShelterStatus[]) {
  return statuses.filter(x => x.need > 0).map(x => Math.min(1, x.covered / x.need)).sort((a, b) => a - b);
}

/** 1 if a is fairer than b, -1 if less fair, 0 if equal (lexicographic on sorted coverage). */
export function leximin(a: number[], b: number[]) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] > b[i] + EPS) return 1;
    if (a[i] < b[i] - EPS) return -1;
  }
  return 0;
}

/** Straight-line km from pick-up to shelter for everything still to move. */
export const plannedKm = (input: Input, bundles: Bundle[]) => {
  const points = new Map(input.points.map(p => [p.id, p]));
  const shelters = new Map(input.shelters.map(s => [s.id, s]));
  return bundles.reduce((n, b) => b.shelterId && (b.status === 'available' || b.status === 'claimed')
    ? n + distanceKm(points.get(b.pointId)!, shelters.get(b.shelterId)!) : n, 0);
};

/* ---------- Min-cost flow (successive shortest paths) ---------- */

interface Edge { to: number; cap: number; cost: number; rev: number }

class Network {
  readonly g: Edge[][];
  constructor(n: number) { this.g = Array.from({ length: n }, () => []); }
  add(from: number, to: number, cap: number, cost: number) {
    this.g[from].push({ to, cap, cost, rev: this.g[to].length });
    this.g[to].push({ to: from, cap: 0, cost: -cost, rev: this.g[from].length - 1 });
    return this.g[from][this.g[from].length - 1];
  }
  /** Pushes one unit at a time along the cheapest path while that path has negative cost. */
  minCost(source: number, sink: number) {
    const n = this.g.length;
    for (let round = 0; round < 10_000; round++) {
      const dist = new Array<number>(n).fill(Infinity);
      const prev: [number, number][] = new Array(n);
      dist[source] = 0;
      for (let i = 0; i < n; i++) {
        let changed = false;
        for (let u = 0; u < n; u++) {
          if (dist[u] === Infinity) continue;
          this.g[u].forEach((e, k) => {
            if (e.cap > 0 && dist[u] + e.cost < dist[e.to]) {
              dist[e.to] = dist[u] + e.cost;
              prev[e.to] = [u, k];
              changed = true;
            }
          });
        }
        if (!changed) break;
      }
      if (!(dist[sink] < 0)) return;
      for (let v = sink; v !== source; v = prev[v][0]) {
        const e = this.g[prev[v][0]][prev[v][1]];
        e.cap -= 1;
        this.g[v][e.rev].cap += 1;
      }
    }
  }
}

/**
 * Exact clean-up after the flow: slot sizes use the median bundle, so with mixed sizes a bundle can
 * land where it no longer helps. Try moving each open bundle to every shelter or to spare, keep any
 * change that lowers the exact objective, and repeat until nothing improves.
 */
function polish(input: Input, bundles: Bundle[], original: Map<string, string | undefined>, w: Weights) {
  const targets: (string | undefined)[] = [undefined, ...input.shelters.map(s => s.id)];
  let best = objective(input, bundles, original, w);
  for (let round = 0; round < 20; round++) {
    let improved = false;
    for (const b of bundles) {
      if (b.status !== 'available') continue;
      const keep = b.shelterId;
      for (const t of targets) {
        if (t === b.shelterId) continue;
        b.shelterId = t;
        const j = objective(input, bundles, original, w);
        if (j < best - 1e-9) {
          best = j;
          improved = true;
        } else b.shelterId = keep;
        if (b.shelterId !== keep) break;
      }
      if (!b.shelterId) delete b.shelterId;
    }
    if (!improved) break;
  }
  return bundles;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** Min-cost-flow assignment of open (available) bundles, starting from the greedy plan. */
function flow(input: Input, greedy: Plan, stable: boolean, original: Map<string, string | undefined>, w: Weights): Bundle[] {
  const perPerson = perPersonFor(input.forecast.minTempC);
  const points = new Map(input.points.map(p => [p.id, p]));
  const bundles = greedy.bundles.map(b => ({ ...b }));
  for (const item of ITEMS) {
    const open = bundles.filter(b => b.item === item && b.status === 'available');
    if (open.length === 0) continue;
    const q = median(open.map(b => b.quantity));
    const shelters = input.shelters;
    const fixed = (s: Shelter) => s.receivedExternal[item] + bundles
      .filter(b => b.item === item && b.shelterId === s.id && b.status !== 'available').reduce((n, b) => n + b.quantity, 0);
    const SRC = 0, sink = open.length + shelters.length + 1;
    const net = new Network(sink + 1);
    const legs: { b: Bundle; s: Shelter; e: Edge }[] = [];
    shelters.forEach((s, si) => {
      const node = open.length + 1 + si;
      const need = totalPeople(s) * perPerson;
      if (need === 0) return;
      let covered = fixed(s);
      const tie = w.TIE * priority(s);
      while (covered < need) {
        const d0 = 1 - covered / need;
        const step = Math.min(q, need - covered);
        const d1 = Math.max(0, d0 - q / need);
        net.add(node, sink, 1, Math.round(SCALE * (need * (d1 * d1 - d0 * d0) - tie * step)));
        covered += q;
      }
      open.forEach((b, bi) => {
        const from = original.get(b.id);
        // Keeping a bundle where it was headed earns MOVE back, so sending it elsewhere or leaving it
        // spare both cost MOVE (a constant shift of the objective, which keeps every path cost exact).
        const move = stable && from === s.id ? -w.MOVE * b.quantity : 0;
        const cost = w.KM * distanceKm(points.get(b.pointId)!, s) + move;
        legs.push({ b, s, e: net.add(bi + 1, node, 1, Math.round(SCALE * cost)) });
      });
    });
    open.forEach((_, bi) => net.add(SRC, bi + 1, 1, 0));
    net.minCost(SRC, sink);
    for (const b of open) delete b.shelterId;
    for (const { b, s, e } of legs) if (e.cap === 0) b.shelterId = s.id;
  }
  return polish(input, bundles, original, w);
}

/** Statuses and reasons for a plan, in the same order as the greedy planner. */
function describePlan(input: Input, greedy: Plan, bundles: Bundle[], original: Map<string, string | undefined>) {
  const perPerson = perPersonFor(input.forecast.minTempC);
  const points = new Map(input.points.map(p => [p.id, p]));
  const statuses: ShelterStatus[] = [];
  for (const item of ITEMS) {
    for (const s of input.shelters) {
      const mine = bundles.filter(b => b.item === item && b.shelterId === s.id);
      statuses.push({
        shelterId: s.id, item, need: totalPeople(s) * perPerson,
        covered: s.receivedExternal[item] + mine.reduce((n, b) => n + b.quantity, 0),
        delivered: mine.filter(b => b.status === 'delivered').reduce((n, b) => n + b.quantity, 0),
      });
    }
  }
  const st = (id: string, item: Item) => statuses.find(x => x.shelterId === id && x.item === item)!;
  const name = (id?: string) => input.shelters.find(s => s.id === id)?.name ?? '';
  const cov = (id: string, item: Item) => `${st(id, item).covered}/${st(id, item).need} ${item}s`;
  const describe = (s: Shelter, b: Bundle) => {
    const p = points.get(b.pointId)!;
    return `${s.people.children} children and ${s.people.elderly} older adults, ${s.kind === 'outdoor' ? 'sleeping outdoors' : 'indoors'}. ` +
      `${distanceKm(p, s).toFixed(1)} km from ${p.name}.`;
  };
  const greedyDest = new Map(greedy.bundles.map(b => [b.id, b.shelterId]));
  const greedyReason = new Map(greedy.allocations.map(a => [a.bundleId, a.reason]));
  const allocations: Allocation[] = [];
  for (const item of ITEMS) {
    for (const b of bundles) {
      if (b.item !== item || !b.shelterId || (b.status !== 'available' && b.status !== 'claimed')) continue;
      const s = input.shelters.find(x => x.id === b.shelterId)!;
      const from = original.get(b.id);
      let reason = greedyDest.get(b.id) === b.shelterId ? greedyReason.get(b.id) : undefined;
      if (!reason && from && from !== b.shelterId) {
        reason = `Redirected from ${name(from)} (${cov(from, item)} without it) to ${s.name}, which was further behind (${cov(s.id, item)}). ${describe(s, b)}`;
      }
      reason ??= `Optimised plan: ${s.name} gets it to raise the lowest coverage tonight (${cov(s.id, item)} planned). ${describe(s, b)}`;
      allocations.push({ bundleId: b.id, shelterId: b.shelterId, reason });
    }
  }
  return { statuses, allocations };
}

/** Chooses between the greedy plan and the min-cost-flow plan. Never returns a plan worse than greedy. */
export function optimise(input: Input, greedy: Plan, stable: boolean, version: OptimiserVersion = 'v1'): Plan {
  const w = version === 'v2' ? WEIGHTS_V2 : WEIGHTS;
  const original = new Map(input.bundles.map(b => [b.id, stable ? b.shelterId : undefined]));
  const greedyJ = objective(input, greedy.bundles, original, w);
  const round = (x: number) => Math.round(x * 1000) / 1000;
  const info = (method: PlannerInfo['method'], plan: Plan, j: number, summary: string): PlannerInfo => ({
    method, objective: round(j), greedyObjective: round(greedyJ),
    kmSaved: Math.max(0, round(plannedKm(input, greedy.bundles) - plannedKm(input, plan.bundles))),
    minCoverage: round(sortedCoverage(plan.statuses)[0] ?? 1), summary, ...(version === 'v2' && { version }),
  });
  let candidate: Bundle[];
  try {
    candidate = flow(input, greedy, stable, original, w);
  } catch {
    return { ...greedy, planner: info('greedy', greedy, greedyJ, 'Greedy plan (optimiser unavailable).') };
  }
  const j = objective(input, candidate, original, w);
  const described = describePlan(input, greedy, candidate, original);
  const fairer = leximin(sortedCoverage(described.statuses), sortedCoverage(greedy.statuses));
  if (j < greedyJ - 1e-6 && fairer >= 0) {
    const plan: Plan = { bundles: candidate, ...described };
    const saved = plannedKm(input, greedy.bundles) - plannedKm(input, candidate);
    const summary = fairer > 0
      ? 'Min-cost-flow optimiser found a fairer plan than the greedy rules.'
      : saved > 0.05
        ? `Min-cost-flow optimiser: same fairness as the greedy rules with ${saved.toFixed(1)} km less driving.`
        : 'Min-cost-flow optimiser improved priority tie-breaks at the same fairness.';
    return { ...plan, planner: info('min-cost-flow', plan, j, summary) };
  }
  return { ...greedy, planner: info('greedy', greedy, greedyJ, 'Min-cost-flow optimiser checked the plan: the greedy rules were already optimal.') };
}
