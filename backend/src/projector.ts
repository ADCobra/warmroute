import { FirehoseClient, PutRecordBatchCommand } from '@aws-sdk/client-firehose';
import type { JournalEntry } from '../../shared/contract';
import { deltaOf } from '../../shared/engine/delta';
import { deltaFor } from '../../shared/engine/privacy';
import { eventsOf } from '../../shared/engine/webhooks';
import type { Role } from '../../shared/contract';
import { sqsHooks } from './aws';
import { log, metrics, traced } from './obs';
import { byCity, changedRows, journalOf, tenantOf, type RowChange, type StreamRecord } from './stream';

/*
 * The CQRS projector. DynamoDB Streams calls it with every changed item in the Relief table:
 *   1. journal entries go to Amazon Data Firehose, which files them in the S3 data lake as Parquet,
 *      partitioned by tenant and day, for Athena;
 *   2. every phone connected over WebSocket gets one small message per city with just the items that
 *      changed (shared/engine/delta.ts), so screens update at once without polling or refetching.
 * Failures are reported per record, so only those are retried.
 */

/** One row per event, in the shape of the Glue table in infra/template.yaml. */
export function lakeRow(pk: string, e: JournalEntry) {
  // Summaries name volunteers and say what a check-in said. The lake keeps ids and numbers only.
  const { text: _t, summary: _s, from: _f, ...item } = (e.data.item && typeof e.data.item === 'object' ? e.data.item : {}) as Record<string, unknown>;
  const data = typeof e.data.item === 'object' ? { ...e.data, item } : e.data;
  const summary = e.action;
  return JSON.stringify({ demo: pk, tenant: tenantOf(pk), dt: e.at.slice(0, 10), id: e.id ?? String(e.seq), at: e.at, action: e.action, summary,
    actor: e.actor ?? null, request_id: e.requestId ?? null, data: JSON.stringify(data) });
}

/** Sandboxes are visitors playing with the demo; only real cities belong in the history. */
export const belongsInLake = (pk: string, e: JournalEntry) => !pk.includes('sbx#') && e.action !== 'snapshot';

/* eslint-disable @typescript-eslint/no-require-imports */
function clients() {
  // Supplied by the Lambda Node.js runtime.
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, QueryCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
  const { unmarshall } = require('@aws-sdk/util-dynamodb');
  return { doc: DynamoDBDocumentClient.from(traced(new DynamoDBClient({}))), QueryCommand, DeleteCommand, unmarshall };
}
let c: ReturnType<typeof clients>;
let firehose: FirehoseClient;

export async function handler(event: { Records: StreamRecord[] }) {
  c ??= clients();
  const env = process.env;
  const changes = changedRows(event.Records, c.unmarshall);
  const failed = new Set<RowChange>();
  const entries = changes.flatMap(x => {
    const entry = journalOf(x.row);
    return entry && x.row.demo ? [{ change: x, entry, pk: x.row.demo }] : [];
  });
  const lake = entries.filter(x => belongsInLake(x.pk, x.entry));
  if (env.FIREHOSE_NAME) {
    firehose ??= traced(new FirehoseClient({}));
    for (let i = 0; i < lake.length; i += 500) {
      const part = lake.slice(i, i + 500);
      try {
        const out = await firehose.send(new PutRecordBatchCommand({ DeliveryStreamName: env.FIREHOSE_NAME,
          Records: part.map(x => ({ Data: Buffer.from(lakeRow(x.pk, x.entry) + '\n') })) }));
        out.RequestResponses?.forEach((r, n) => { if (r.ErrorCode) failed.add(part[n].change); });
      } catch (e) {
        log('ERROR', 'could not write to the data lake', { error: String(e) });
        part.forEach(x => failed.add(x.change));
      }
    }
  }
  if (env.HOOK_QUEUE_URL) {
    const enqueue = sqsHooks(env.HOOK_QUEUE_URL);
    await Promise.all(entries.flatMap(x => eventsOf(x.entry).map(event => enqueue({ pk: x.pk, event }).catch(e => {
      log('ERROR', 'webhook event not queued', { error: String(e) });
      failed.add(x.change);
    }))));
  }
  // Pushes are best effort: a phone that misses one catches up on its next refresh.
  if (env.CONNECTIONS_TABLE && env.WS_ENDPOINT) {
    await Promise.all([...byCity(changes)].map(([pk, list]) => broadcast(pk, list).catch(e => log('WARN', 'push failed', { pk, error: String(e) }))));
  }
  metrics('Projector', { EventsProjected: { value: entries.length, unit: 'Count' } });
  return { batchItemFailures: [...failed].map(x => ({ itemIdentifier: x.record.dynamodb!.SequenceNumber! })) };
}

async function broadcast(pk: string, changes: RowChange[]) {
  const out = await c.doc.send(new c.QueryCommand({ TableName: process.env.CONNECTIONS_TABLE, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': pk } }));
  if (!out.Items?.length) return;
  const { ApiGatewayManagementApiClient, PostToConnectionCommand } = require('@aws-sdk/client-apigatewaymanagementapi');
  const api = new ApiGatewayManagementApiClient({ endpoint: process.env.WS_ENDPOINT });
  const delta = deltaOf(changes.map(x => x.row));
  // Each role gets only what it may see; undefined means "fetch instead", where the API does the trimming.
  const forRole = (role: Role) => JSON.stringify(deltaFor(delta, role) ?? { type: 'changed' });
  await Promise.all(out.Items.map(async (item: { pk: string; id: string; role?: Role }) => {
    const Data = forRole(item.role ?? 'viewer');
    try {
      await api.send(new PostToConnectionCommand({ ConnectionId: item.id, Data }));
    } catch (err) {
      // 410 Gone: the phone left; forget the connection.
      if ((err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 410) {
        await c.doc.send(new c.DeleteCommand({ TableName: process.env.CONNECTIONS_TABLE, Key: { pk: item.pk, id: item.id } }));
      }
    }
  }));
}
