import type { Row, Table, Write } from '../../shared/engine/entities';
import { traced } from './obs';

/*
 * The DynamoDB side of shared/engine/entities.ts: single gets and queries (strongly consistent), and
 * conditional writes. One item is a plain conditional put; several are one transaction.
 */

/** Capacity used since the last reset, so each request can log what it cost (backend/src/obs.ts). */
export const used = { read: 0, write: 0 };
type Capacity = { ReadCapacityUnits?: number; WriteCapacityUnits?: number; CapacityUnits?: number };
function count(c: Capacity | Capacity[] | undefined, kind: 'read' | 'write') {
  for (const x of Array.isArray(c) ? c : c ? [c] : []) used[kind] += x.CapacityUnits ?? 0;
}

export function putInput(table: string, w: Write, nowSeconds: number) {
  const base = { TableName: table, Item: w.put };
  if (w.expect === 'any') return base;
  if (w.expect === 'absent') {
    // An expired item may still be there for up to two days before DynamoDB removes it.
    return { ...base, ConditionExpression: 'attribute_not_exists(pk) OR #ttl <= :now',
      ExpressionAttributeNames: { '#ttl': 'ttl' }, ExpressionAttributeValues: { ':now': nowSeconds } };
  }
  return { ...base, ConditionExpression: '#rev = :rev', ExpressionAttributeNames: { '#rev': 'rev' }, ExpressionAttributeValues: { ':rev': w.expect.rev } };
}

export interface DynamoOptions { credentials?: unknown; endpoint?: string; region?: string }

/* eslint-disable @typescript-eslint/no-require-imports */
export function dynamoTable(table: string, options: DynamoOptions = {}): Table {
  // Both AWS SDK v3 modules are supplied by the Lambda Node.js runtime.
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, BatchWriteCommand } = require('@aws-sdk/lib-dynamodb');
  const client = DynamoDBDocumentClient.from(traced(new DynamoDBClient(options)), { marshallOptions: { removeUndefinedValues: true } });
  const cost = { ReturnConsumedCapacity: 'TOTAL' };
  return {
    name: 'DynamoDB',
    async get(key) {
      const out = await client.send(new GetCommand({ TableName: table, Key: key, ConsistentRead: true, ...cost }));
      count(out.ConsumedCapacity, 'read');
      return out.Item as Row | undefined;
    },
    async query(pk, { newest } = {}) {
      const rows: Row[] = [];
      let ExclusiveStartKey: unknown;
      do {
        const out = await client.send(new QueryCommand({ TableName: table, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': pk },
          ConsistentRead: true, ExclusiveStartKey, ...(newest && { ScanIndexForward: false, Limit: newest }), ...cost }));
        count(out.ConsumedCapacity, 'read');
        rows.push(...(out.Items as Row[]));
        ExclusiveStartKey = out.LastEvaluatedKey;
      } while (ExclusiveStartKey && !newest);
      return newest ? rows.reverse() : rows;
    },
    async write(writes) {
      const now = Math.floor(Date.now() / 1000);
      try {
        const out = writes.length === 1
          ? await client.send(new PutCommand({ ...putInput(table, writes[0], now), ...cost }))
          : await client.send(new TransactWriteCommand({ TransactItems: writes.map(w => ({ Put: putInput(table, w, now) })), ...cost }));
        count(out.ConsumedCapacity, 'write');
        return true;
      } catch (err) {
        const e = err as { name: string; CancellationReasons?: { Code?: string }[] };
        if (e.name === 'ConditionalCheckFailedException' || e.name === 'TransactionConflictException') return false;
        if (e.name === 'TransactionCanceledException' && e.CancellationReasons?.some(r =>
          r.Code === 'ConditionalCheckFailed' || r.Code === 'TransactionConflict')) return false;
        throw err;
      }
    },
    async writeLoose(rows) {
      for (let i = 0; i < rows.length; i += 25) {
        let RequestItems: Record<string, unknown[]> = { [table]: rows.slice(i, i + 25).map(Item => ({ PutRequest: { Item } })) };
        for (let tries = 0; Object.keys(RequestItems).length; tries++) {
          if (tries === 6) throw new Error('DynamoDB kept throttling a batch write');
          if (tries) await new Promise(r => setTimeout(r, 25 * 2 ** tries));
          const out = await client.send(new BatchWriteCommand({ RequestItems, ...cost }));
          count(out.ConsumedCapacity, 'write');
          RequestItems = out.UnprocessedItems ?? {};
        }
      }
    },
  };
}
