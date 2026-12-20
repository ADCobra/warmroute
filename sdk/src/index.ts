import { Operations } from './operations.js';
import type { components } from './schema.js';

export type { components, operations, paths } from './schema.js';
export { verifyWebhook, type WebhookHeaders } from './webhooks.js';
export type WebhookEvent = components['schemas']['WebhookEvent'];
export type State = components['schemas']['State'];
export type Bundle = components['schemas']['Bundle'];

export interface ClientOptions {
  /** The API address, such as https://abc.execute-api.ap-south-1.amazonaws.com */
  baseUrl: string;
  /** A Cognito id token, or a function that returns a fresh one. Leave out for the open demo and open data. */
  token?: string | (() => string | Promise<string>);
  /** Demo only (no sign-in): who you are. */
  demo?: { tenant?: string; role?: 'coordinator' | 'volunteer' | 'shelter' | 'viewer'; user?: string; sandbox?: string };
  /** Extra tries after a network error, a 429 or a 5xx. Default 3. */
  retries?: number;
  fetch?: typeof fetch;
}

export class WarmRouteError extends Error {
  constructor(readonly status: number, readonly code: string, readonly details: Record<string, unknown> = {}) {
    super(`${code} (${status})`);
    this.name = 'WarmRouteError';
  }
}

/**
 * The WarmRoute API. Every method matches one operation in docs/openapi.yaml.
 * Each change carries a requestId that stays the same on every retry, so a lost answer never applies a change twice.
 */
export class WarmRoute extends Operations {
  constructor(private readonly options: ClientOptions) { super(); }

  protected async request<T>(method: 'GET' | 'POST', path: string, body?: object, query: Record<string, string | undefined> = {}): Promise<T> {
    const { baseUrl, token, demo = {}, retries = 3, fetch: send = fetch } = this.options;
    const url = new URL(baseUrl.replace(/\/$/, '') + path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, v);
    const payload = method === 'POST' ? JSON.stringify({ requestId: crypto.randomUUID(), ...body }) : undefined;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await send(url, {
          method, body: payload, redirect: 'error', signal: AbortSignal.timeout(15_000),
          headers: {
            ...(payload && { 'content-type': 'application/json' }),
            ...(token && { authorization: `Bearer ${typeof token === 'function' ? await token() : token}` }),
            ...(demo.tenant && { 'x-warmroute-tenant': demo.tenant }), ...(demo.role && { 'x-warmroute-role': demo.role }),
            ...(demo.user && { 'x-warmroute-user': demo.user }), ...(demo.sandbox && { 'x-warmroute-sandbox': demo.sandbox }),
          },
        });
      } catch (e) {
        if (attempt >= retries) throw new WarmRouteError(0, 'NETWORK', { cause: String(e) });
        await pause(attempt);
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < retries) { await pause(attempt); continue; }
      const text = await res.text();
      const data: unknown = res.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(text || 'null') : text;
      if (!res.ok) {
        const { error, ...rest } = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
        throw new WarmRouteError(res.status, String(error ?? 'HTTP_ERROR'), rest);
      }
      return data as T;
    }
  }
}

const pause = (attempt: number) => new Promise(r => setTimeout(r, Math.random() * Math.min(5000, 250 * 2 ** attempt)));
