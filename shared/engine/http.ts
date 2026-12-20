import { ApiFailure, route } from './service';
import { routePlatform, type RawResult } from './platform';
import type { Actor, Role } from '../contract';
import type { Trace } from './types';

export const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'content-type,x-warmroute-sandbox,idempotency-key,x-warmroute-tenant,x-warmroute-role,x-warmroute-user,authorization,x-signature',
  'access-control-expose-headers': 'x-wr-request-id,x-wr-store,x-wr-attempts,x-wr-conflicts,x-wr-outcome,x-wr-ms',
};

export interface HttpResult { statusCode: number; headers: Record<string, string>; body: string }

/** The engine, wrapped by the platform layer (platform.ts). */
export type Runner = (op: never, trace: Trace) => Promise<unknown>;

const ROLES: Role[] = ['coordinator', 'volunteer', 'shelter', 'viewer'];

/**
 * Who is calling. With Amazon Cognito the API Gateway JWT authorizer has already verified the token,
 * and its claims say the tenant (custom:tenant) and role (cognito:groups). Without a token, the demo
 * accepts x-warmroute-tenant / x-warmroute-role headers unless AUTH_REQUIRED is set.
 */
export function actorFrom(claims: Record<string, unknown> | undefined, headers: Record<string, string | undefined>, authRequired = false): Actor | undefined {
  if (claims && (claims['custom:tenant'] || claims['cognito:groups'])) {
    const groups = String(claims['cognito:groups'] ?? '').replace(/[[\]"]/g, '').split(/[ ,]+/);
    const role = ROLES.find(r => groups.includes(r)) ?? 'viewer';
    return { role, tenant: String(claims['custom:tenant'] ?? 'ranchi'), userId: String(claims['custom:volunteerId'] ?? claims.sub ?? '') || undefined };
  }
  if (authRequired) throw new ApiFailure(401, { error: 'UNAUTHORIZED' });
  const tenant = headers['x-warmroute-tenant'];
  const role = headers['x-warmroute-role'] as Role | undefined;
  if (!tenant && !role) return undefined;
  return { role: role && ROLES.includes(role) ? role : 'coordinator', tenant: tenant || 'ranchi', userId: headers['x-warmroute-user'] || undefined };
}

/** Turns one HTTP request into an engine operation. Shared by Lambda, the local server and the browser demo. */
export async function handle(
  run: Runner,
  req: { method: string; path: string; body?: string; sandbox?: string; requestId?: string; idempotencyKey?: string; store: string; actor?: Actor; signature?: string; query?: Record<string, string | undefined> },
  trace: Trace = { attempts: 0, conflicts: 0, outcome: '' },
): Promise<HttpResult> {
  const started = Date.now();
  const headers: Record<string, string> = { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS_HEADERS };
  const reply = (statusCode: number, body: unknown): HttpResult => {
    Object.assign(headers, {
      'x-wr-request-id': req.requestId ?? '',
      'x-wr-store': req.store,
      'x-wr-attempts': String(trace.attempts),
      'x-wr-conflicts': String(trace.conflicts),
      'x-wr-outcome': encodeURIComponent(trace.outcome),
      'x-wr-ms': String(Date.now() - started),
    });
    return { statusCode, headers, body: typeof body === 'string' ? body : JSON.stringify(body) };
  };
  if (req.method === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  try {
    const raw = req.body || '{}';
    if (raw.length > 8192) throw new ApiFailure(413, { error: 'TOO_LARGE' });
    const data = JSON.parse(raw);
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new SyntaxError();
    // The standard Idempotency-Key header works as well as requestId in the body.
    if (req.idempotencyKey && data.requestId === undefined && req.method === 'POST') data.requestId = req.idempotencyKey;
    if (req.signature && data.signature === undefined) data.signature = req.signature;
    const routed = routePlatform(req.method, req.path, data, raw) ?? route(req.method, req.path, data);
    const actor = req.actor;
    const isPublic = req.path.startsWith('/open/') || req.path === '/tenants';
    // Public data names its city in the URL, so CloudFront can cache one copy per city.
    const city = isPublic ? req.query?.tenant : undefined;
    const op = { ...routed, sandbox: req.sandbox, ...(actor && { actor, tenant: actor.tenant }), ...(city && { tenant: city }) };
    const result = await run(op as never, trace);
    if (isPublic && req.method === 'GET' && !req.sandbox) {
      headers['cache-control'] = req.path === '/open/v1/status' ? 'public, max-age=15' : 'public, max-age=30, s-maxage=60, stale-while-revalidate=300, stale-if-error=3600';
    }
    if (result && typeof result === 'object' && (result as RawResult).__raw) {
      const r = result as RawResult;
      const out = reply(200, r.body);
      out.headers['content-type'] = r.contentType;
      return out;
    }
    // Route 53 health checks read this code: 503 only when claims themselves are down, so a late plan
    // or a missing forecast never moves everyone to the other region.
    if (req.path === '/open/v1/status' && (result as { overall?: string }).overall === 'down') return reply(503, result);
    return reply(200, result);
  } catch (e) {
    if (e instanceof ApiFailure) {
      if (e.body.error === 'ALREADY_CLAIMED') {
        trace.outcome = trace.conflicts
          ? `${req.store} rejected ${trace.conflicts} stale write${trace.conflicts === 1 ? '' : 's'} (condition check failed), re-read, then refused: already claimed`
          : 'Refused: someone else already holds this claim';
      } else trace.outcome ||= `Refused: ${e.body.error}`;
      return reply(e.status, e.body);
    }
    if (e instanceof SyntaxError) return reply(400, { error: 'INVALID_JSON' });
    console.error(e);
    return reply(500, { error: 'INTERNAL_ERROR' });
  }
}
