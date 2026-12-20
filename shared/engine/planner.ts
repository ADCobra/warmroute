import type { Bundle, EventLogEntry, ExperimentResult, JournalEntry, OptimiserVersion, State, StockAlert } from '../contract';
import { LOW_STOCK_RATIO } from '../contract';
import { allocate } from './allocate';
import { coverageAsIs, planMetrics } from './metrics';
import { needsPlan } from './entities';
import { leximin, plannedKm, sortedCoverage } from './optimise';
import type { FailedEvent, Notifier, Snapshot, Store } from './types';

/*
 * Re-planning. `replan` is the one place that moves bundles between shelters. The in-browser demo runs
 * it inside each request. On AWS the request only records what changed; DynamoDB Streams then wakes the
 * optimiser (backend/src/optimiser.ts), which runs `planCity` once per city for all the changes of the
 * last few seconds. See docs/adr/0009-async-optimiser.md.
 */

const MAX_HISTORY = 12;
const MAX_ALERTS = 10;
/** Leaves room in one DynamoDB transaction for the plan itself and the journal entry. */
export const MAX_MOVES = 90;

export function track(b: Bundle, at: string, status: NonNullable<Bundle['history']>[number]['status']) {
  b.history = [...(b.history ?? []), { at, status, shelterId: b.shelterId, volunteerId: b.volunteerId }].slice(-MAX_HISTORY);
}

export function logEvent(s: State, at: string, kind: EventLogEntry['kind'], text: string) {
  s.events = [{ at, text, kind }, ...s.events].slice(0, 30);
  s.updatedAt = at;
}

export const shelterName = (s: State, id?: string) => s.shelters.find(x => x.id === id)?.name ?? 'no shelter';

/** Shelters whose coverage for an item just dropped below LOW_STOCK_RATIO. */
export function newLowStock(before: State['statuses'], after: State['statuses']) {
  const low = (x: State['statuses'][number]) => x.need > 0 && x.covered / x.need < LOW_STOCK_RATIO;
  return after.filter(x => low(x) && !before.some(y => y.shelterId === x.shelterId && y.item === x.item && low(y)));
}

export interface ReplanOptions {
  at: string;
  trigger: string;
  channel: 'sns' | 'mock';
  /** Coverage at the last plan; low-stock alerts fire when a shelter falls below the line since then. */
  planned: State['statuses'];
  maxMoves?: number;
  /** An optimiser experiment is running, and this hour belongs to this version. */
  variant?: OptimiserVersion;
}

/** Plans with both versions on the same input. v2 is used only in its own hours, and never when it is less fair. */
function compare(s: State, variant: OptimiserVersion) {
  const v1 = allocate(s, true);
  const v2 = allocate(s, true, 'v2');
  const score = (p: typeof v1) => ({ km: Math.round(plannedKm(s, p.bundles) * 10) / 10, minCoverage: p.planner?.minCoverage ?? 1,
    short: p.statuses.reduce((n, x) => n + Math.max(0, x.need - x.covered), 0) });
  const fair = leximin(sortedCoverage(v2.statuses), sortedCoverage(v1.statuses)) >= 0;
  const applied: OptimiserVersion = variant === 'v2' && fair ? 'v2' : 'v1';
  return { plan: applied === 'v2' ? v2 : v1, experiment: { variant, applied, v1: score(v1), v2: score(v2) } satisfies ExperimentResult };
}

