import type { Bundle, EventLogEntry, InboxItem, JournalEntry, Shelter, State } from '../contract';
import { ITEMS } from '../contract';
import { needsPlan, type Row } from './entities';
import { coverageAsIs } from './metrics';

/*
 * Live updates carry only what changed. The projector turns changed DynamoDB items into one small
 * message per city, and each screen merges it into the state it already has, so nobody downloads the
 * whole state again. Anything a screen can't merge safely (a reset, a gap) makes it fetch once.
 */
export interface Delta {
  type: 'delta';
  at: string;
  set: { k: string; d: unknown }[];
  log: EventLogEntry[];
  /** True while a change is waiting for the optimiser, false once it has run. */
  pending?: boolean;
}

export function deltaOf(rows: Row[]): Delta | { type: 'changed' } {
  const entries = rows.filter(r => r.kind === 'journal').map(r => r.entry as JournalEntry);
  // A reset replaces everything.
  if (entries.some(e => e.action === 'genesis' || e.action === 'reset')) return { type: 'changed' };
  const set = new Map<string, unknown>();
  for (const r of rows) {
    if (!/^(META|PLAN|BRIEF|SHELTER#|BUNDLE#|INBOX#|WHY#)/.test(r.sk)) continue;
    const { planned: _planned, through: _through, ...data } = r.data as Record<string, unknown>;
    // Screens only take the forecast from META, so volunteers' names and places are not sent around.
    set.set(r.sk, r.sk === 'META' ? { forecast: data.forecast } : Array.isArray(r.data) ? r.data : data);
  }
  const last = entries.filter(e => e.action === 'plan' || needsPlan(e)).at(-1);
  const delta: Delta = {
    type: 'delta', at: entries.at(-1)?.at ?? '', set: [...set].map(([k, d]) => ({ k, d })),
    log: entries.flatMap(e => [...(e.log ?? [])].reverse()).reverse(), ...(last && { pending: last.action !== 'plan' }),
  };
  // API Gateway refuses WebSocket messages over 128 KB.
  return JSON.stringify(delta).length > 100_000 ? { type: 'changed' } : delta;
}

/** Returns the merged state, or undefined when the caller should fetch the whole state instead. */
export function applyDelta(state: State, delta: Delta): State | undefined {
  const s = { ...state };
  let why = s.allocations;
  for (const { k, d } of delta.set) {
    const id = k.slice(k.indexOf('#') + 1);
    if (k === 'META') {
      s.forecast = (d as Pick<State, 'forecast'>).forecast;
    } else if (k === 'BRIEF') {
      s.nightPlan = d as State['nightPlan'];
    } else if (k === 'PLAN') {
      const { planner, lastPlan, lastMove, alerts } = d as Partial<State>;
      Object.assign(s, { planner, lastPlan, lastMove, alerts });
    } else if (k.startsWith('BUNDLE#')) {
      const i = s.bundles.findIndex(b => b.id === id);
      if (i < 0) return undefined;
      // Messages can arrive late or twice; never go back to an older version.
      if ((d as Bundle).version >= s.bundles[i].version) s.bundles = s.bundles.map((b, n) => (n === i ? (d as Bundle) : b));
    } else if (k.startsWith('SHELTER#')) {
      const i = s.shelters.findIndex(x => x.id === id);
      if (i < 0) return undefined;
      s.shelters = s.shelters.map((x, n) => (n === i ? (d as Shelter) : x));
    } else if (k.startsWith('INBOX#')) {
      s.inbox = [d as InboxItem, ...(s.inbox ?? []).filter(x => x.id !== id)].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 20);
    } else if (k.startsWith('WHY#')) {
      why = [...why.filter(a => a.shelterId !== id), ...(d as State['allocations'])];
    }
  }
  const order = new Map(s.bundles.map((b, i) => [b.id, ITEMS.indexOf(b.item) * 1e6 + i]));
  const open = new Map(s.bundles.filter(b => b.status === 'available' || b.status === 'claimed').map(b => [b.id, b.shelterId]));
  s.allocations = why.filter(a => open.get(a.bundleId) === a.shelterId).sort((a, b) => order.get(a.bundleId)! - order.get(b.bundleId)!);
  s.statuses = coverageAsIs(s);
  const seen = new Set(s.events.map(e => e.at + e.text));
  s.events = [...delta.log.filter(e => !seen.has(e.at + e.text)), ...s.events].slice(0, 30);
  if (delta.at > s.updatedAt) s.updatedAt = delta.at;
  if (delta.pending !== undefined) s.planPending = delta.pending || undefined;
  return s;
}
