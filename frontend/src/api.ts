import {
  ClaimConflictError,
  type Bundle,
  type CheckinProposal,
  type ClaimConflict,
  type PhotoUpload,
  type PhotoView,
  type RouteInfo,
  type State,
  type WarmRouteApi,
} from '../../shared/contract';
import { mockRequest, mockSubscribe, PHOTO_PREFIX, startMockEveningSchedule } from './mock/mockApi';
import { deviceId, enqueue, flush, flushBatch, isOffline, onOfflineChange, OfflineError, type QueuedAction, type QueuedKind } from './offline';
import { sandbox } from './sandbox';
import { identityHeaders, identity } from './identity';
import type { SyncResult } from '../../shared/contract';
import type { Delta } from '../../shared/engine/delta';

/**
 * Picks the backend: the real AWS API when VITE_API_URL is set, otherwise the in-browser
 * mock, which runs the same engine code.
 */

const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';

/**
 * Cities in other cells (docs/adr/0010): VITE_CELLS='{"dhanbad":{"api":"https://…","ws":"wss://…"}}'.
 * A city that is not listed uses VITE_API_URL and VITE_WS_URL.
 */
const CELLS = (() => {
  try {
    return JSON.parse((import.meta.env.VITE_CELLS as string | undefined) || '{}') as Record<string, { api: string; ws: string }>;
  } catch {
    return {};
  }
})();
const apiUrl = () => CELLS[identity().tenant]?.api.replace(/\/$/, '') ?? API_URL;

export const usingMock = API_URL === '';
if (usingMock) startMockEveningSchedule(sandbox, () => identity().tenant);
/** The same code served from this computer (backend/scripts/local.ts), not AWS. */
export const localServer = /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(API_URL);
export const backendLabel = usingMock ? 'Mock API (in browser)' : localServer ? 'Local server (in memory)' : 'AWS · API Gateway + Lambda + DynamoDB';

/** One API call as seen by the "Under the hood" panel. */
export interface CallTrace {
  at: number;
  method: string;
  path: string;
  status: number;
  /** Round trip measured in the browser. */
  ms: number;
  /** Time spent inside Lambda (or the mock engine). */
  serverMs?: number;
  store?: string;
  attempts?: number;
  conflicts?: number;
  outcome?: string;
  requestId?: string;
}

const traces: CallTrace[] = [];
const traceListeners = new Set<() => void>();
export function getTraces() {
  return traces;
}
export function onTrace(fn: () => void) {
  traceListeners.add(fn);
  return () => {
    traceListeners.delete(fn);
  };
}

const CHANGES = /^\/(bundles\/[^/]+\/(claim|pickup|deliver|release|photo)|inbox\/[^/]+\/(confirm|dismiss)|integrations\/.+|sync)$/;
const changed = new Set<() => void>();

/** AWS was too busy to start the request (a new account runs 10 at once). Nothing ran, so asking again is safe. */
const tooBusy = (status: number, text: string) => (status === 503 || status === 429) && !text.includes('"error"');
const BUSY_TRIES = 9;

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const t0 = performance.now();
  const payload = body ? JSON.stringify(body) : undefined;
  let status: number;
  let text: string;
  let header: (name: string) => string | null;
  if (isOffline()) throw new OfflineError();
  if (usingMock) {
    const res = await mockRequest(method, path, payload, sandbox, identityHeaders());
    status = res.statusCode;
    text = res.body;
    header = (n) => res.headers[n] ?? null;
  } else {
    let res: Response;
    // Reads, and writes with a request id, can be repeated without counting twice.
    const repeatable = method === 'GET' || !!(body as { requestId?: string } | undefined)?.requestId;
    for (let n = 1; ; n++) {
      try {
        res = await fetch(`${apiUrl()}${path}`, {
          method,
          headers: { ...(payload ? { 'Content-Type': 'application/json' } : {}), 'x-warmroute-sandbox': sandbox, ...identityHeaders() },
          body: payload,
        });
      } catch {
        throw new OfflineError(); // no connection
      }
      status = res.status;
      text = await res.text();
      if (!repeatable || n >= BUSY_TRIES || !tooBusy(status, text)) break;
      // Wait a little longer each time, at random, so that everyone does not come back together.
      await new Promise((r) => setTimeout(r, 100 + Math.random() * Math.min(2500, 250 * 2 ** n)));
    }
    header = (name) => res.headers.get(name);
  }
  if (method === 'POST' || header('x-wr-attempts') !== '1' || status !== 200) {
    traces.unshift({
      at: Date.now(),
      method,
      path,
      status,
      ms: Math.round(performance.now() - t0),
      serverMs: Number(header('x-wr-ms') ?? '') || undefined,
      store: header('x-wr-store') ?? undefined,
      attempts: Number(header('x-wr-attempts') ?? '') || undefined,
      conflicts: Number(header('x-wr-conflicts') ?? '') || 0,
      outcome: decodeURIComponent(header('x-wr-outcome') ?? ''),
      requestId: header('x-wr-request-id') ?? undefined,
    });
    traces.length = Math.min(traces.length, 40);
    traceListeners.forEach((fn) => fn());
  }
  // Without a push, the screen that made a change (or lost a race) should not wait for the next poll.
  if (method === 'POST' && (status === 200 || status === 409) && CHANGES.test(path) && liveMode === 'polling') changed.forEach((fn) => fn());
  const data = text ? JSON.parse(text) : undefined;
  if (status === 409 && data?.error === 'ALREADY_CLAIMED') {
    throw new ClaimConflictError(data as ClaimConflict);
  }
  if (status < 200 || status >= 300) throw new Error(data?.message ?? data?.error ?? `${method} ${path} failed (${status})`);
  return data as T;
}

