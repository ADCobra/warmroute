import { actorFrom, handle, type Runner } from '../../shared/engine/http';
import { platform, type IncomingMessage } from '../../shared/engine/platform';
import { chaos, type ChaosOptions } from '../../shared/engine/chaos';
import { entityStore } from '../../shared/engine/entities';
import { tableSide } from '../../shared/engine/side';
import { sandboxKey, service } from '../../shared/engine/service';
import { DEFAULT_TENANT, TENANT_IDS, tenantInfo } from '../../shared/engine/seed';
import { checkinReader } from './bedrock';
import { cell, secret } from './config';
import { kmsCipher, locationMatrix, locationRoutes, s3Photos, sqsDeadLetter, sqsDrafts, sqsHooks, sqsIngest } from './aws';
import { costsByCity } from './costs';
import { appConfigFlags } from './flags';
import { bedrockAssistant } from './assistant';
import { bedrockDrafter } from './nightplan';
import { annotateCurrent, log, metrics, recordRequest } from './obs';
import { used } from './table';
import { tenantTable } from './tenantAccess';
import type { FailedEvent, Trace } from '../../shared/engine/types';

interface HttpEvent {
  requestContext: { http: { method: string; path: string }; requestId?: string; authorizer?: { jwt?: { claims?: Record<string, unknown> } } };
  headers?: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
}
interface SqsEvent { Records: { messageId: string; body: string; eventSource: 'aws:sqs' }[] }

const tenantFor = (event: HttpEvent) => {
  try {
    const a = actorFrom(event.requestContext.authorizer?.jwt?.claims, event.headers ?? {}, process.env.AUTH_REQUIRED === '1');
    return a?.tenant;
  } catch {
    return undefined;
  }
};

export async function http(event: HttpEvent, run: Runner, store = 'DynamoDB', awsRequestId?: string) {
  const { method, path } = event.requestContext.http;
  let body = event.body;
  if (body && event.isBase64Encoded) body = Buffer.from(body, 'base64').toString('utf8');
  const sandbox = event.headers?.['x-warmroute-sandbox'];
  const trace: Trace = { attempts: 0, conflicts: 0, outcome: '' };
  const started = Date.now();
  used.read = used.write = 0;
  const open = path.startsWith('/open/') || path === '/tenants' || path.startsWith('/integrations/');
  let actor;
  try {
    // Open data and signed webhooks carry no sign-in; everything else must when AUTH_REQUIRED is set.
    actor = actorFrom(event.requestContext.authorizer?.jwt?.claims, event.headers ?? {}, process.env.AUTH_REQUIRED === '1' && !open);
  } catch {
    return { statusCode: 401, headers: { 'content-type': 'application/json' }, body: '{"error":"UNAUTHORIZED"}' };
  }
  const result = await handle(run, {
    method, path, body, store, sandbox, actor, query: event.queryStringParameters,
    signature: event.headers?.['x-signature'],
    idempotencyKey: event.headers?.['idempotency-key'],
    requestId: event.requestContext.requestId,
  }, trace);
  const ms = Date.now() - started;
  annotateCurrent({ operation: trace.action ?? 'unknown', tenant: actor?.tenant ?? DEFAULT_TENANT, status: result.statusCode, conflicts: trace.conflicts, sandboxed: !!sandbox });
  recordRequest({ method, path, status: result.statusCode, ms, sandbox, tenant: actor?.tenant, awsRequestId, trace, units: { ...used } });
  return result;
}

const runners = new Map<string, ReturnType<typeof platform>>();
let integrationSecret: string | undefined;

/** The engine for one city, on that city's own database session (tenantAccess.ts). */
function appFor(tenant: string) {
  const known = runners.get(tenant);
  if (known) return known;
  const env = process.env;
  const table = tenantTable(tenant);
  const plain = entityStore(table);
  // Game days only: CHAOS="conflict=0.1,error=0.05,lostAck=0.05,maxDelayMs=200" injects faults on the claim path.
  const store = env.CHAOS ? chaos(plain, parseChaos(env.CHAOS)) : plain;
  const parseCheckin = checkinReader({ table, pk: sandboxKey(undefined, tenant) });
  const app = platform(service(store, {
    planning: 'async',
    parseCheckin,
    // The optimiser sends the alerts; this only says which channel the app should name.
    ...(env.ALERT_TOPIC_ARN && { notifier: { channel: 'sns' as const, publish: async () => {} } }),
    ...(env.USE_LOCATION_ROUTES === '1' && { planRoute: locationRoutes() }),
    ...(env.PHOTO_BUCKET && { photos: s3Photos(env.PHOTO_BUCKET) }),
    ...(env.DEAD_LETTER_QUEUE_URL && { deadLetter: sqsDeadLetter(env.DEAD_LETTER_QUEUE_URL) as (e: FailedEvent) => Promise<void> }),
  }), store, {
    parseCheckin, get integrationSecret() { return integrationSecret; }, cell: cell(), side: tableSide(table),
    ...(env.USE_LOCATION_ROUTES === '1' && { matrix: locationMatrix() }),
    flags: appConfigFlags(), draft: bedrockDrafter(), assistant: bedrockAssistant(), assistantDaily: Number(env.ASSISTANT_DAILY_LIMIT ?? 300),
    ...(env.FIELD_KEY_ARN && { cipher: kmsCipher(env.FIELD_KEY_ARN, tenant) }),
    ...(env.DRAFT_QUEUE_URL && { enqueueDraft: sqsDrafts(env.DRAFT_QUEUE_URL) }),
    ...(env.HOOK_QUEUE_URL && { enqueueHook: sqsHooks(env.HOOK_QUEUE_URL) }),
    ...(env.INGEST_QUEUE_URL && { enqueue: sqsIngest(env.INGEST_QUEUE_URL) }),
  });
  runners.set(tenant, app);
  return app;
}

