import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Forecast, State, StatusView, SyncResult } from '../../shared/contract';
import { ApiFailure, service, type ServiceOptions } from '../../shared/engine/service';
import { platform, type PlatformOptions } from '../../shared/engine/platform';
import { actorFrom, handle } from '../../shared/engine/http';
import { replay } from '../../shared/engine/journal';
import { chaos, ChaosError } from '../../shared/engine/chaos';
import { rng } from '../../shared/engine/demand';
import { allocate } from '../../shared/engine/allocate';
import { applyDelta, deltaOf, type Delta } from '../../shared/engine/delta';
import { checkCells, type Cell } from '../../shared/engine/cells';
import { confidence } from '../../shared/engine/checkin';
import { monthlyCost } from '../../shared/engine/cost';
import { MEASURED } from '../../shared/engine/usage';
import type { Row } from '../../shared/engine/entities';
import { checkinReader, isTangled } from '../src/bedrock';
import { memoryCity } from '../scripts/memory';
import type { PlanCityOptions } from '../../shared/engine/planner';

/* The AWS write path (one item per bundle, optimiser run from the stream) on an in-memory table. */

const t0 = '2026-12-18T12:00:00.000Z';
const forecast: Forecast = { minTempC: 8, source: 'open-meteo', fetchedAt: t0 };
const VOLS = ['vol-riya', 'vol-aman', 'vol-sana', 'vol-kabir'];
const root = join(__dirname, '../../../..');

function world(o: { plan?: PlanCityOptions; service?: ServiceOptions; platform?: PlatformOptions } = {}) {
  let now = t0;
  const clock = () => now;
  const feed: Row[][] = [];
  const city = memoryCity({ windowMs: null, nowMs: () => Date.parse(now), clock, wait: async () => {}, onRows: r => feed.push(r), ...o.plan });
  const run = service(city.store, { planning: 'async', clock, fetchWeather: async () => ({ ...forecast, fetchedAt: now }), wait: async () => {}, ...o.service });
  const app = platform(run, city.store, { clock, ...o.platform });
  const call = async (method: string, path: string, body: object = {}, headers: Record<string, string> = {}, query?: Record<string, string>) => {
    const r = await handle(app, { method, path, body: JSON.stringify(body), store: 'table', query, actor: actorFrom(undefined, headers), sandbox: headers['x-warmroute-sandbox'] });
    return { status: r.statusCode, headers: r.headers, body: r.headers['content-type'].startsWith('application/json') ? JSON.parse(r.body) : r.body };
  };
  return { ...city, run, app, call, feed, state: () => run({ action: 'state' }) as Promise<State>,
    advance: (min: number) => { now = new Date(Date.parse(now) + min * 60_000).toISOString(); } };
}
const settled = (s: State) => {
  const { planPending: _p, journalSeq: _j, ...rest } = s;
  return JSON.parse(JSON.stringify(rest));
};

test('100 people tap one bundle: exactly one wins, and the rest are offered another', async () => {
  const w = world();
  await w.state();
  const out = await Promise.all(Array.from({ length: 100 }, (_, i) =>
    w.run({ action: 'claim', target: 'B1', volunteerId: VOLS[i % 4], requestId: `r${i}` }).then(() => 'won', (e: ApiFailure) => e.body)));
  assert.equal(out.filter(x => x === 'won').length, 1);
  for (const x of out.filter(x => x !== 'won') as { error: string; alternativeBundleId?: string }[]) {
    assert.equal(x.error, 'ALREADY_CLAIMED');
    assert.ok(x.alternativeBundleId && x.alternativeBundleId !== 'B1');
  }
});

test('claims on different bundles never hold each other up, and write only their own bundle', async () => {
  const w = world();
  const s = await w.state();
  const open = s.bundles.filter(b => b.shelterId);
  w.feed.length = 0;
  const traces = await Promise.all(open.map(async (b, i) => {
    const trace = { attempts: 0, conflicts: 0, outcome: '' };
    await w.run({ action: 'claim', target: b.id, volunteerId: VOLS[i % 4], requestId: `p${i}` }, trace);
    return trace;
  }));
  assert.ok(open.length > 5);
  assert.equal(traces.reduce((n, t) => n + t.conflicts, 0), 0, 'no retries at all');
  for (const rows of w.feed) assert.equal(rows.filter(r => /^(META|PLAN|SHELTER|BUNDLE|WHY)/.test(r.sk)).length, 1);
  assert.equal((await w.flush()).batchItemFailures.length, 0);
  assert.equal((await w.state()).bundles.filter(b => b.status === 'claimed').length, open.length);
});

