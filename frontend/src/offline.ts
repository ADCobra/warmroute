import { sandbox } from './sandbox';
import { hlcClock } from '../../shared/engine/hlc';
import type { SyncResult } from '../../shared/contract';

/**
 * Offline support for volunteers. Ranchi's outskirts have patchy signal, so a volunteer's
 * claim / pick-up / delivery taps are queued on the phone and sent, in order, when the
 * connection comes back. Every action carries an idempotency key (requestId) created at the tap,
 * so a resend after a lost response returns the first result and never applies twice.
 */

export class OfflineError extends Error {
  constructor() {
    super('OFFLINE');
    this.name = 'OfflineError';
  }
}

export type QueuedKind = 'claim' | 'pickup' | 'deliver' | 'release';
export interface QueuedAction {
  id: string;
  at: string;
  kind: QueuedKind;
  bundleId: string;
  volunteerId: string;
  /** Idempotency key, created when the volunteer taps and reused on every resend. */
  requestId: string;
  /** Hybrid logical clock at the tap: the server applies a batch in this order. */
  hlc?: string;
}
export interface FlushResult {
  at: string;
  sent: number;
  failed: { action: QueuedAction; error: string }[];
  /** Taps the server accepted after applying a conflict rule (e.g. an expired claim re-claimed). */
  notes?: { action: QueuedAction; detail: string }[];
}

/** One id per phone (browser), used as the tie-breaker in its clock. */
const DEVICE_KEY = 'warmroute.device';
export const deviceId = localStorage.getItem(DEVICE_KEY) ?? (() => {
  const id = 'ph-' + crypto.randomUUID().slice(0, 8);
  localStorage.setItem(DEVICE_KEY, id);
  return id;
})();
const clock = hlcClock(deviceId);

const SIM_KEY = 'warmroute.simulateOffline';
const QUEUE_KEY = `warmroute.queue.${sandbox}`;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

let simulated = localStorage.getItem(SIM_KEY) === '1';
let lastFlush: FlushResult | null = null;

/** True when the device has no connection, or the demo's "Simulate offline" switch is on. */
export function isOffline() {
  return simulated || !navigator.onLine;
}
export function isSimulatedOffline() {
  return simulated;
}
export function setSimulatedOffline(value: boolean) {
  simulated = value;
  localStorage.setItem(SIM_KEY, value ? '1' : '0');
  emit();
}

export function queued(): QueuedAction[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as QueuedAction[];
  } catch {
    return [];
  }
}
function save(q: QueuedAction[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  emit();
}
export function enqueue(a: Omit<QueuedAction, 'id' | 'at'>) {
  save([...queued(), { ...a, id: crypto.randomUUID(), at: new Date().toISOString(), hlc: clock.now() }]);
}
export function getLastFlush() {
  return lastFlush;
}

/** Changes in connectivity, the queue, or a finished flush. */
export function onOfflineChange(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

let flushing = false;
/** Sends queued actions oldest first. Stops at the first network failure and keeps the rest. */
export async function flush(send: (a: QueuedAction) => Promise<unknown>) {
  if (flushing || isOffline() || queued().length === 0) return;
  flushing = true;
  const result: FlushResult = { at: new Date().toISOString(), sent: 0, failed: [] };
  try {
    for (const a of queued()) {
      try {
        await send(a);
        result.sent++;
      } catch (e) {
        if (e instanceof OfflineError) break;
        // The world moved on while offline (e.g. someone else claimed it). Drop it and tell the volunteer.
        result.failed.push({ action: a, error: e instanceof Error ? e.message : String(e) });
      }
      save(queued().filter((x) => x.id !== a.id));
    }
  } finally {
    flushing = false;
    if (result.sent || result.failed.length) lastFlush = result;
    emit();
  }
}

/**
 * Sends the whole queue in one /sync call. The server applies it in clock order and answers each tap
 * with a conflict rule's outcome: applied, duplicate, reconciled, lost-race, superseded or rejected.
 */
export async function flushBatch(sendBatch: (ops: QueuedAction[]) => Promise<SyncResult>) {
  if (flushing || isOffline() || queued().length === 0) return;
  flushing = true;
  const batch = queued();
  const result: FlushResult = { at: new Date().toISOString(), sent: 0, failed: [], notes: [] };
  try {
    const res = await sendBatch(batch.map(a => ({ ...a, hlc: a.hlc ?? clock.now() })));
    for (const r of res.results) {
      const action = batch.find(a => a.requestId === r.requestId);
      if (!action) continue;
      if (r.outcome === 'applied' || r.outcome === 'duplicate') result.sent++;
      else if (r.outcome === 'reconciled') { result.sent++; result.notes!.push({ action, detail: r.detail }); }
      else result.failed.push({ action, error: r.detail });
    }
    save(queued().filter(x => !batch.some(b => b.id === x.id)));
  } catch (e) {
    if (!(e instanceof OfflineError)) {
      // Not a lost connection: fall back to sending one by one next time.
      throw e;
    }
  } finally {
    flushing = false;
    if (result.sent || result.failed.length) lastFlush = result;
    emit();
  }
}

window.addEventListener('online', emit);
window.addEventListener('offline', emit);
