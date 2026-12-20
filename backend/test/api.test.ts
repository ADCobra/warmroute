import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOW_STOCK_RATIO, type Bundle, type State, type Forecast, type StockAlert, type RouteInfo, type PhotoUpload, type PhotoView } from '../../shared/contract';
import type { FailedEvent, Notifier, PhotoStore, Trace } from '../../shared/engine/types';
import { allocate } from '../../shared/engine/allocate';
import { seed } from '../../shared/engine/seed';
import { service, route, newLowStock } from '../../shared/engine/service';
import { readCheckin } from '../../shared/engine/checkin';
import { http } from '../src/handler';
import { weather } from '../../shared/engine/weather';
import { memory } from '../scripts/memory';
import { coverageAsIs, planMetrics } from '../../shared/engine/metrics';
import { handler } from '../src/handler';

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

test('a claim is one DynamoDB transaction: the bundle only if unchanged, its journal entry and its receipt', async () => {
  const { memoryTable } = await import('../../shared/engine/memoryTable');
  const { entityStore } = await import('../../shared/engine/entities');
  const { putInput } = await import('../src/table');
  const table = memoryTable();
  const sent: import('../../shared/engine/entities').Write[][] = [];
  const store = entityStore({ ...table, write: async w => { sent.push(w); return table.write(w); } });
  const run = service(store, { planning: 'async', clock: () => at, fetchWeather: async () => forecast });
  await run({ action: 'state' });
  await run({ action: 'claim', target: 'B2', volunteerId: 'vol-riya', requestId: 'k' });
  const claim = sent.at(-1)!;
  assert.deepEqual(claim.map(w => w.put.sk.split('#')[0]).map(x => (x.startsWith('20') ? 'journal' : x)), ['BUNDLE', 'journal', 'R']);
  const inputs = claim.map(w => putInput('Relief', w, 1)) as { ConditionExpression: string }[];
  assert.equal(inputs[0].ConditionExpression, '#rev = :rev');
  assert.match(inputs[1].ConditionExpression, /attribute_not_exists\(pk\)/);
  assert.match(inputs[2].ConditionExpression, /attribute_not_exists\(pk\)/);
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
  assert.ok(s.events.slice(0, 5).some(e => e.kind === 'checkin'));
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

test('a shelter dropping below half its need raises one low-stock alert, published once', async () => {
  const published: StockAlert[][] = [];
  const notifier: Notifier = { channel: 'sns', async publish(alerts) { published.push(alerts); } };
  const run = service(memory(), { clock: () => at, fetchWeather: async () => forecast, notifier });
  const before = await run({ action: 'state' }) as State;
  assert.equal(before.alerts, undefined);
  const lowBefore = newLowStock([], before.statuses);
  const cold = await run({ action: 'forecast', minTempC: 3 }) as State;
  const fresh = newLowStock(before.statuses, cold.statuses);
  assert.ok(fresh.length > 0, 'cold snap should push someone below half');
  assert.equal(cold.alerts!.length, fresh.length);
  assert.ok(cold.alerts!.every(a => a.channel === 'sns' && a.covered / a.need < LOW_STOCK_RATIO && a.trigger.includes('3 °C')));
  assert.ok(cold.events.some(e => e.kind === 'alert' && e.text.includes('Amazon SNS')));
  assert.equal(published.length, 1);
  assert.deepEqual(published[0], cold.alerts);
  // Already low: a second, colder change does not alert again for the same shelter and item.
  const colder = await run({ action: 'forecast', minTempC: 1 }) as State;
  assert.equal(colder.alerts!.length, cold.alerts!.length);
  assert.equal(published.length, 1);
  assert.ok(lowBefore.every(x => !cold.alerts!.some(a => a.shelterId === x.shelterId && a.item === x.item)));
  // A failing notifier never blocks the write.
  const broken = service(memory(), { clock: () => at, fetchWeather: async () => forecast,
    notifier: { channel: 'sns', async publish() { throw new Error('SNS down'); } } });
  await broken({ action: 'state' });
  const trace = { attempts: 0, conflicts: 0, outcome: '' };
  const s = await broken({ action: 'forecast', minTempC: 3 }, trace) as State;
  assert.equal(s.forecast.minTempC, 3);
  assert.match(trace.outcome, /could not be sent/);
});

test('a failed alert goes to the dead-letter queue', async () => {
  const dead: FailedEvent[] = [];
  const run = service(memory(), { clock: () => at, fetchWeather: async () => forecast,
    notifier: { channel: 'sns', async publish() { throw new Error('SNS throttled'); } },
    deadLetter: async e => { dead.push(e); } });
  await run({ action: 'state' });
  const trace: Trace = { attempts: 0, conflicts: 0, outcome: '' };
  const s = await run({ action: 'forecast', minTempC: 3 }, trace) as State;
  assert.equal(s.forecast.minTempC, 3, 'the write still commits');
  assert.equal(dead.length, 1);
  assert.equal(dead[0].type, 'low-stock-alert');
  assert.equal(dead[0].error, 'SNS throttled');
  assert.deepEqual(dead[0].payload, s.alerts!.slice(0, (dead[0].payload as unknown[]).length));
  assert.equal(trace.deadLettered, 1);
  assert.equal(trace.action, 'forecast');
  assert.match(trace.outcome, /dead-letter queue/);
  // Even an unavailable queue never fails the request.
  const worse = service(memory(), { clock: () => at, fetchWeather: async () => forecast,
    notifier: { channel: 'sns', async publish() { throw new Error('SNS down'); } },
    deadLetter: async () => { throw new Error('SQS down'); } });
  await worse({ action: 'state' });
  assert.equal((await worse({ action: 'forecast', minTempC: 3 }) as State).forecast.minTempC, 3);
});

test('routes fall back to a straight-line estimate and use the planner when given', async () => {
  const f = fixture();
  const r = await f.post('/routes', { pointId: 'pt-1', shelterId: 'sh-a' }) as RouteInfo;
  assert.equal(r.source, 'straight-line');
  assert.equal(r.path.length, 2);
  assert.ok(r.distanceKm > 5 && r.durationMin > 10);
  await assert.rejects(f.post('/routes', { pointId: 'pt-9', shelterId: 'sh-a' }), /ROUTE_NOT_FOUND/);
  const road = service(memory(), { clock: () => at, fetchWeather: async () => forecast,
    planRoute: async (from, to) => ({ path: [[from.lat, from.lng], [23.38, 85.4], [to.lat, to.lng]], distanceKm: 14.2, durationMin: 31, source: 'amazon-location' }) });
  const rr = await road(route('POST', '/routes', { pointId: 'pt-1', shelterId: 'sh-a' })) as RouteInfo;
  assert.equal(rr.source, 'amazon-location');
  assert.equal(rr.path.length, 3);
});

test('delivery photos: presigned upload for the delivering volunteer, attach after delivery, view link', async () => {
  const photos: PhotoStore = { async uploadUrl(key) { return 'https://s3.example/put/' + key; }, async viewUrl(key) { return 'https://s3.example/get/' + key; } };
  const run = service(memory(), { clock: () => at, fetchWeather: async () => forecast, photos });
  const post = (path: string, body: Record<string, unknown>) => run({ ...route('POST', path, body), sandbox: 'abc123' });
  const s = await run({ action: 'state', sandbox: 'abc123' }) as State;
  const id = s.allocations[0].bundleId;
  await assert.rejects(post(`/bundles/${id}/photo-upload`, { volunteerId: 'vol-riya', contentType: 'image/jpeg' }), /NOT_OWNER/);
  await post(`/bundles/${id}/claim`, { volunteerId: 'vol-riya', requestId: 'p1' });
  await post(`/bundles/${id}/pickup`, { volunteerId: 'vol-riya' });
  const up = await post(`/bundles/${id}/photo-upload`, { volunteerId: 'vol-riya', contentType: 'image/jpeg' }) as PhotoUpload;
  assert.match(up.key, new RegExp(`^photos/abc123/${id}/[0-9a-f-]{36}\\.jpg$`));
  assert.equal(up.uploadUrl, 'https://s3.example/put/' + up.key);
  await assert.rejects(post(`/bundles/${id}/photo`, { volunteerId: 'vol-riya', key: up.key }), /NOT_DELIVERED/);
  await post(`/bundles/${id}/deliver`, { volunteerId: 'vol-riya', requestId: 'p2' });
  await assert.rejects(post(`/bundles/${id}/photo`, { volunteerId: 'vol-riya', key: up.key.replace('abc123', 'other1') }), /INVALID_PHOTO_KEY/);
  const b = await post(`/bundles/${id}/photo`, { volunteerId: 'vol-riya', key: up.key }) as Bundle;
  assert.equal(b.photo!.key, up.key);
  const view = await post(`/bundles/${id}/photo-view`, {}) as PhotoView;
  assert.equal(view.url, 'https://s3.example/get/' + up.key);
  assert.throws(() => route('POST', `/bundles/${id}/photo-upload`, { volunteerId: 'vol-riya', contentType: 'text/html' }), /INVALID_CONTENT_TYPE/);
  const none = service(memory(), { clock: () => at, fetchWeather: async () => forecast });
  await assert.rejects(none({ action: 'photo-view', target: id }), /PHOTOS_UNAVAILABLE/);
});

test('evening forecast check re-plans before nightfall and records before/after impact', async () => {
  const f = fixture();
  const before = await f.state();
  const m0 = planMetrics(before.shelters, before.statuses);
  assert.deepEqual(m0, planMetrics(before.shelters, coverageAsIs(before)));
  assert.equal(m0.coldHoursAvoided, m0.peopleWarm * 12);
  const s = await f.post('/demo/forecast-check', { minTempC: 2 }) as State;
  assert.equal(s.forecast.minTempC, 2);
  assert.ok(s.events.some(e => e.kind === 'weather' && e.text.startsWith('Scheduled forecast check') && e.text.includes('before nightfall')));
  assert.match(s.lastPlan!.trigger, /Evening forecast check: tonight 2 °C/);
  const { before: b, after: a } = s.lastPlan!.impact!;
  assert.equal(a.people, b.people);
  assert.ok(a.minCoverage >= b.minCoverage, 'a re-plan never makes the worst-off shelter worse off');
  // Without a temperature it fetches the real forecast (the fixture returns 8 °C).
  const real = await f.post('/demo/forecast-check', {}) as State;
  assert.equal(real.forecast.minTempC, 8);
  assert.throws(() => route('POST', '/demo/forecast-check', { minTempC: 'cold' }), /INVALID_TEMPERATURE/);
  assert.equal(typeof handler, 'function');
});

test('every write takes an idempotency key, so an offline queue can replay safely', async () => {
  const f = fixture();
  const s0 = await f.state();
  const id = s0.allocations[0].bundleId;
  const v = { volunteerId: 'vol-riya' };
  const claimed = await f.post(`/bundles/${id}/claim`, { ...v, requestId: 'q-claim' }) as Bundle;
  const picked = await f.post(`/bundles/${id}/pickup`, { ...v, requestId: 'q-pick' }) as Bundle;
  // The phone lost the responses and replays the whole queue: nothing applies twice, nothing errors.
  assert.deepEqual(await f.post(`/bundles/${id}/claim`, { ...v, requestId: 'q-claim' }), claimed);
  assert.deepEqual(await f.post(`/bundles/${id}/pickup`, { ...v, requestId: 'q-pick' }), picked);
  const events = (await f.state()).events.length;
  await f.post(`/bundles/${id}/pickup`, { ...v, requestId: 'q-pick' });
  assert.equal((await f.state()).events.length, events, 'a replay adds no activity');
  // Without a key the same pick-up is refused (already in transit), which is what the key protects against.
  await assert.rejects(f.post(`/bundles/${id}/pickup`, v), /NOT_ASSIGNED/);
  const released = await f.post(`/bundles/${id}/release`, { ...v, requestId: 'q-rel' }) as Bundle;
  assert.deepEqual(await f.post(`/bundles/${id}/release`, { ...v, requestId: 'q-rel' }), released);
  // Reusing a key for a different request is refused.
  await assert.rejects(f.post(`/bundles/${id}/release`, { volunteerId: 'vol-aman', requestId: 'q-rel' }), /REQUEST_ID_REUSED/);
  // Forecast changes and resets are idempotent too.
  const cold = await f.post('/demo/forecast-check', { minTempC: 2, requestId: 'q-fc' }) as State;
  const again = await f.post('/demo/forecast-check', { minTempC: 2, requestId: 'q-fc' }) as State;
  assert.equal(again.updatedAt, cold.updatedAt);
  const r1 = await f.post('/demo/reset', { requestId: 'q-reset' }) as State;
  f.advance(1);
  const r2 = await f.post('/demo/reset', { requestId: 'q-reset' }) as State;
  assert.equal(r2.updatedAt, r1.updatedAt, 'a replayed reset does not reset twice');
  assert.throws(() => route('POST', `/bundles/${id}/pickup`, { ...v, requestId: '' }), /INVALID_ID/);
});

test('the Idempotency-Key header works like requestId', async () => {
  const run = service(memory(), { clock: () => at, fetchWeather: async () => forecast });
  const call = (key?: string) => http({ requestContext: { http: { method: 'POST', path: '/shelters/sh-a/external-donation' } },
    headers: { 'idempotency-key': key }, body: JSON.stringify({ item: 'blanket', quantity: 5 }) }, run, 'test');
  const a = await call('hdr-1');
  const b = await call('hdr-1');
  assert.equal(a.statusCode, 200);
  assert.equal(b.body, a.body);
  assert.match(decodeURIComponent(b.headers['x-wr-outcome']), /idempotent/);
  assert.equal((await call()).statusCode, 400, 'donations still require a key');
});