test('a change answers at once, then one plan covers everything that city changed', async () => {
  const w = world();
  const before = await w.state();
  await w.run({ action: 'donation', target: 'sh-a', item: 'blanket', quantity: 30, requestId: 'd1' });
  const answer = await w.run({ action: 'headcount', target: 'sh-c', people: { adults: 20, children: 5, elderly: 5 }, kind: 'outdoor', requestId: 'h1' }) as State;
  assert.equal(answer.planPending, true);
  assert.deepEqual(answer.bundles.map(b => b.shelterId), before.bundles.map(b => b.shelterId), 'nobody is redirected inside the request');
  assert.equal(answer.statuses.find(x => x.shelterId === 'sh-a' && x.item === 'blanket')!.covered >= 30, true, 'but coverage is already right');
  await w.run({ action: 'donation', tenant: 'dhanbad', target: 'sh-a', item: 'blanket', quantity: 5, requestId: 'x' });
  w.feed.length = 0;
  await w.flush();
  const plans = w.feed.flat().filter(r => r.kind === 'journal').map(r => r.demo);
  assert.deepEqual(plans.sort(), ['live', 't#dhanbad#live'], 'one plan for each city, not for each change');
  const after = await w.state();
  assert.equal(after.planPending, undefined);
  assert.ok(after.lastPlan!.moved.length > 0);
  assert.match(after.lastPlan!.trigger, /\(\+1 more\)$/);
  const target = allocate({ ...answer }, true);
  assert.deepEqual(after.bundles.map(b => b.shelterId), target.bundles.map(b => b.shelterId), 'the same plan the engine makes inline');
  // Streams may deliver a batch twice: planning again changes nothing.
  const writes = w.table.units.write;
  const { planCity } = await import('../../shared/engine/planner');
  await planCity(w.store, 'live', { clock: () => t0 });
  assert.equal(w.table.units.write, writes);
});

test('a claim made while the optimiser is thinking is never overwritten', async () => {
  const w = world();
  const s = await w.state();
  await w.run({ action: 'donation', target: 'sh-a', item: 'blanket', quantity: 40, requestId: 'd1' });
  const movable = s.bundles.filter(b => b.shelterId === 'sh-a' && b.item === 'blanket');
  const { planCity } = await import('../../shared/engine/planner');
  let raced = false;
  const slow = { ...w.store, read: async (pk: string) => {
    const snap = await w.store.read(pk);
    if (!raced) {
      raced = true;
      for (const [i, b] of movable.entries()) await w.run({ action: 'claim', target: b.id, volunteerId: VOLS[i % 4], requestId: `c${i}` });
    }
    return snap;
  } };
  const r = await planCity(slow, 'live', { clock: () => t0, wait: async () => {} });
  assert.ok(r.conflicts >= 1, 'the stale plan was refused');
  const after = await w.state();
  for (const b of movable) {
    const now = after.bundles.find(x => x.id === b.id)!;
    assert.equal(now.status, 'claimed');
    assert.ok(now.volunteerId);
  }
});

test('random nights: no double claims, every plan converges, and the journal rebuilds each city exactly', async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const r = rng(seed);
    const w = world();
    await w.state();
    const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
    for (let step = 0; step < 40; step++) {
      const s = await w.state();
      const requestId = `q${step}`;
      const b = pick(s.bundles);
      const tries = [
        () => w.run({ action: 'claim', target: b.id, volunteerId: pick(VOLS), requestId }),
        () => w.run({ action: 'claim', target: b.id, volunteerId: pick(VOLS), requestId }),
        () => w.run({ action: pick(['pickup', 'release']), target: b.id, volunteerId: b.volunteerId ?? 'vol-riya', requestId }),
        () => w.run({ action: 'deliver', target: b.id, volunteerId: b.volunteerId ?? 'vol-riya', requestId }),
        () => w.run({ action: 'donation', target: pick(s.shelters).id, item: pick(['blanket', 'jacket']), quantity: 1 + Math.floor(r() * 20), requestId }),
        () => w.run({ action: 'headcount', target: pick(s.shelters).id, people: { adults: Math.floor(r() * 30), children: 3, elderly: 2 }, kind: 'indoor', requestId }),
        () => w.run({ action: 'forecast', minTempC: pick([2, 4, 8, 11]), requestId }),
        () => w.run({ action: 'tick' }),
        () => w.flush(),
      ];
      await pick(tries)().catch((e: unknown) => { if (!(e instanceof ApiFailure)) throw e; });
      w.advance(r() * 6);
    }
    await w.flush();
    // Reading frees claims that lapsed minutes ago, which can ask for one more plan.
    await w.state();
    await w.flush();
    const s = await w.state();
    assert.equal(s.planPending, undefined);
    const stored = (await w.store.read('live'))!.state;
    const again = settled(await replay(await w.store.journal!('live')));
    // A read only looks at the newest entries, so its list of recent lines may stop sooner.
    again.events = again.events.slice(0, Math.max(10, stored.events.length));
    for (const key of ['bundles', 'shelters', 'statuses', 'forecast', 'events', 'alerts'] as const) {
      assert.deepEqual(again[key], settled(stored)[key], `seed ${seed}: ${key}`);
    }
  }
});

