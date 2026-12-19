import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Bundle, State, Forecast } from '../../shared/contract';
import { allocate } from '../src/allocate';
import { seed } from '../src/seed';
import { transaction, type Snapshot } from '../src/store';
import { service, route } from '../src/service';
import { http } from '../src/handler';
import { weather } from '../src/weather';
import { memory } from '../scripts/memory';

const at = '2026-12-18T00:00:00.000Z';
const forecast: Forecast = { minTempC: 8, source: 'fallback', fetchedAt: at };
const initial = () => seed(forecast, at);
const user = { volunteerId: 'vol-riya' };
const claim = { ...user, requestId: 'c1' };

function fixture() {
  let now = at;
  const run = service(memory(), () => now, async () => ({ ...forecast, fetchedAt: now }));
  return {
    advance(minutes: number) { now = new Date(Date.parse(now) + minutes * 60_000).toISOString(); },
    state: () => run({ action: 'state' }) as Promise<State>,
    post: (path: string, body: Record<string, unknown>) => run(route('POST', path, body)),
    tick: () => run({ action: 'tick' }),
    run
  };
}

test('Ranchi seed, temperature threshold and coverage by item', () => {
  const s = initial();
  assert.deepEqual([s.shelters.length, s.points.length, s.volunteers.length], [3, 3, 4]);
  const copy = structuredClone(s);
  const normal = allocate({ ...s, forecast: { ...forecast, minTempC: 5 } });
  const cold = allocate({ ...s, forecast: { ...forecast, minTempC: 4.99 } });
  assert.deepEqual(s, copy);
  assert.equal(normal.statuses[0].need, 40);
  assert.equal(cold.statuses[0].need, 80);
  assert.equal(normal.statuses.filter(x => x.item === 'blanket').reduce((n, x) => n + x.covered, 0), 45);
  assert.equal(normal.allocations.length, 13);
  assert.ok(normal.allocations.every(a => a.reason.includes('km') && a.reason.includes('/')));
});

test('coverage before priority, then outdoor and distance tie-breaks', () => {
  const s = initial();
  s.bundles = s.bundles.slice(0, 1);
  const [a,b,c] = s.shelters;
  const pick = () => allocate(s).bundles[0].shelterId;
  assert.equal(pick(), c.id);
  c.receivedExternal.blanket = 1;
  assert.equal(pick(), b.id);
  b.receivedExternal.blanket = 1;
  assert.equal(pick(), a.id);
  b.receivedExternal.blanket = 0;
  b.people = { ...a.people };
  s.points[0].lat = b.lat;
  s.points[0].lng = b.lng;
  assert.equal(pick(), b.id);
  c.receivedExternal.blanket = 0;
  c.people = { ...a.people };
  assert.equal(pick(), c.id);
});

test('count locked stock once, preserve destinations and clear excess allocations', () => {
  const s = initial();
  const [first, second] = s.bundles;
  Object.assign(first, { status: 'delivered', shelterId: 'sh-a' });
  Object.assign(second, { status: 'in_transit', shelterId: 'sh-a' });
  for (const shelter of s.shelters) shelter.receivedExternal.blanket = 100;
  const result = allocate(s);
  assert.equal(result.statuses[0].covered, 110);
  assert.equal(result.statuses[0].delivered, 5);
  assert.equal(result.bundles[0].shelterId, 'sh-a');
  assert.equal(result.bundles[1].shelterId, 'sh-a');
  assert.equal(result.bundles[2].shelterId, undefined);
  assert.equal(result.allocations.length, 4);
});

test('100 concurrent distinct claims, retry winner and suggest the closest alternative', async () => {
  const f = fixture();
  await f.state();
  const calls = Array.from({ length: 100 }, (_, i) => ({
    requestContext: { http: { method: 'POST', path: '/bundles/B1/claim' } },
    body: JSON.stringify({ ...user, requestId: String(i) })
  }));
  const results = await Promise.all(calls.map(call => http(call, f.run)));
  const winner = results.findIndex(r => r.statusCode === 200);
  assert.equal(results.filter(r => r.statusCode === 200).length, 1);
  assert.equal(results.filter(r => r.statusCode === 409).length, 99);
  for (const r of results.filter(r => r.statusCode === 409)) {
    assert.deepEqual(JSON.parse(r.body), { error: 'ALREADY_CLAIMED', alternativeBundleId: 'B2' });
  }
  assert.deepEqual(await http(calls[winner], f.run), results[winner]);
  assert.equal((await f.state()).bundles[0].version, 2);
});

