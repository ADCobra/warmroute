import {
  ClaimConflictError,
  type Bundle,
  type ClaimConflict,
  type State,
  type WarmRouteApi,
} from '../../shared/contract';
import { mockApi } from './mock/mockApi';

/**
 * Picks the backend: the real AWS API when VITE_API_URL is set, otherwise the in-browser mock.
 */

const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export const usingMock = API_URL === '';
export const backendLabel = usingMock ? 'Mock API (in browser)' : 'AWS · API Gateway + Lambda';

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (res.status === 409 && data?.error === 'ALREADY_CLAIMED') {
    throw new ClaimConflictError(data as ClaimConflict);
  }
  if (!res.ok) throw new Error(data?.message ?? data?.error ?? `${method} ${path} failed (${res.status})`);
  return data as T;
}

const httpApi: WarmRouteApi = {
  getState: () => call<State>('GET', '/state'),
  claim: (id, body) => call<Bundle>('POST', `/bundles/${encodeURIComponent(id)}/claim`, body),
  pickup: (id, body) => call<Bundle>('POST', `/bundles/${encodeURIComponent(id)}/pickup`, body),
  deliver: (id, body) => call<Bundle>('POST', `/bundles/${encodeURIComponent(id)}/deliver`, body),
  release: (id, body) => call<Bundle>('POST', `/bundles/${encodeURIComponent(id)}/release`, body),
  externalDonation: (id, body) =>
    call<State>('POST', `/shelters/${encodeURIComponent(id)}/external-donation`, body),
  resetDemo: () => call<State>('POST', '/demo/reset'),
  setForecast: (body) => call<State>('POST', '/demo/forecast', body),
};

export const api: WarmRouteApi = usingMock ? mockApi : httpApi;

/** Calls fn whenever the shared state may have changed. Mock: instant; AWS: polls every 2 s. */
export function subscribe(fn: () => void): () => void {
  if (usingMock) {
    const unsub = mockApi.subscribe(fn);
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
