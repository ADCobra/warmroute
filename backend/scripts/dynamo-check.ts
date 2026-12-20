import { randomUUID } from 'node:crypto';
import { entityStore } from '../../shared/engine/entities';
import { service, ApiFailure } from '../../shared/engine/service';
import { planCity } from '../../shared/engine/planner';
import { replay } from '../../shared/engine/journal';
import type { State } from '../../shared/contract';
import { dynamoTable, used } from '../src/table';

/*
 * Runs the write path through the real AWS SDK against a DynamoDB endpoint: an emulator (moto or
 * DynamoDB Local) or a throwaway table. Creates and deletes its own table.
 *   DYNAMO_ENDPOINT=http://127.0.0.1:5055 npm run dynamo-check
 */
const endpoint = process.env.DYNAMO_ENDPOINT;
if (!endpoint) throw new Error('Set DYNAMO_ENDPOINT to a local DynamoDB emulator.');
const options = { endpoint, region: 'ap-south-1', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } };
const name = 'check-' + randomUUID().slice(0, 8);
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) process.exitCode = 1; };

async function main() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DynamoDBClient, CreateTableCommand, DeleteTableCommand } = require('@aws-sdk/client-dynamodb');
  const admin = new DynamoDBClient(options);
  await admin.send(new CreateTableCommand({ TableName: name, BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }, { AttributeName: 'sk', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }] }));
  try {
    const store = entityStore(dynamoTable(name, options));
    const run = service(store, { planning: 'async', fetchWeather: async fetchedAt => ({ minTempC: 8, source: 'fallback', fetchedAt }) });
    const first = await run({ action: 'state' }) as State;
    const out = await Promise.all(Array.from({ length: 100 }, (_, i) =>
      run({ action: 'claim', target: 'B1', volunteerId: first.volunteers[i % 4].id, requestId: `r${i}` })
        .then(() => 'won', e => { if (e instanceof ApiFailure && e.status === 409) return 'lost'; throw e; })));
    check(out.filter(x => x === 'won').length === 1 && out.filter(x => x === 'lost').length === 99, '100 claims on one bundle: 1 succeeded, 99 rejected');
    const others = first.bundles.filter(b => b.shelterId && b.id !== 'B1');
    const traces = await Promise.all(others.map(async (b, i) => {
      const t = { attempts: 0, conflicts: 0, outcome: '' };
      await run({ action: 'claim', target: b.id, volunteerId: first.volunteers[i % 4].id, requestId: `o${i}` }, t);
      return t;
    }));
    check(traces.every(t => t.conflicts === 0), `${others.length} claims on different bundles at once: no retries`);
    const owner = (await run({ action: 'state' }) as State).bundles.find(b => b.id === 'B1')!.volunteerId!;
    await run({ action: 'pickup', target: 'B1', volunteerId: owner });
    used.read = used.write = 0;
    const d = { action: 'deliver', target: 'B1', volunteerId: owner, requestId: 'd' } as const;
    await run(d);
    console.log(`     one delivery used ${used.read} read and ${used.write} write units (as counted by the endpoint)`);
    check(((await run(d)) as { status: string }).status === 'delivered', 'a repeated delivery returns the saved answer');
    await run({ action: 'donation', target: 'sh-a', item: 'jacket', quantity: 40, requestId: 'x' });
    const r = await planCity(store, 'live');
    const s = await run({ action: 'state' }) as State;
    check(!s.planPending && s.lastPlan!.trigger.includes('Outside donation'), `the optimiser planned the donation (${r.moved} moved)`);
    const again = await replay(await store.journal!('live'));
    check(JSON.stringify(again.bundles.map(b => [b.id, b.status, b.shelterId, b.version])) === JSON.stringify(s.bundles.map(b => [b.id, b.status, b.shelterId, b.version])), 'replaying the journal gives the same bundles');
  } finally {
    await admin.send(new DeleteTableCommand({ TableName: name }));
  }
}
void main();
