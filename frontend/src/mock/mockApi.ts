import { actorFrom, handle, type HttpResult } from '../../../shared/engine/http';
import { service } from '../../../shared/engine/service';
import { platform } from '../../../shared/engine/platform';
import { chaos } from '../../../shared/engine/chaos';
import { experimentFrom, sideFlags } from '../../../shared/engine/flags';
import { fromBase64, localCipher, toBase64 } from '../../../shared/engine/privacy';
import { mapSide } from '../../../shared/engine/side';
import { eventsOf } from '../../../shared/engine/webhooks';
import type { Notifier, PhotoStore, Receipt, Snapshot, Store } from '../../../shared/engine/types';

/**
 * In-browser stand-in for AWS. It runs the very same engine as the Lambda function
 * (shared/engine), with localStorage in place of DynamoDB, so several tabs (for
 * example two volunteer "phones") share one demo.
 */

const PREFIX = 'warmroute.v2.';

const localStore: Store = {
  name: 'Browser storage (mock)',
  async read(pk) {
    const raw = localStorage.getItem(PREFIX + pk);
    return raw ? (JSON.parse(raw) as Snapshot) : undefined;
  },
  async receipt(key) {
    const raw = localStorage.getItem(PREFIX + 'r.' + key);
    return raw ? (JSON.parse(raw) as Receipt) : undefined;
  },
  async save(previous, next, receipt) {
    // Runs without awaiting, so this compare-and-set is atomic in the browser,
    // just like DynamoDB's conditional write.
    const raw = localStorage.getItem(PREFIX + next.pk);
    const live = raw ? (JSON.parse(raw) as Snapshot) : undefined;
    if (live?.revision !== previous?.revision) return false;
    if (receipt && localStorage.getItem(PREFIX + 'r.' + receipt.pk)) return false;
    localStorage.setItem(PREFIX + next.pk, JSON.stringify(next));
    if (receipt) localStorage.setItem(PREFIX + 'r.' + receipt.pk, JSON.stringify(receipt));
    listeners.forEach((fn) => fn());
    channel?.postMessage({ type: 'changed', pk: next.pk, seq: next.state.journalSeq });
    // Stand-in for the stream that feeds webhooks. Sending is simulated: nothing leaves this browser.
    const before = previous?.state.journalSeq ?? 0;
    const events = (next.journal ?? []).filter((e) => e.seq > before).flatMap((e) => eventsOf(e));
    if (events.length) void run.announce(next.pk, events).catch(() => {});
    return true;
  },
};

const listeners = new Set<() => void>();
// Real-time between tabs ("phones"): the in-browser stand-in for the WebSocket push.
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('warmroute.live');
if (channel) channel.onmessage = () => listeners.forEach((fn) => fn());
else {
  window.addEventListener('storage', (e) => {
    if (e.key?.startsWith(PREFIX) && !e.key.startsWith(PREFIX + 'r.')) listeners.forEach((fn) => fn());
  });
}

/* Chaos switch (Reliability page): injects lost write races, failures and delays on this browser's store. */
const CHAOS_KEY = 'warmroute.chaos';
export const isChaos = () => localStorage.getItem(CHAOS_KEY) === '1';
export function setChaos(on: boolean) {
  localStorage.setItem(CHAOS_KEY, on ? '1' : '0');
}
const chaotic = chaos(localStore, { conflict: 0.3, error: 0.04, maxDelayMs: 250 });
const store: Store = {
  name: localStore.name,
  read: (pk) => (isChaos() ? chaotic.read(pk) : localStore.read(pk)),
  receipt: (k) => (isChaos() ? chaotic.receipt(k) : localStore.receipt(k)),
  save: (p, n, r, g) => (isChaos() ? chaotic.save(p, n, r, g) : localStore.save(p, n, r, g)),
};
export const chaosInjected = chaotic.injected;

/** Stand-in for Amazon SNS: the alert shows in the app (event log and alert card) only. */
const mockNotifier: Notifier = { channel: 'mock', async publish() {} };

/** Stand-in for Amazon S3: photos are kept as small data URLs in this browser. */
export const PHOTO_PREFIX = 'warmroute.photo.';
const mockPhotos: PhotoStore = {
  async uploadUrl(key) {
    return 'mock:' + key;
  },
  async viewUrl(key) {
    const url = localStorage.getItem(PHOTO_PREFIX + key);
    if (!url) throw new Error('PHOTO_NOT_FOUND');
    return url;
  },
};

/** Stand-in for the records beside the plan: webhooks, sealed messages, flags. */
const SIDE = 'warmroute.side.';
const side = mapSide({
  get: (k) => localStorage.getItem(SIDE + k),
  set: (k, v) => localStorage.setItem(SIDE + k, v),
  remove: (k) => localStorage.removeItem(SIDE + k),
  keys: () => Object.keys(localStorage).filter((k) => k.startsWith(SIDE)).map((k) => k.slice(SIDE.length)),
});
/** Stand-in for AWS KMS. The key stays in this browser, so this shows the steps and protects nothing. */
const KEY = 'warmroute.demoKey';
if (!localStorage.getItem(KEY)) localStorage.setItem(KEY, toBase64(crypto.getRandomValues(new Uint8Array(32))));
const flags = sideFlags(side);

const engine = service(store, { notifier: mockNotifier, photos: mockPhotos, experiment: experimentFrom(flags) });
const run = platform(engine, store, { side, flags, cipher: localCipher(fromBase64(localStorage.getItem(KEY)!)) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Local stand-in for the evening EventBridge schedule: while the app is open, run the same
 * forecast check at 4, 7 and 10 PM IST, once per slot.
 */
export const EVENING_CHECKS_IST = ['16:00', '19:00', '22:00'];
export function startMockEveningSchedule(sandbox: string, tenantNow: () => string) {
  const tick = () => {
    const ist = new Date(Date.now() + 5.5 * 3600_000);
    const hhmm = ist.toISOString().slice(11, 16);
    const slot = EVENING_CHECKS_IST.find((t) => hhmm >= t && hhmm < t.slice(0, 3) + '05');
    if (!slot) return;
    const key = `${PREFIX}evening.${sandbox}.${tenantNow()}.${ist.toISOString().slice(0, 10)}.${slot}`;
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
    void handle(engine, { method: 'POST', path: '/demo/forecast-check', body: '{}', sandbox, store: localStore.name, requestId: 'schedule',
      actor: { role: 'coordinator', tenant: tenantNow() } });
  };
  tick();
  setInterval(tick, 60_000);
}

export function mockSubscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function mockRequest(method: string, path: string, body: string | undefined, sandbox: string, headers: Record<string, string> = {}): Promise<HttpResult> {
  await sleep(method === 'GET' ? 20 : 60 + Math.random() * 160); // feel like a network
  return handle(run, {
    method, path, body, sandbox, store: localStore.name, requestId: 'local-' + crypto.randomUUID().slice(0, 8),
    actor: actorFrom(undefined, headers),
  });
}