/** Platform endpoints (events, what-if, insights, sync, integrations, open data). */
export const platformCall = <T,>(method: 'GET' | 'POST', path: string, body?: unknown) => call<T>(method, path, body);

/** Raw text (CSV) from the open-data API. */
export async function getText(path: string): Promise<string> {
  if (usingMock) return (await mockRequest('GET', path, undefined, sandbox, identityHeaders())).body;
  return (await fetch(`${apiUrl()}${path}${path.includes('?') ? '&' : '?'}tenant=${identity().tenant}`, { headers: { 'x-warmroute-sandbox': sandbox } })).text();
}
/** The address a partner's code would call. */
export const apiBase = usingMock ? 'https://your-api.execute-api.ap-south-1.amazonaws.com' : API_URL;
export const openDataBase = usingMock ? '(in-browser mock)' : API_URL;

const enc = encodeURIComponent;

/** A change answers with the new state, so show it at once instead of waiting for the next update. */
const stateListeners = new Set<(s: State) => void>();
export function onState(fn: (s: State) => void) {
  stateListeners.add(fn);
  return () => {
    stateListeners.delete(fn);
  };
}
export const showState = (s: State) => stateListeners.forEach((fn) => fn(s));
const shown = async (answer: Promise<State>) => {
  const s = await answer;
  showState(s);
  return s;
};
export const api: WarmRouteApi = {
  getState: () => call<State>('GET', '/state'),
  claim: (id, body) => call<Bundle>('POST', `/bundles/${enc(id)}/claim`, body),
  pickup: (id, body) => call<Bundle>('POST', `/bundles/${enc(id)}/pickup`, body),
  deliver: (id, body) => call<Bundle>('POST', `/bundles/${enc(id)}/deliver`, body),
  release: (id, body) => call<Bundle>('POST', `/bundles/${enc(id)}/release`, body),
  externalDonation: (id, body) => shown(call<State>('POST', `/shelters/${enc(id)}/external-donation`, body)),
  resetDemo: () => shown(call<State>('POST', '/demo/reset')),
  setForecast: (body) => shown(call<State>('POST', '/demo/forecast', body)),
  forecastCheck: (body = {}) => shown(call<State>('POST', '/demo/forecast-check', body)),
  parseCheckin: (id, body) => call<CheckinProposal>('POST', `/shelters/${enc(id)}/checkin`, body),
  updateHeadcount: (id, body) => shown(call<State>('POST', `/shelters/${enc(id)}/headcount`, body)),
  route: (body) => call<RouteInfo>('POST', '/routes', body),
  photoUpload: (id, body) => call<PhotoUpload>('POST', `/bundles/${enc(id)}/photo-upload`, body),
  attachPhoto: (id, body) => call<Bundle>('POST', `/bundles/${enc(id)}/photo`, body),
  photoView: (id) => call<PhotoView>('POST', `/bundles/${enc(id)}/photo-view`),
};

/* ---------- Volunteer actions that survive a lost connection ---------- */

/** Every queued action carries its own idempotency key, so a replay after a lost response is harmless. */
function send(a: Omit<QueuedAction, 'id' | 'at'>): Promise<Bundle> {
  const body = { volunteerId: a.volunteerId, requestId: a.requestId };
  if (a.kind === 'claim') return api.claim(a.bundleId, body);
  if (a.kind === 'deliver') return api.deliver(a.bundleId, body);
  if (a.kind === 'pickup') return api.pickup(a.bundleId, body);
  return api.release(a.bundleId, body);
}

/**
 * Runs a volunteer action now, or queues it on the phone when there is no connection.
 * Returns 'queued' when it was saved for later.
 */
export async function volunteerAction(kind: QueuedKind, bundleId: string, volunteerId: string): Promise<Bundle | 'queued'> {
  const a = { kind, bundleId, volunteerId, requestId: newRequestId() };
  if (!isOffline()) {
    try {
      return await send(a);
    } catch (e) {
      if (!(e instanceof OfflineError)) throw e;
    }
  }
  enqueue(a);
  return 'queued';
}

