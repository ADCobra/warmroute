import { handle, type HttpResult } from '../../../shared/engine/http';
import { service } from '../../../shared/engine/service';
import type { Receipt, Snapshot, Store } from '../../../shared/engine/types';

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
    return true;
  },
};

const listeners = new Set<() => void>();
window.addEventListener('storage', (e) => {
  if (e.key?.startsWith(PREFIX) && !e.key.startsWith(PREFIX + 'r.')) listeners.forEach((fn) => fn());
});

const run = service(localStore);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function mockSubscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function mockRequest(method: string, path: string, body: string | undefined, sandbox: string): Promise<HttpResult> {
  await sleep(method === 'GET' ? 20 : 60 + Math.random() * 160); // feel like a network
  return handle(run, { method, path, body, sandbox, store: localStore.name, requestId: 'local-' + crypto.randomUUID().slice(0, 8) });
}
