import { ApiFailure, route, service } from './service';
import { dynamo } from './store';

interface HttpEvent {
  requestContext: { http: { method: string; path: string } };
  body?: string;
  isBase64Encoded?: boolean;
}

const headers = {
  'content-type': 'application/json', 'cache-control': 'no-store',
  'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'content-type'
};

export async function http(event: HttpEvent, run: ReturnType<typeof service>) {
  const { method, path } = event.requestContext.http;
  if (method === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  try {
    let raw = event.body || '{}';
    if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
    if (raw.length > 8192) throw new ApiFailure(413, { error: 'TOO_LARGE' });
    const data = JSON.parse(raw);
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new SyntaxError();
    const result = await run(route(method, path, data));
    return { statusCode: 200, headers, body: JSON.stringify(result) };
  } catch (e) {
    if (e instanceof ApiFailure) return { statusCode: e.status, headers, body: JSON.stringify(e.body) };
    if (e instanceof SyntaxError) return { statusCode: 400, headers, body: '{"error":"INVALID_JSON"}' };
    console.error(e);
    return { statusCode: 500, headers, body: '{"error":"INTERNAL_ERROR"}' };
  }
}

let app: ReturnType<typeof service>;
export async function handler(event: HttpEvent | { source: 'aws.events' }) {
  app ??= service(dynamo(process.env.TABLE_NAME!));
  if ('source' in event && event.source === 'aws.events') {
    await app({ action: 'tick' });
    return;
  }
  if ('requestContext' in event) return http(event, app);
  throw new Error('Unknown event');
}
