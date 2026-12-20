import { Logger } from '@aws-lambda-powertools/logger';
import { Metrics } from '@aws-lambda-powertools/metrics';
import { Tracer } from '@aws-lambda-powertools/tracer';
import type { Trace } from '../../shared/engine/types';
import { requestCost } from '../../shared/engine/cost';

/*
 * Observability for the Lambda functions, on Powertools for AWS Lambda:
 *  - one structured JSON log line per request (CloudWatch Logs Insights discovers every field),
 *  - CloudWatch metrics through the Embedded Metric Format (no PutMetricData calls, no extra latency),
 *  - AWS X-Ray traces for a sample of requests (5%, infra/template.yaml).
 * Metrics have no per-operation or per-city copies, because CloudWatch charges for each one. That detail
 * is in the logs: the saved query "Cost by city" adds up each city's read and write units.
 * Outside Lambda (tests, local server) logging is quiet and tracing is off.
 */

const inLambda = !!process.env.AWS_LAMBDA_FUNCTION_NAME;
const enabled = () => inLambda || !!process.env.WARMROUTE_LOG;
const service = 'warmroute';

const logger = new Logger({ serviceName: service });
const emf = new Metrics({ namespace: 'WarmRoute', serviceName: service });
const tracer = new Tracer({ serviceName: service, enabled: inLambda });

/** Wraps an AWS SDK v3 client so its calls show up in X-Ray. */
export function traced<T>(client: T): T {
  return inLambda ? (tracer.captureAWSv3Client(client as never) as T) : client;
}

export function annotateCurrent(annotations: Record<string, string | number | boolean>) {
  if (!inLambda) return;
  for (const [k, v] of Object.entries(annotations)) tracer.putAnnotation(k, v);
}

export function log(level: 'INFO' | 'WARN' | 'ERROR', msg: string, fields: Record<string, unknown> = {}) {
  if (!enabled()) return;
  logger[level === 'INFO' ? 'info' : level === 'WARN' ? 'warn' : 'error'](msg, fields);
}

type Unit = 'Milliseconds' | 'Count' | 'None';
/** Adds CloudWatch metrics. Zeros are skipped: alarms treat missing data as fine. */
export function metrics(operation: string, values: Record<string, { value: number; unit: Unit }>, tenant?: string) {
  if (!enabled()) return;
  const real = Object.entries(values).filter(([, v]) => v.value !== 0);
  if (!real.length) return;
  for (const [name, { value, unit }] of real) emf.addMetric(name, unit === 'None' ? 'Count' : unit, value);
  emf.addMetadata('operation', operation);
  if (tenant) emf.addMetadata('tenant', tenant);
  emf.publishStoredMetrics();
}

export interface RequestRecord {
  method: string; path: string; status: number; ms: number; sandbox?: string; tenant?: string; awsRequestId?: string; trace: Trace;
  units?: { read: number; write: number };
}

/** What one request cost in API Gateway, Lambda and DynamoDB, in millionths of a dollar. */
export function requestMicroUsd(ms: number, units = { read: 0, write: 0 }, memoryMb = Number(process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE || 256)) {
  return requestCost(1, units.read, units.write, ms, memoryMb) * 1e6;
}

/** The per-request record: one log line plus its metrics. */
export function recordRequest(r: RequestRecord) {
  const t = r.trace;
  const operation = t.action ?? 'unknown';
  log(r.status >= 500 ? 'ERROR' : r.status >= 400 ? 'WARN' : 'INFO', 'request', {
    awsRequestId: r.awsRequestId, method: r.method, path: r.path, status: r.status, ms: r.ms, operation,
    tenant: r.tenant ?? 'ranchi', sandbox: r.sandbox ?? 'live', attempts: t.attempts, conflicts: t.conflicts, outcome: t.outcome,
    readUnits: r.units?.read ?? 0, writeUnits: r.units?.write ?? 0, costMicroUsd: Math.round(requestMicroUsd(r.ms, r.units) * 100) / 100,
    alerts: t.alerts ?? 0, deadLettered: t.deadLettered ?? 0,
  });
  metrics(operation, {
    Requests: { value: 1, unit: 'Count' },
    Latency: { value: r.ms, unit: 'Milliseconds' },
    ServerErrors: { value: r.status >= 500 ? 1 : 0, unit: 'Count' },
    ClaimConflicts: { value: r.status === 409 ? 1 : 0, unit: 'Count' },
    WriteRetries: { value: t.conflicts, unit: 'Count' },
    IdempotentReplays: { value: /idempotent/.test(t.outcome) ? 1 : 0, unit: 'Count' },
    LowStockAlerts: { value: t.alerts ?? 0, unit: 'Count' },
    DeadLettered: { value: t.deadLettered ?? 0, unit: 'Count' },
  });
}
