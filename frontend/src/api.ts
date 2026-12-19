import {
  ClaimConflictError,
  type Bundle,
  type CheckinProposal,
  type ClaimConflict,
  type State,
  type WarmRouteApi,
} from '../../shared/contract';
import { mockRequest, mockSubscribe } from './mock/mockApi';
import { sandbox } from './sandbox';

/**
 * Picks the backend: the real AWS API when VITE_API_URL is set, otherwise the in-browser
 * mock, which runs the same engine code.
 */

const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export const usingMock = API_URL === '';
export const backendLabel = usingMock ? 'Mock API (in browser)' : 'AWS · API Gateway + Lambda + DynamoDB';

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

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const t0 = performance.now();
  const payload = body ? JSON.stringify(body) : undefined;
  let status: number;
  let text: string;
  let header: (name: string) => string | null;
  if (usingMock) {
    const res = await mockRequest(method, path, payload, sandbox);
    status = res.statusCode;
    text = res.body;
    header = (n) => res.headers[n] ?? null;
  } else {
    const res = await fetch(`${API_URL}${path}`, {
      method,
      headers: { ...(payload ? { 'Content-Type': 'application/json' } : {}), 'x-warmroute-sandbox': sandbox },
      body: payload,
    });
    status = res.status;
    text = await res.text();
    header = (n) => res.headers.get(n);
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
  const data = text ? JSON.parse(text) : undefined;
  if (status === 409 && data?.error === 'ALREADY_CLAIMED') {
    throw new ClaimConflictError(data as ClaimConflict);
  }
  if (status < 200 || status >= 300) throw new Error(data?.message ?? data?.error ?? `${method} ${path} failed (${status})`);
  return data as T;
}

const enc = encodeURIComponent;
export const api: WarmRouteApi = {
  getState: () => call<State>('GET', '/state'),
  claim: (id, body) => call<Bundle>('POST', `/bundles/${enc(id)}/claim`, body),
  pickup: (id, body) => call<Bundle>('POST', `/bundles/${enc(id)}/pickup`, body),
  deliver: (id, body) => call<Bundle>('POST', `/bundles/${enc(id)}/deliver`, body),
  release: (id, body) => call<Bundle>('POST', `/bundles/${enc(id)}/release`, body),
  externalDonation: (id, body) => call<State>('POST', `/shelters/${enc(id)}/external-donation`, body),
  resetDemo: () => call<State>('POST', '/demo/reset'),
  setForecast: (body) => call<State>('POST', '/demo/forecast', body),
  parseCheckin: (id, body) => call<CheckinProposal>('POST', `/shelters/${enc(id)}/checkin`, body),
  updateHeadcount: (id, body) => call<State>('POST', `/shelters/${enc(id)}/headcount`, body),
};

/** Calls fn whenever the shared state may have changed. Mock: instant; AWS: polls every 2 s. */
export function subscribe(fn: () => void): () => void {
  if (usingMock) {
    const unsub = mockSubscribe(fn);
    const timer = setInterval(fn, 5000); // catches claim expiry
    return () => {
      unsub();
      clearInterval(timer);
    };
  }
  const timer = setInterval(fn, 2000);
  return () => clearInterval(timer);
}

export function newRequestId(): string {
  return crypto.randomUUID();
}
