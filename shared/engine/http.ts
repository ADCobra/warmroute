import { ApiFailure, route, type service } from './service';
import type { Trace } from './types';

export const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'content-type,x-warmroute-sandbox',
  'access-control-expose-headers': 'x-wr-request-id,x-wr-store,x-wr-attempts,x-wr-conflicts,x-wr-outcome,x-wr-ms',
};

export interface HttpResult { statusCode: number; headers: Record<string, string>; body: string }

/** Turns one HTTP request into an engine operation. Shared by Lambda, the local server and the browser demo. */
export async function handle(
  run: ReturnType<typeof service>,
  req: { method: string; path: string; body?: string; sandbox?: string; requestId?: string; store: string },
): Promise<HttpResult> {
  const started = Date.now();
  const trace: Trace = { attempts: 0, conflicts: 0, outcome: '' };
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
    const op = { ...route(req.method, req.path, data), sandbox: req.sandbox };
    return reply(200, await run(op, trace));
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
