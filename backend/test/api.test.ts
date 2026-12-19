import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Bundle, State, Forecast } from '../../shared/contract';
import { allocate } from '../../shared/engine/allocate';
import { seed } from '../../shared/engine/seed';
import { transaction, type Snapshot } from '../src/store';
import { service, route } from '../../shared/engine/service';
import { readCheckin } from '../../shared/engine/checkin';
import { http } from '../src/handler';
import { weather } from '../../shared/engine/weather';
import { memory } from '../scripts/memory';

const at = '2026-12-18T00:00:00.000Z';
const forecast: Forecast = { minTempC: 8, source: 'fallback', fetchedAt: at };
const initial = () => seed(forecast, at);
const user = { volunteerId: 'vol-riya' };
const claim = { ...user, requestId: 'c1' };

function fixture() {
  let now = at;
  const run = service(memory(), { clock: () => now, fetchWeather: async () => ({ ...forecast, fetchedAt: now }) });
  return {
    advance(minutes: number) { now = new Date(Date.parse(now) + minutes * 60_000).toISOString(); },
    state: () => run({ action: 'state' }) as Promise<State>,
    post: (path: string, body: Record<string, unknown>, sandbox?: string) => run({ ...route('POST', path, body), sandbox }),
    sandboxState: (sandbox: string) => run({ action: 'state', sandbox }) as Promise<State>,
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
  const again = await http(calls[winner], f.run);
  assert.deepEqual([again.statusCode, again.body], [results[winner].statusCode, results[winner].body]);
  assert.match(decodeURIComponent(again.headers['x-wr-outcome']), /idempotent/);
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

const blanketsTo = (s: State, shelterId: string) =>
  s.bundles.filter(b => b.item === 'blanket' && b.shelterId === shelterId).map(b => b.id);

test('outside donation moves only the bundles that have to move, and records the change', async () => {
  const f = fixture();
  const before = await f.state();
  const a = before.shelters[0];
  const s = await f.post(`/shelters/${a.id}/external-donation`, { item: 'blanket', quantity: 20, requestId: 'd' }) as State;
  const moved = s.lastPlan!.moved;
  const changed = s.bundles.filter((b, i) => b.shelterId !== before.bundles[i].shelterId);
  assert.ok(moved.length > 0, 'something should move after A receives 20 blankets');
  assert.equal(moved.length, changed.length);
  assert.ok(moved.every(m => m.from === a.id), 'only bundles headed to the shelter that got help are redirected');
  assert.ok(s.lastPlan!.trigger.includes('20 blankets'));
  assert.equal(s.lastPlan!.kept + moved.length, s.bundles.filter(b => b.shelterId).length);
  // Every moved bundle explains the redirect and keeps a history entry for donors.
  for (const m of moved) {
    assert.match(s.allocations.find(x => x.bundleId === m.bundleId)!.reason, /Redirected/);
    assert.equal(s.bundles.find(b => b.id === m.bundleId)!.history!.at(-1)!.status, 'redirected');
  }
  // A fresh plan from scratch would have changed more destinations or the same: never fewer.
  const scratch = allocate(s).bundles;
  const scratchChanges = scratch.filter((b, i) => b.shelterId !== before.bundles[i].shelterId).length;
  assert.ok(changed.length <= scratchChanges);
});

test('small changes do not redirect anyone, and claimed bundles stay put unless surplus', async () => {
  const f = fixture();
  const before = await f.state();
  const claimed = await f.post('/bundles/B1/claim', claim) as Bundle;
  const s = await f.post(`/shelters/${before.shelters[1].id}/external-donation`, { item: 'blanket', quantity: 1, requestId: 'tiny' }) as State;
  assert.equal(s.lastPlan!.moved.length, 0);
  assert.deepEqual(blanketsTo(s, 'sh-a'), blanketsTo(before, 'sh-a'));
  const target = claimed.shelterId!;
  const flooded = await f.post(`/shelters/${target}/external-donation`, { item: 'blanket', quantity: 500, requestId: 'flood' }) as State;
  const b1 = flooded.bundles.find(b => b.id === 'B1')!;
  assert.notEqual(b1.shelterId, target, 'a claimed bundle is redirected when its shelter no longer needs it');
  assert.equal(b1.status, 'claimed');
});

test('each sandbox is a private copy of the demo', async () => {
  const f = fixture();
  await f.post('/bundles/B1/claim', claim, 'judge-one');
  assert.equal((await f.sandboxState('judge-one')).bundles[0].status, 'claimed');
  assert.equal((await f.sandboxState('judge-two')).bundles[0].status, 'available');
  assert.equal((await f.state()).bundles[0].status, 'available');
  await f.post('/demo/reset', {}, 'judge-two');
  assert.equal((await f.sandboxState('judge-one')).bundles[0].status, 'claimed');
  await assert.rejects(f.sandboxState('Bad Id!'), /INVALID_SANDBOX/);
});

test('sandbox claims expire on read without the scheduled sweep', async () => {
  const f = fixture();
  await f.post('/bundles/B1/claim', claim, 'sbx-1');
  f.advance(16);
  const s = await f.sandboxState('sbx-1');
  assert.equal(s.bundles[0].status, 'available');
  assert.deepEqual(s.bundles[0].history!.map(h => h.status), ['available', 'claimed', 'available']);
});

test('Hinglish and Hindi check-ins are read without AI, and a confirmed headcount re-plans', async () => {
  const current = { people: { adults: 1, children: 1, elderly: 1 }, kind: 'indoor' as const };
  assert.deepEqual(readCheckin('aaj raat 30 log hain, 6 bacche, 4 buzurg, sab bahar so rahe', current),
    { people: { adults: 20, children: 6, elderly: 4 }, kind: 'outdoor', summary: '30 people (6 children, 4 older adults, 20 other adults), sleeping outdoors.' });
  assert.deepEqual(readCheckin('बच्चे १२ और बुजुर्ग पाँच', current).people, { adults: 1, children: 12, elderly: 5 });
  assert.equal(readCheckin('hall mein sab andar hain', { ...current, kind: 'outdoor' }).kind, 'indoor');

  const f = fixture();
  const proposal = await f.post('/shelters/sh-c/checkin', { text: 'bacche das, buzurg 3, 20 log' });
  assert.equal((proposal as { source: string }).source, 'rules');
  const before = await f.state();
  const s = await f.post('/shelters/sh-c/headcount', { people: { adults: 40, children: 10, elderly: 5 }, kind: 'outdoor', requestId: 'h1' }) as State;
  assert.equal(s.statuses.find(x => x.shelterId === 'sh-c' && x.item === 'blanket')!.need, 55);
  assert.ok(s.events[0].kind === 'rebalance' || s.events[0].kind === 'checkin');
  assert.notDeepEqual(before.shelters[2].people, s.shelters[2].people);
  assert.throws(() => route('POST', '/shelters/sh-c/headcount', { people: { adults: -1, children: 0, elderly: 0 }, kind: 'outdoor', requestId: 'x' }), /INVALID_HEADCOUNT/);
});

test('responses carry trace headers for the Under the hood panel', async () => {
  const f = fixture();
  await f.state();
  const call = (requestId: string, volunteerId: string) => http({
    requestContext: { http: { method: 'POST', path: '/bundles/B1/claim' } },
    body: JSON.stringify({ volunteerId, requestId })
  }, f.run, 'In-memory store');
  const [one, two] = await Promise.all([call('r1', 'vol-riya'), call('r2', 'vol-aman')]);
  const lost = one.statusCode === 409 ? one : two;
  assert.equal(lost.statusCode, 409);
  assert.match(decodeURIComponent(lost.headers['x-wr-outcome']), /already claimed|already holds/);
  const won = one.statusCode === 200 ? one : two;
  assert.equal(won.headers['x-wr-store'], 'In-memory store');
  assert.match(decodeURIComponent(won.headers['x-wr-outcome']), /conditional write succeeded/);
});