test('a snapshot starts a new chapter: later replays begin there and still agree', async () => {
  const w = world();
  await w.state();
  await w.run({ action: 'claim', target: 'B1', volunteerId: 'vol-riya', requestId: 'a' });
  w.advance(1);
  assert.equal(await w.store.snapshot!('live'), true);
  w.advance(1);
  await w.run({ action: 'pickup', target: 'B1', volunteerId: 'vol-riya' });
  await w.run({ action: 'donation', target: 'sh-b', item: 'blanket', quantity: 25, requestId: 'd' });
  await w.flush();
  const journal = await w.store.journal!('live');
  assert.deepEqual(journal.map(e => e.action), ['genesis', 'claim', 'snapshot', 'pickup', 'donation', 'plan']);
  const stored = settled((await w.store.read('live'))!.state);
  assert.deepEqual(settled(await replay(journal)).bundles, stored.bundles);
  assert.deepEqual(settled(await replay(journal.slice(2))).bundles, stored.bundles, 'even when older entries have expired');
  assert.equal((await replay(journal, 1)).bundles.find(b => b.id === 'B1')!.status, 'claimed');
});

test('repeats are applied once, and a reset starts clean', async () => {
  const w = world();
  await w.state();
  const d = { action: 'donation', target: 'sh-a', item: 'blanket', quantity: 5, requestId: 'same' } as const;
  await Promise.all([w.run(d), w.run(d), w.run(d)]);
  assert.equal((await w.state()).shelters[0].receivedExternal.blanket, 5);
  await assert.rejects(w.run({ ...d, quantity: 6 }), (e: ApiFailure) => e.body.error === 'REQUEST_ID_REUSED');
  const won = await w.run({ action: 'claim', target: 'B1', volunteerId: 'vol-riya', requestId: 'c' });
  assert.deepEqual(await w.run({ action: 'claim', target: 'B1', volunteerId: 'vol-riya', requestId: 'c' }), won);
  await w.run({ action: 'reset', requestId: 'r' });
  const s = await w.state();
  assert.equal(s.shelters[0].receivedExternal.blanket, 0);
  assert.equal(s.bundles.find(b => b.id === 'B1')!.status, 'available');
  assert.equal((await w.store.journal!('live')).length, 1);
});

test('an expired sandbox starts again, even before DynamoDB has removed its items', async () => {
  const w = world();
  const box = { sandbox: 'abc' };
  // Sandbox expiry is stamped from the real clock, so move this world's clock past it.
  await w.run({ action: 'donation', ...box, target: 'sh-a', item: 'blanket', quantity: 5, requestId: 'd' });
  w.advance(60 * 24 * 365 * 20);
  const s = await w.run({ action: 'state', ...box }) as State;
  assert.equal(s.shelters[0].receivedExternal.blanket, 0);
});

test('chaos on the per-item store: lost races, errors and lost replies still give one winner and one donation', async () => {
  const w = world();
  await w.state();
  const broken = chaos(w.store, { conflict: 0.15, error: 0.1, lostAck: 0.1, random: rng(11) });
  const run = service(broken, { planning: 'async', clock: () => t0, fetchWeather: async () => forecast, wait: async () => {} });
  const insist = async (f: () => Promise<unknown>) => {
    for (let i = 0; i < 60; i++) {
      try { await f(); return 'won'; } catch (e) {
        if (e instanceof ApiFailure && e.status === 409) return 'lost';
        if (!(e instanceof ChaosError) && !(e instanceof ApiFailure && e.status === 503)) throw e;
      }
    }
    return 'gave up';
  };
  const out = await Promise.all(Array.from({ length: 100 }, (_, i) => insist(() => run({ action: 'claim', target: 'B1', volunteerId: VOLS[i % 4], requestId: `r${i}` }))));
  assert.deepEqual([out.filter(x => x === 'won').length, out.filter(x => x === 'gave up').length], [1, 0]);
  await insist(() => run({ action: 'donation', target: 'sh-b', item: 'jacket', quantity: 7, requestId: 'once' }));
  assert.equal((await w.state()).shelters[1].receivedExternal.jacket, 7);
});