/** Sends the queue in one /sync batch; falls back to one request per tap if /sync is unavailable. */
export const sendQueued = async () => {
  try {
    await flushBatch((ops) => call<SyncResult>('POST', '/sync', { deviceId, ops: ops.map(({ kind, bundleId, volunteerId, requestId, hlc }) => ({ kind, bundleId, volunteerId, requestId, hlc })) }));
  } catch {
    await flush(send);
  }
};
// Send the queue as soon as the connection is back, and keep trying every 10 s.
onOfflineChange(() => {
  if (!isOffline()) void sendQueued();
});
setInterval(() => void sendQueued(), 10_000);

/* ---------- Delivery photos (Amazon S3) ---------- */

/** Shrinks a camera photo to a JPEG before upload. */
async function shrink(file: File, maxSide: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read the photo'))), 'image/jpeg', 0.8));
}

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** Upload: ask the API for a presigned S3 URL, PUT the photo straight to S3, then attach it to the bundle. */
export async function uploadDeliveryPhoto(bundleId: string, volunteerId: string, file: File): Promise<Bundle> {
  const image = await shrink(file, usingMock ? 480 : 1280);
  const { key, uploadUrl } = await api.photoUpload(bundleId, { volunteerId, contentType: 'image/jpeg' });
  if (uploadUrl.startsWith('mock:')) {
    localStorage.setItem(PHOTO_PREFIX + key, await toDataUrl(image));
  } else {
    const res = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: image });
    if (!res.ok) throw new Error(`Photo upload failed (${res.status})`);
  }
  return api.attachPhoto(bundleId, { volunteerId, key });
}

/* ---------- Real-time updates ---------- */

const WS_URL = (import.meta.env.VITE_WS_URL as string | undefined) ?? '';
export type LiveMode = 'broadcast' | 'websocket' | 'polling';
let liveMode: LiveMode = usingMock ? 'broadcast' : 'polling';
const liveListeners = new Set<() => void>();
export const getLiveMode = () => liveMode;
export function onLiveMode(fn: () => void) {
  liveListeners.add(fn);
  return () => {
    liveListeners.delete(fn);
  };
}
function setLive(m: LiveMode) {
  liveMode = m;
  liveListeners.forEach((f) => f());
}

/**
 * Calls fn whenever the shared state may have changed, with no polling where possible.
 * Mock: a BroadcastChannel between tabs (each "phone"). AWS: the WebSocket API, pushed by the
 * DynamoDB Stream projector after every committed write; polling every 2 s only if it drops.
 * A pushed delta goes to `merge`, which returns false when the screen must fetch instead.
 * The mock refreshes every 15 s, to notice claims that simply time out. On AWS the every-minute sweep
 * pushes those too, so a connected screen only fetches every 5 minutes, as a safety net. A screen
 * nobody is looking at disconnects after a minute, and catches up when it is opened again.
 */
export function subscribe(fn: () => void, merge: (delta: Delta) => boolean): () => void {
  const slow = setInterval(fn, usingMock ? 15_000 : 300_000);
  if (usingMock) {
    const unsub = mockSubscribe(fn);
    return () => {
      unsub();
      clearInterval(slow);
    };
  }
  changed.add(fn);
  let ws: WebSocket | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;
  let closed = false;
  let retry = 1000;
  const startPolling = () => {
    setLive('polling');
    poll ??= setInterval(fn, 2000);
  };
  const connect = () => {
    const url = CELLS[identity().tenant]?.ws ?? WS_URL;
    if (closed || document.hidden) return;
    if (!url) return startPolling();
    const q = new URLSearchParams({ sandbox, tenant: identity().tenant, role: identity().role });
    ws = new WebSocket(`${url}?${q}`);
    ws.onopen = () => {
      retry = 1000;
      setLive('websocket');
      if (poll) clearInterval(poll);
      poll = null;
      fn();
    };
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(String(e.data)) as { type?: string };
        if (m.type === 'delta' && merge(m as Delta)) return;
      } catch {
        // Not something we understand: fetch.
      }
      fn();
    };
    ws.onclose = () => {
      ws = null;
      if (closed || document.hidden) return;
      startPolling();
      setTimeout(connect, (retry = Math.min(retry * 2, 30_000)));
    };
  };
  connect();
  let sleep: ReturnType<typeof setTimeout> | undefined;
  const onVisible = () => {
    clearTimeout(sleep);
    if (!document.hidden) {
      fn();
      if (!ws) connect();
      return;
    }
    sleep = setTimeout(() => {
      ws?.close();
      if (poll) clearInterval(poll);
      poll = null;
    }, 60_000);
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    closed = true;
    changed.delete(fn);
    clearTimeout(sleep);
    document.removeEventListener('visibilitychange', onVisible);
    ws?.close();
    if (poll) clearInterval(poll);
    clearInterval(slow);
  };
}

export function newRequestId(): string {
  return crypto.randomUUID();
}
