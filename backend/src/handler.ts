import { handle } from '../../shared/engine/http';
import { service } from '../../shared/engine/service';
import { bedrockParser } from './bedrock';
import { dynamo } from './store';

interface HttpEvent {
  requestContext: { http: { method: string; path: string }; requestId?: string };
  headers?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
}

export function http(event: HttpEvent, run: ReturnType<typeof service>, store = 'DynamoDB') {
  const { method, path } = event.requestContext.http;
  let body = event.body;
  if (body && event.isBase64Encoded) body = Buffer.from(body, 'base64').toString('utf8');
  return handle(run, {
    method, path, body, store,
    sandbox: event.headers?.['x-warmroute-sandbox'],
    requestId: event.requestContext.requestId,
  });
}

let app: ReturnType<typeof service>;
export async function handler(event: HttpEvent | { source: 'aws.events' }) {
  app ??= service(dynamo(process.env.TABLE_NAME!), { parseCheckin: bedrockParser });
  if ('source' in event && event.source === 'aws.events') {
    // Sweeps the shared demo. Private sandboxes release expired claims when they are next read.
    await app({ action: 'tick' });
    return;
  }
  if ('requestContext' in event) return http(event, app);
  throw new Error('Unknown event');
}