test('the optimiser raises a low-stock alert once, and keeps it if SNS is down', async () => {
  const sent: string[] = [];
  const kept: unknown[] = [];
  let up = true;
  const w = world({ plan: { notifier: { channel: 'sns', publish: async a => { if (!up) throw new Error('SNS down'); sent.push(...a.map(x => x.shelterId)); } }, deadLetter: async e => { kept.push(e); } } });
  await w.state();
  await w.run({ action: 'forecast', minTempC: 2 });
  await w.flush();
  const first = sent.length;
  assert.ok(first > 0);
  await w.run({ action: 'forecast', minTempC: 1 });
  await w.flush();
  assert.equal(sent.length, first, 'still low is not news');
  up = false;
  await w.run({ action: 'headcount', target: 'sh-b', people: { adults: 300, children: 0, elderly: 0 }, kind: 'indoor', requestId: 'h' });
  await w.flush();
  assert.equal(kept.length, sent.length === first && (await w.state()).alerts!.length > first ? 1 : 0);
});

test('live updates: merging each small change gives every screen the same state as fetching it', async () => {
  const w = world();
  let screen = await w.state();
  w.feed.length = 0;
  let sizes = 0;
  const push = () => {
    for (const rows of w.feed.splice(0)) {
      const d = deltaOf(rows) as Delta;
      assert.equal(d.type, 'delta');
      sizes = Math.max(sizes, JSON.stringify(d).length);
      screen = applyDelta(screen, d)!;
    }
  };
  await w.run({ action: 'claim', target: 'B1', volunteerId: 'vol-riya', requestId: 'a' });
  const claimSize = JSON.stringify(deltaOf(w.feed[0])).length;
  push();
  assert.deepEqual(settled(screen), settled(await w.state()));
  assert.ok(claimSize < JSON.stringify(screen).length / 5, `a claim is ${claimSize} bytes, not the whole state`);
  w.advance(1);
  await w.run({ action: 'donation', target: 'sh-a', item: 'blanket', quantity: 30, requestId: 'd' });
  push();
  assert.equal(screen.planPending, true);
  await w.flush();
  push();
  assert.equal(screen.planPending, undefined);
  assert.deepEqual(settled(screen), settled(await w.state()));
  await w.run({ action: 'reset' });
  assert.equal(deltaOf(w.feed.flat()).type, 'changed', 'after a reset, screens fetch');
});

test('check-ins are read the cheapest way that is safe', async () => {
  assert.equal(confidence('aaj raat 30 log, 6 bacche, 4 buzurg, sab bahar so rahe'), 'high');
  assert.equal(confidence('आज रात 30 लोग, 6 बच्चे'), 'high');
  for (const x of ['30 log, nahi 25 log', 'kal 30 the, aaj 12 aur aaye', 'sab theek hai', '20 men and 10 women', '30 log aur 5 bacche aur 2 naye']) assert.equal(confidence(x), 'low', x);
  assert.ok(isTangled('30 log the, nahi 25'));
  const asked: string[] = [];
  const shelter = (await world().state()).shelters[0];
  const city = memoryCity({ windowMs: null });
  const people = { adults: 1, children: 2, elderly: 3 };
  let haikuWorks = true;
  const read = checkinReader({ table: city.table, pk: 'live' }, async model => {
    asked.push(model.includes('haiku') ? 'small' : 'large');
    if (model.includes('haiku') && !haikuWorks) throw new Error('does not add up');
    return { people, kind: 'indoor', summary: 's', source: 'bedrock' };
  });
  assert.equal((await read('30 log, 6 bacche', shelter)).source, 'rules');
  assert.deepEqual(asked, [], 'no model for a plain message');
  await read('20 men and 10 women', shelter);
  await read('  20 men and  10 WOMEN ', shelter);
  assert.deepEqual(asked, ['small'], 'the second time it is remembered');
  await read('30 log the, nahi 25', shelter);
  assert.deepEqual(asked, ['small', 'large']);
  haikuWorks = false;
  assert.deepEqual((await read('12 men and 10 women', shelter)).people, people);
  assert.deepEqual(asked.slice(2), ['small', 'large'], 'a bad small answer goes to the larger model');
});

