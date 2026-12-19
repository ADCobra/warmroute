import type { Bundle, State } from '../../shared/contract';

export type Snapshot = { pk: 'live'; revision: string; generation: string; state: State };
export type Receipt = { pk: string; fingerprint: string; result: Bundle | State };
export type Guard = { index: number; at: string; action: 'claim' | 'pickup' | 'expire' };
export interface Store {
  read(): Promise<Snapshot | undefined>;
  receipt(key: string): Promise<Receipt | undefined>;
  save(previous: Snapshot | undefined, next: Snapshot, receipt?: Receipt, guard?: Guard): Promise<boolean>;
}

// The small demo fits in one item. A revision check protects every allocation
// and the transaction commits the request receipt with its exact response.
export function transaction(table: string, previous: Snapshot | undefined,
  next: Snapshot, receipt?: Receipt, guard?: Guard) {
  let condition = previous ? '#rev = :rev' : 'attribute_not_exists(pk)';
  const names: Record<string, string> = {};
  const values: Record<string, string | number> = {};
  if (previous) {
    names['#rev'] = 'revision';
    values[':rev'] = previous.revision;
    if (guard) {
      const path = `#state.bundles[${guard.index}]`;
      Object.assign(names, { '#state': 'state', '#status': 'status', '#ver': 'version' });
      values[':version'] = previous.state.bundles[guard.index].version;
      values[':claimed'] = 'claimed';
      values[':now'] = guard.at;
      const test = guard.action === 'pickup' ? '>' : '<=';
      const claimed = `(${path}.#status = :claimed AND ${path}.claimExpiresAt ${test} :now)`;
      condition += ` AND ${path}.#ver = :version AND `;
      if (guard.action === 'claim') {
        values[':free'] = 'available';
        condition += `(${path}.#status = :free OR ${claimed})`;
      } else condition += claimed;
    }
  }
  const put = {
    TableName: table, Item: next, ConditionExpression: condition,
    ...(previous ? { ExpressionAttributeNames: names, ExpressionAttributeValues: values } : {})
  };
  return { TransactItems: [
    { Put: put },
    ...(receipt ? [{ Put: { TableName: table, Item: receipt, ConditionExpression: 'attribute_not_exists(pk)' } }] : [])
  ] };
}

export function dynamo(table: string): Store {
  // Both AWS SDK v3 modules are supplied by the Lambda Node.js runtime.
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  async function get(pk: string) {
    const output = await client.send(new GetCommand({ TableName: table, Key: { pk }, ConsistentRead: true }));
    return output.Item;
  }
  return {
    read: () => get('live'),
    receipt: get,
    async save(previous, next, receipt, guard) {
      try {
        await client.send(new TransactWriteCommand(transaction(table, previous, next, receipt, guard)));
        return true;
      } catch (err) {
        const e = err as { name: string; CancellationReasons?: { Code: string }[] };
        if (e.name === 'TransactionCanceledException' && e.CancellationReasons?.some(r =>
          r.Code === 'ConditionalCheckFailed' || r.Code === 'TransactionConflict')) return false;
        throw err;
      }
    }
  };
}