/** Plans `s` in place, starting from `before`. Moves as few bundles as it can (see allocate.ts). */
export function replan(before: State, s: State, { at, trigger, channel, planned, maxMoves = Infinity, variant }: ReplanOptions) {
  const old = new Map(before.bundles.map(b => [b.id, b]));
  const asIs = planMetrics(s.shelters, coverageAsIs(s));
  const tried = variant && compare(s, variant);
  Object.assign(s, tried ? tried.plan : allocate(s, true));
  let more = 0;
  const moved = s.bundles.filter(b => old.get(b.id)!.shelterId !== b.shelterId);
  if (moved.length > maxMoves) {
    for (const b of moved.splice(maxMoves)) {
      more++;
      const from = old.get(b.id)!.shelterId;
      if (from) b.shelterId = from;
      else delete b.shelterId;
    }
    s.statuses = coverageAsIs(s);
    s.allocations = s.allocations.filter(a => s.bundles.find(b => b.id === a.bundleId)!.shelterId === a.shelterId);
  }
  for (const b of moved) {
    if (b.version === old.get(b.id)!.version) b.version++;
    track(b, at, 'redirected');
  }
  const kept = s.bundles.filter(b => b.shelterId && old.get(b.id)!.shelterId === b.shelterId &&
    (b.status === 'available' || b.status === 'claimed')).length;
  if (moved.length || trigger) {
    s.lastPlan = { at, trigger, kept, moved: moved.map(b => ({ bundleId: b.id, from: old.get(b.id)!.shelterId, to: b.shelterId })),
      impact: { before: asIs, after: planMetrics(s.shelters, s.statuses) } };
  }
  if (moved.length) {
    s.lastMove = s.lastPlan;
    const text = moved.map(b => {
      const from = old.get(b.id)!.shelterId;
      return b.shelterId ? `${b.id} ${from ? shelterName(s, from) + ' → ' : '→ '}${shelterName(s, b.shelterId)}` : `${b.id} is now spare`;
    }).join('; ');
    logEvent(s, at, 'rebalance', `Re-planned: moved ${moved.length} bundle${moved.length === 1 ? '' : 's'} (${text}), kept ${kept} as they were.`);
  }
  const alerts: StockAlert[] = newLowStock(planned, s.statuses).map(x => ({
    at, shelterId: x.shelterId, item: x.item, covered: x.covered, need: x.need, trigger, channel,
  }));
  if (alerts.length) {
    s.alerts = [...alerts, ...(s.alerts ?? [])].slice(0, MAX_ALERTS);
    for (const a of alerts) {
      logEvent(s, at, 'alert', `Low stock: ${shelterName(s, a.shelterId)} has only ${a.covered} of ${a.need} ${a.item}s covered. ` +
        (channel === 'sns' ? 'Coordinators alerted through Amazon SNS.' : 'Coordinators alerted.'));
    }
  }
  return { moved, alerts, more, experiment: tried?.experiment };
}

export interface AlertOutcome { sent: boolean; deadLettered: boolean }
/** Sends low-stock alerts. A failure never undoes the plan: it goes to the dead-letter queue. */
export async function sendAlerts(alerts: StockAlert[], s: State, pk: string, at: string, notifier: Notifier,
  deadLetter?: (event: FailedEvent) => Promise<void>): Promise<AlertOutcome> {
  try {
    await notifier.publish(alerts, s);
    return { sent: true, deadLettered: false };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.warn('Low-stock alert failed:', error);
    if (!deadLetter) return { sent: false, deadLettered: false };
    try {
      await deadLetter({ type: 'low-stock-alert', at, sandbox: pk, error, payload: alerts });
      return { sent: false, deadLettered: true };
    } catch (dlqError) {
      console.error('Dead-letter queue unavailable:', dlqError instanceof Error ? dlqError.message : dlqError);
      return { sent: false, deadLettered: false };
    }
  }
}

export interface PlanCityOptions {
  clock?: () => string;
  notifier?: Notifier;
  deadLetter?: (event: FailedEvent) => Promise<void>;
  wait?: (ms: number) => Promise<void>;
  /** Which optimiser version this hour belongs to, when an experiment is running (flags.ts). */
  experiment?: (pk: string, at: string) => Promise<OptimiserVersion | undefined>;
}
export interface PlanCityResult { moved: number; alerts: number; deadLettered: number; attempts: number; conflicts: number; planner?: State['planner'] }

/** One sentence for everything that changed since the last plan. */
export function triggerText(changes: Pick<JournalEntry, 'summary'>[]) {
  const last = changes.at(-1)?.summary ?? '';
  return changes.length > 1 ? `${last} (+${changes.length - 1} more)` : last;
}

