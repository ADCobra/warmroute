import type { EventsView, ExperimentResult, Forecast, JournalEntry, OptimiserVersion, State } from '../contract';
import { memoryStore } from './memoryStore';
import { applyPlan } from './planner';
import { service, sandboxKey, type Operation } from './service';

/*
 * Event sourcing and CQRS. Every command that changed a demo is appended to its journal in the same
 * conditional write as the new state (service.ts). From the journal we can:
 *  - replay: rebuild the exact state at any point of the night ("rewind the night"), and
 *  - project read models: who delivered what, what each shelter received, activity by hour.
 * In AWS a DynamoDB Stream copies each new journal entry to the EventLog table and the S3 data lake
 * (backend/src/projector.ts); in the browser demo the same functions run on the local journal.
 */

/** Rebuilds the state as it was right after journal entry `upTo` (inclusive). */
export async function replay(all: JournalEntry[], upTo = Infinity): Promise<State> {
  // Start from the newest snapshot that is not past the moment asked for.
  const from = all.reduce((best, e, i) => (e.action === 'snapshot' && e.seq <= upTo ? i : best), 0);
  const entries = all.slice(from);
  const start = entries[0];
  if (!start || (start.action !== 'genesis' && start.action !== 'snapshot')) throw new Error('A journal starts with genesis or a snapshot');
  const tenant = String(start.data.tenant ?? 'ranchi');
  const sandbox = String(start.data.sandbox ?? 'live');
  const channel = start.data.channel === 'sns' ? 'sns' : 'mock';
  const planning = start.data.planning === 'async' ? 'async' : 'inline';
  const store = memoryStore('Replay');
  let at = start.at;
  let forecast = start.data.forecast as Forecast | undefined;
  let variant: OptimiserVersion | undefined;
  const run = service(store, {
    clock: () => at,
    fetchWeather: async () => forecast!,
    notifier: { channel, publish: async () => {} },
    wait: async () => {},
    planning,
    experiment: async () => variant,
  });
  const pk = sandboxKey(sandbox, tenant);
  if (start.action === 'snapshot') {
    const state = start.data.state as State;
    await store.save(undefined, { pk, revision: 'replay', generation: 'replay', state, journal: [start], planned: start.data.planned as State['statuses'] | undefined });
  } else {
    await run({ action: 'reset', sandbox, tenant });
  }
  for (const e of entries.slice(1)) {
    if (e.seq > upTo) break;
    if (e.action === 'snapshot') continue;
    if (e.action === 'plan') {
      const prev = (await store.read(pk))!;
      const { planPending: _p, ...was } = prev.state;
      const state = applyPlan(was, e, prev.planned ?? was.statuses);
      await store.save(prev, { ...prev, revision: e.id ?? String(e.seq), state, planned: state.statuses });
      continue;
    }
    at = e.at;
    forecast = (e.data.forecast as Forecast | undefined) ?? forecast;
    variant = (e.data.experiment as ExperimentResult | undefined)?.variant;
    const { forecast: _f, experiment: _x, ...data } = e.data;
    const op = { ...data, action: e.action, sandbox, tenant, ...(e.requestId && { requestId: e.requestId }) } as Operation;
    await run(op);
  }
  return (await store.read(pk))!.state;
}

/** Read models built from the journal (the query side of CQRS). */
export function project(entries: JournalEntry[], state: State, tenant: string): EventsView {
  const byAction: Record<string, number> = {};
  const vols = new Map(state.volunteers.map(v => [v.id, { volunteerId: v.id, name: v.name, claims: 0, deliveries: 0, cancels: 0, itemsDelivered: 0 }]));
  const shelters = new Map(state.shelters.map(s => [s.id, { shelterId: s.id, name: s.name, donations: 0, donatedItems: 0, checkins: 0, deliveredItems: 0 }]));
  const bundles = new Map(state.bundles.map(b => [b.id, b]));
  const hourly = new Map<string, number>();
  for (const e of entries) {
    if (e.action === 'genesis' || e.action === 'snapshot' || e.action === 'plan' || e.action === 'note') continue;
    byAction[e.action] = (byAction[e.action] ?? 0) + 1;
    const hour = e.at.slice(0, 13) + ':00Z';
    hourly.set(hour, (hourly.get(hour) ?? 0) + 1);
    const d = e.data as Record<string, unknown>;
    const v = typeof d.volunteerId === 'string' ? vols.get(d.volunteerId) : undefined;
    if (v && e.action === 'claim') v.claims++;
    if (v && e.action === 'release') v.cancels++;
    if (e.action === 'deliver') {
      const b = bundles.get(String(d.target));
      if (v) { v.deliveries++; v.itemsDelivered += b?.quantity ?? 0; }
      const sh = b?.shelterId ? shelters.get(b.shelterId) : undefined;
      if (sh && b) sh.deliveredItems += b.quantity;
    }
    if (e.action === 'donation') {
      const sh = shelters.get(String(d.target));
      if (sh) { sh.donations++; sh.donatedItems += Number(d.quantity) || 0; }
    }
    if (e.action === 'headcount' || (e.action === 'inbox-resolve' && d.decision === 'confirm')) {
      const sid = e.action === 'headcount' ? String(d.target) : state.inbox?.find(x => x.id === d.target)?.shelterId;
      const sh = sid ? shelters.get(sid) : undefined;
      if (sh) sh.checkins++;
    }
  }
  return {
    tenant,
    entries: entries.slice(-200).reverse(),
    projections: {
      byAction,
      volunteers: [...vols.values()],
      shelters: [...shelters.values()],
      hourly: [...hourly.entries()].map(([hour, events]) => ({ hour, events })),
    },
  };
}