test('DynamoDB condition guards revision, version, status and ISO deadline in the same transaction', () => {
  const old: Snapshot = { pk: 'live', generation: 'g', revision: 'r', state: initial() };
  const tx = transaction('Demo', old, { ...old, revision: 'next' },
    { pk: 'k', result: old.state.bundles[1], fingerprint: 'f' }, { action: 'claim', index: 1, at });
  assert.equal(tx.TransactItems.length, 2);
  const condition = tx.TransactItems[0].Put.ConditionExpression;
  assert.match(condition, /#rev = :rev.*bundles\[1\].#ver = :version/);
  assert.match(condition, /#status = :free OR .*#status = :claimed AND .*claimExpiresAt <= :now/);
  assert.equal(tx.TransactItems[1].Put.ConditionExpression, 'attribute_not_exists(pk)');
});

test('expiry at exactly 15 minutes, both direct reclaim and scheduled release', async () => {
  const f = fixture();
  await f.post('/bundles/B1/claim', claim);
  await f.post('/bundles/B2/claim', { ...user, requestId: 'c2' });
  f.advance(14);
  await f.tick();
  assert.equal((await f.state()).bundles[0].status, 'claimed');
  f.advance(1);
  await assert.rejects(f.post('/bundles/B1/pickup', user), /EXPIRED/);
  const newOwner = { volunteerId: 'vol-aman', requestId: 'c3' };
  await f.post('/bundles/B1/claim', newOwner);
  await f.tick();
  const s = await f.state();
  assert.equal(s.bundles[0].volunteerId, newOwner.volunteerId);
  assert.equal(s.bundles[1].status, 'available');
  assert.equal(s.bundles[1].claimExpiresAt, undefined);
});

test('delivery is final, retry-safe and remains locked across external donations and weather changes', async () => {
  const f = fixture();
  const b = await f.post('/bundles/B1/claim', claim) as Bundle;
  await assert.rejects(f.post('/bundles/B1/pickup', { volunteerId: 'vol-aman' }), /NOT_OWNER/);
  await f.post('/bundles/B1/pickup', user);
  const path = '/shelters/' + b.shelterId + '/external-donation';
  const body = { item: 'blanket', quantity: 30, requestId: 'd1' };
  const [one,two] = await Promise.all([f.post(path, body), f.post(path, body)]);
  assert.deepEqual(one, two);
  await assert.rejects(f.post(path, { ...body, quantity: 31 }), /REQUEST_ID_REUSED/);
  const event = { ...user, requestId: 'd2' };
  const delivered = await f.post('/bundles/B1/deliver', event);
  assert.deepEqual(await f.post('/bundles/B1/deliver', event), delivered);
  await assert.rejects(f.post('/bundles/B1/release', user), /CANNOT_RELEASE/);
  await f.post('/demo/forecast', { minTempC: 4 });
  f.advance(65);
  await f.tick();
  const s = await f.state();
  assert.equal(s.forecast.source, 'demo');
  assert.equal(s.bundles[0].shelterId, b.shelterId);
  assert.equal(s.shelters.find(x => x.id === b.shelterId)!.receivedExternal.blanket, 30);
  assert.equal(s.statuses.find(x => x.shelterId === b.shelterId && x.item === 'blanket')!.delivered, 5);
});

test('mid-route release, reset and malformed input', async () => {
  const f = fixture();
  await f.post('/bundles/B1/claim', claim);
  await f.post('/bundles/B1/pickup', user);
  await f.post('/bundles/B1/release', user);
  assert.equal((await f.state()).bundles[0].status, 'available');
  await f.post('/demo/reset', {});
  await f.post('/bundles/B1/claim', claim);
  assert.equal((await f.state()).bundles[0].status, 'claimed');
  const bad = await http({ requestContext: { http: { method: 'POST', path: '/demo/reset' } }, body: '{' }, f.run);
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.headers['access-control-allow-origin'], '*');
  assert.throws(() => route('POST', '/shelters/sh-a/external-donation', { item: 'jacket', quantity: -2 }), /INVALID/);
});

test('Open-Meteo accepts zero degrees and falls back on missing data', async () => {
  const cold = await weather(at, async () => Response.json({ daily: { temperature_2m_min: [0] } }));
  assert.equal(cold.minTempC, 0);
  assert.equal(cold.source, 'open-meteo');
  assert.deepEqual(await weather(at, async () => Response.json({})), forecast);
});