test('webhooks queue, the worker files them once, and a city only runs in its own cell', async () => {
  const queue: Record<string, unknown>[] = [];
  const cell = { id: 'jh-1', region: 'ap-south-1', tenants: ['ranchi'] };
  const w = world({ platform: { cell, enqueue: async m => { queue.push(m as never); } } });
  const r = await w.call('POST', '/integrations/whatsapp', { from: '+919876543210', text: '11 aaj raat 30 log, 6 bacche' });
  assert.deepEqual([r.body.accepted, r.body.queued, (await w.state()).inbox], [true, true, undefined]);
  assert.ok(!JSON.stringify(queue).includes('9876543210'), 'the full phone number never reaches the queue');
  assert.equal((await w.call('POST', '/integrations/whatsapp', { from: '+919876543210', text: 'hello' })).body.accepted, false);
  assert.equal(queue.length, 1);
  // SQS may deliver twice.
  await w.app({ action: 'ingest', ...queue[0] } as never);
  await w.app({ action: 'ingest', ...queue[0] } as never);
  assert.equal((await w.state()).inbox!.length, 1);
  const wrong = await w.call('GET', '/state', {}, { 'x-warmroute-tenant': 'dhanbad' });
  assert.deepEqual([wrong.status, wrong.body.error], [421, 'WRONG_CELL']);
});

test('public data can be cached at the edge, per city; private demos cannot', async () => {
  const w = world();
  const a = await w.call('GET', '/open/v1/shelters', {}, {}, { tenant: 'dhanbad' });
  assert.equal(a.body.tenant.id, 'dhanbad');
  assert.match(a.headers['cache-control'], /s-maxage=60/);
  assert.equal((await w.call('GET', '/open/v1/shelters', {}, { 'x-warmroute-sandbox': 'abc' })).headers['cache-control'], 'no-store');
  assert.equal((await w.call('GET', '/state')).headers['cache-control'], 'no-store');
  // The city in the URL never opens private data.
  assert.equal((await w.call('GET', '/state', {}, {}, { tenant: 'dhanbad' })).body.tenant, undefined);
});

test('the public status page notices a stuck optimiser', async () => {
  const w = world();
  await w.state();
  assert.equal(((await w.call('GET', '/open/v1/status')).body as StatusView).overall, 'ok');
  await w.run({ action: 'donation', target: 'sh-a', item: 'blanket', quantity: 5, requestId: 'd' });
  w.advance(5);
  const s = (await w.call('GET', '/open/v1/status')).body as StatusView;
  assert.equal(s.overall, 'degraded');
  assert.equal(s.cities[0].checks.find(c => c.name === 'Planning')!.ok, false);
});

test('offline sync works on the per-item store', async () => {
  const w = world();
  await w.state();
  const op = (kind: string, n: number) => ({ kind, bundleId: 'B1', volunteerId: 'vol-riya', requestId: `s${n}`, hlc: `${Date.parse(t0)}:000${n}:phone` });
  const r = (await w.call('POST', '/sync', { deviceId: 'phone', ops: [op('deliver', 3), op('claim', 1), op('pickup', 2)] })).body as SyncResult;
  assert.deepEqual(r.results.map(x => x.outcome), ['applied', 'applied', 'applied']);
  assert.equal(r.state.bundles[0].status, 'delivered');
});

test('every city is in exactly one cell', () => {
  const cells = JSON.parse(readFileSync(join(root, 'infra/cells.json'), 'utf8')) as Cell[];
  assert.deepEqual(checkCells(cells), []);
  assert.ok(checkCells([cells[0]]).length && checkCells([...cells, cells[0]]).length);
});

test('the cost model grows with deliveries and shows its fixed part', () => {
  const [a, b, c] = [1e3, 1e5, 1e6].map(n => monthlyCost(n, MEASURED));
  assert.ok(a.total < b.total && b.total < c.total);
  assert.ok(c.perDelivery < b.perDelivery && b.perDelivery < a.perDelivery);
  assert.ok(Math.abs(c.lines.reduce((n, l) => n + l.usd, 0) - c.total) < 1e-9);
});