/** The public status page covers every city in the cell, each through its own session. */
const statusRunner: Runner = async (op: { action: string; tenant?: string }, trace: Trace) => {
  const mine = cell()?.tenants ?? TENANT_IDS;
  if (op.action !== 'status') return appFor(tenantInfo(op.tenant) ? op.tenant ?? DEFAULT_TENANT : DEFAULT_TENANT)(op as never, trace);
  const parts = await Promise.all(mine.map(t => appFor(t)({ action: 'status', only: t, tenant: t } as never, trace) as Promise<import('../../shared/contract').StatusView>));
  const rank = { ok: 0, degraded: 1, down: 2 };
  return { ...parts[0], overall: parts.map(x => x.overall).sort((a, b) => rank[b] - rank[a])[0], cities: parts.flatMap(x => x.cities) };
};

export async function handler(event: HttpEvent | SqsEvent | { source: 'aws.events' } | { job: 'forecast-check' | 'cost-rollup' }, context?: { awsRequestId?: string }) {
  if ('Records' in event) return ingest(event);
  if (!('requestContext' in event)) return scheduled(event, context?.awsRequestId);
  const { path } = event.requestContext.http;
  if (path.startsWith('/integrations/')) integrationSecret = await secret(process.env.INTEGRATION_SECRET_PARAM);
  if (path.startsWith('/open/') || path === '/tenants') return http(event, statusRunner, 'DynamoDB', context?.awsRequestId);
  const tenant = tenantFor(event);
  // An unknown city is refused by the engine; it only needs somewhere to run.
  return http(event, appFor(tenant && tenantInfo(tenant) ? tenant : DEFAULT_TENANT), 'DynamoDB', context?.awsRequestId);
}

/** The check-in and night-plan workers: the same code, each deployed as its own function behind an SQS queue. */
async function ingest(event: SqsEvent) {
  const failures: { itemIdentifier: string }[] = [];
  await Promise.all(event.Records.map(async r => {
    try {
      const m = JSON.parse(r.body) as IncomingMessage & { sandbox?: string; tenant?: string; draft?: string };
      if (m.draft) {
        await appFor(m.tenant ?? DEFAULT_TENANT)({ action: 'briefing-write', id: m.draft, sandbox: m.sandbox, tenant: m.tenant });
        return;
      }
      await appFor(m.tenant ?? DEFAULT_TENANT)({ action: 'ingest', ...m });
    } catch (e) {
      log('ERROR', 'queued work not processed', { messageId: r.messageId, error: e instanceof Error ? e.message : String(e) });
      failures.push({ itemIdentifier: r.messageId });
    }
  }));
  metrics('ingest', { CheckinsProcessed: { value: event.Records.length - failures.length, unit: 'Count' } });
  return { batchItemFailures: failures };
}

/** EventBridge jobs. A throw here makes Lambda retry, then hand the event to the SQS dead-letter queue. */
async function scheduled(event: { source: 'aws.events' } | { job: 'forecast-check' | 'cost-rollup' }, awsRequestId?: string) {
  const job = 'job' in event ? event.job : 'source' in event && event.source === 'aws.events' ? 'tick' : 'unknown';
  const started = Date.now();
  if (job === 'unknown') throw new Error('Unknown event');
  // Every shared city in this cell. Private sandboxes release expired claims when they are next read.
  const cities = cell()?.tenants ?? TENANT_IDS;
  const costs = job === 'cost-rollup' ? await costsByCity([process.env.API_LOG_GROUP!, `/aws/lambda/${process.env.AWS_LAMBDA_FUNCTION_NAME}`]) : undefined;
  const results = await Promise.allSettled(cities.map(async tenant => {
    if (costs) {
      const row = costs.rows.get(tenant) ?? { day: costs.day, requests: 0, deliveries: 0, readUnits: 0, writeUnits: 0, usd: 0 };
      await tableSide(tenantTable(tenant)).put(sandboxKey(undefined, tenant), 'COST', costs.day, row, 400 * 24);
      return;
    }
    await appFor(tenant)({ action: job, tenant } as never);
    // Before each evening: start the journal's next chapter, so a rewind need not replay the whole season.
    if (job === 'forecast-check') await entityStore(tenantTable(tenant)).snapshot!(sandboxKey(undefined, tenant));
  }));
  const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [`${cities[i]}: ${r.reason instanceof Error ? r.reason.message : r.reason}`] : []));
  metrics(job, {
    JobRuns: { value: 1, unit: 'Count' }, JobFailures: { value: failed.length, unit: 'Count' },
    ...(job === 'forecast-check' && { EveningJobFailures: { value: failed.length, unit: 'Count' as const } }),
  });
  if (failed.length) {
    log('ERROR', 'scheduled job failed', { awsRequestId, job, failed });
    throw new Error(`${job} failed for ${failed.join('; ')}`);
  }
  log('INFO', 'scheduled job', { awsRequestId, job, cities: cities.length, ms: Date.now() - started });
}

export function parseChaos(spec: string): ChaosOptions {
  const out: Record<string, number> = {};
  for (const part of spec.split(',')) {
    const [k, v] = part.split('=').map(x => x.trim());
    if (['conflict', 'error', 'lostAck', 'maxDelayMs'].includes(k) && Number.isFinite(Number(v))) out[k] = Number(v);
  }
  return out;
}