/**
 * Plans one city from what is stored now. Safe to run twice or at the same time as claims: every bundle
 * it moves is written only if nobody has touched that bundle since, and if anyone has, it reads again.
 */
export async function planCity(store: Store, pk: string, options: PlanCityOptions = {}): Promise<PlanCityResult> {
  const clock = options.clock ?? (() => new Date().toISOString());
  const wait = options.wait ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const total: PlanCityResult = { moved: 0, alerts: 0, deadLettered: 0, attempts: 0, conflicts: 0 };
  let failures = 0;
  while (failures < 8) {
    total.attempts++;
    const prev = await store.read(pk);
    if (!prev) return total;
    const waiting = (prev.journal ?? []).filter(e => (e.id ?? '') > (prev.through ?? '') && needsPlan(e));
    if (!waiting.length && !total.moved) return total; // an earlier run already covered these changes
    const at = clock();
    const { planPending: _p, ...was } = prev.state;
    const s = structuredClone(was) as State;
    s.events = [];
    const planned = prev.planned ?? prev.state.statuses;
    const trigger = waiting.length ? triggerText(waiting) : prev.state.lastPlan?.trigger ?? '';
    const channel = options.notifier?.channel ?? 'mock';
    // Flags are never a reason to miss a plan.
    const variant = await options.experiment?.(pk, at).catch(() => undefined);
    const { moved, alerts, more, experiment } = replan(was, s, { at, trigger, channel, planned, maxMoves: MAX_MOVES, variant });
    const entry: JournalEntry = { seq: 0, at, action: 'plan', summary: `Re-planned: ${moved.length} moved`, log: s.events,
      data: { trigger, channel, moves: moved.map(b => ({ bundleId: b.id, to: b.shelterId })), ...(experiment && { experiment }),
        ...(alerts.length && { alerts: alerts.map(a => ({ shelterId: a.shelterId, item: a.item, covered: a.covered, need: a.need })) }) } };
    const next: Snapshot = { ...prev, state: s, planned: s.statuses, through: waiting.at(-1)?.id ?? prev.through, journal: [...prev.journal ?? [], entry] };
    if (!await store.save(prev, next)) {
      failures++;
      total.conflicts++;
      await wait(Math.random() * Math.min(400, 20 * 2 ** failures));
      continue;
    }
    total.moved += moved.length;
    total.planner = s.planner;
    if (alerts.length) {
      total.alerts += alerts.length;
      if (options.notifier && (await sendAlerts(alerts, s, pk, at, options.notifier, options.deadLetter)).deadLettered) total.deadLettered++;
    }
    if (!more) return total;
  }
  throw new Error(`Could not plan ${pk}: the city kept changing`);
}

/** Applies a recorded 'plan' journal entry during a replay. */
export function applyPlan(before: State, e: JournalEntry, planned: State['statuses']): State {
  const s = structuredClone(before);
  const { trigger, channel, moves, experiment } = e.data as { experiment?: ExperimentResult; trigger: string; channel: 'sns' | 'mock'; moves: { bundleId: string; to?: string }[] };
  const key = (xs: { bundleId: string; to?: string }[]) => xs.map(x => `${x.bundleId}>${x.to ?? ''}`).sort().join();
  replan(before, s, { at: e.at, trigger, channel, planned, maxMoves: MAX_MOVES, variant: experiment?.variant });
  if (key((s.lastPlan?.at === e.at ? s.lastPlan.moved : []).map(m => ({ bundleId: m.bundleId, to: m.to }))) === key(moves)) {
    s.statuses = coverageAsIs(s); // in the order the store reads them back
    return s;
  }
  // A claim landed while the plan was being made, so planning again gives another answer: use the recorded one.
  const r = structuredClone(before);
  for (const m of moves) {
    const b = r.bundles.find(x => x.id === m.bundleId)!;
    if (m.to) b.shelterId = m.to;
    else delete b.shelterId;
    b.version++;
    track(b, e.at, 'redirected');
  }
  r.statuses = coverageAsIs(r);
  r.events = [...(e.log ?? []), ...r.events].slice(0, 30);
  r.updatedAt = e.at;
  return r;
}
