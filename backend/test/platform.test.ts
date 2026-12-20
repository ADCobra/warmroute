import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { EventsView, Forecast, InsightsView, State, SyncResult, WhatIfResult } from '../../shared/contract';
import { service, route, ApiFailure } from '../../shared/engine/service';
import { platform } from '../../shared/engine/platform';
import { replay } from '../../shared/engine/journal';
import { memoryStore } from '../../shared/engine/memoryStore';
import { chaos, ChaosError } from '../../shared/engine/chaos';
import { compareHlc, formatHlc, hlcClock } from '../../shared/engine/hlc';
import { sign } from '../../shared/engine/integrations';
import { actorFrom, handle } from '../../shared/engine/http';
import { rng } from '../../shared/engine/demand';

const t0 = '2026-12-18T12:00:00.000Z';
const forecast: Forecast = { minTempC: 8, source: 'fallback', fetchedAt: t0 };

function world(secret?: string) {
  let now = t0;
  const store = memoryStore();
  const engine = service(store, { clock: () => now, fetchWeather: async () => ({ ...forecast, fetchedAt: now }), wait: async () => {} });
  const run = platform(engine, store, { integrationSecret: secret, clock: () => now });
  const call = async (method: string, path: string, body: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
    const res = await handle(run, {
      method, path, body: JSON.stringify(body), store: 'memory',
      sandbox: headers['x-warmroute-sandbox'], actor: actorFrom(undefined, headers), signature: headers['x-signature'],
    });
    return { status: res.statusCode, body: res.headers['content-type'].startsWith('application/json') ? JSON.parse(res.body) : res.body, headers: res.headers };
  };
  return {
    store, engine, run, call,
    advance(min: number) { now = new Date(Date.parse(now) + min * 60_000).toISOString(); },
    post: (path: string, body: Record<string, unknown>) => engine(route('POST', path, body)),
    state: () => engine({ action: 'state' }) as Promise<State>,
  };
}

async function busyNight(w: ReturnType<typeof world>) {
  await w.state();
  const marks: { seq: number; state: State }[] = [];
  const mark = async () => { const s = await w.state(); marks.push({ seq: s.journalSeq!, state: s }); };
  await w.post('/bundles/B1/claim', { volunteerId: 'vol-riya', requestId: 'c1' }); w.advance(2);
  await w.post('/bundles/B1/pickup', { volunteerId: 'vol-riya' }); w.advance(5); await mark();
  await w.post('/shelters/sh-b/external-donation', { item: 'blanket', quantity: 20, requestId: 'd1' }); w.advance(1);
  await w.post('/bundles/B5/claim', { volunteerId: 'vol-sana', requestId: 'c2' }); w.advance(20);
  await w.engine({ action: 'tick' }); await mark(); // Sana's claim expires
  await w.post('/demo/forecast', { minTempC: 3 }); w.advance(3);
  await w.post('/shelters/sh-c/headcount', { people: { adults: 9, children: 3, elderly: 3 }, kind: 'outdoor', requestId: 'h1' }); await mark();
  await w.post('/bundles/B1/deliver', { volunteerId: 'vol-riya', requestId: 'dv1' }); w.advance(1);
  await w.post('/bundles/B7/claim', { volunteerId: 'vol-aman', requestId: 'c3' });
  await w.post('/bundles/B7/release', { volunteerId: 'vol-aman' });
  await w.post('/demo/forecast-check', { minTempC: 2 });
  return marks;
}

test('event sourcing: replaying the journal rebuilds the state exactly, at the end and at any earlier point', async () => {
  const w = world();
  const marks = await busyNight(w);
  const snap = (await w.store.read('live'))!;
  const journal = snap.journal!;
  assert.equal(journal[0].action, 'genesis');
  assert.deepEqual(journal.map(e => e.seq), journal.map((_, i) => i), 'sequence numbers have no gaps');
  assert.ok(journal.some(e => e.action === 'tick'), 'the claim expiry is journaled');
  assert.deepEqual(await replay(journal), snap.state);
  for (const m of marks) assert.deepEqual(await replay(journal, m.seq), m.state, `rewind to ${m.seq}`);
  // A duplicate (idempotent) request adds nothing to the journal.
  await w.post('/bundles/B1/claim', { volunteerId: 'vol-riya', requestId: 'c1' }).catch(() => {});
  assert.equal((await w.store.read('live'))!.journal!.length, journal.length);
});

test('CQRS read models and the HTTP read side', async () => {
  const w = world();
  await busyNight(w);
  const ev = (await w.call('GET', '/events')).body as EventsView;
  assert.equal(ev.projections.byAction.claim, 3);
  const riya = ev.projections.volunteers.find(v => v.volunteerId === 'vol-riya')!;
  assert.deepEqual([riya.claims, riya.deliveries, riya.itemsDelivered], [1, 1, 5]);
  assert.equal(ev.projections.volunteers.find(v => v.volunteerId === 'vol-aman')!.cancels, 1);
  assert.equal(ev.projections.shelters.find(s => s.shelterId === 'sh-b')!.donatedItems, 20);
  assert.equal(ev.projections.shelters.find(s => s.shelterId === 'sh-c')!.checkins, 1);
  assert.equal(ev.entries[0].seq, Math.max(...ev.entries.map(e => e.seq)), 'newest first');
  const r = await w.call('POST', '/events/replay', { seq: 2 });
  assert.equal(r.status, 200);
  assert.equal((r.body as State).journalSeq, 2);
});

test('tenants are isolated by partition key, and roles limit what each caller may do', async () => {
  const w = world();
  const dh = { 'x-warmroute-tenant': 'dhanbad', 'x-warmroute-role': 'coordinator' };
  const dState = (await w.call('GET', '/state', {}, dh)).body as State;
  assert.equal(dState.tenant?.city, 'Dhanbad');
  await w.call('POST', '/shelters/sh-a/external-donation', { item: 'blanket', quantity: 9, requestId: 'x1' }, dh);
  const rState = (await w.call('GET', '/state')).body as State;
  assert.equal(rState.shelters[0].receivedExternal.blanket, 0, 'Ranchi is untouched');
  assert.ok(await w.store.read('t#dhanbad#live'));
  assert.equal((await w.call('GET', '/state', {}, { 'x-warmroute-tenant': 'nowhere' })).status, 403);

  const viewer = { 'x-warmroute-role': 'viewer' };
  assert.equal((await w.call('GET', '/state', {}, viewer)).status, 200);
  assert.equal((await w.call('POST', '/demo/reset', {}, viewer)).status, 403);
  assert.equal((await w.call('POST', '/bundles/B1/claim', { volunteerId: 'vol-riya', requestId: 'v1' }, viewer)).status, 403);
  const riya = { 'x-warmroute-role': 'volunteer', 'x-warmroute-user': 'vol-riya' };
  assert.equal((await w.call('POST', '/bundles/B1/claim', { volunteerId: 'vol-aman', requestId: 'v2' }, riya)).status, 403, 'only as yourself');
  assert.equal((await w.call('POST', '/bundles/B1/claim', { volunteerId: 'vol-riya', requestId: 'v3' }, riya)).status, 200);
  assert.equal((await w.call('POST', '/demo/forecast', { minTempC: 2 }, riya)).status, 403);
  assert.equal((await w.call('GET', '/events', {}, riya)).status, 403);
  // Cognito claims win over headers.
  assert.deepEqual(actorFrom({ 'custom:tenant': 'dhanbad', 'cognito:groups': '[volunteer]', sub: 'u1' }, { 'x-warmroute-role': 'coordinator' }),
    { role: 'volunteer', tenant: 'dhanbad', userId: 'u1' });
  assert.throws(() => actorFrom(undefined, {}, true), ApiFailure);
});

test('offline sync: clock order, lost races, duplicates and reconciled deliveries', async () => {
  const w = world();
  await w.state();
  const riya = hlcClock('phone-riya', () => Date.parse(t0));
  const a = { kind: 'claim', bundleId: 'B1', volunteerId: 'vol-riya', requestId: 's1', hlc: riya.now() };
  const b = { kind: 'pickup', bundleId: 'B1', volunteerId: 'vol-riya', requestId: 's2', hlc: riya.now() };
  const c = { kind: 'deliver', bundleId: 'B1', volunteerId: 'vol-riya', requestId: 's3', hlc: riya.now() };
  // Sent out of order: the server applies them by clock.
  let r = (await w.call('POST', '/sync', { deviceId: 'phone-riya', ops: [c, a, b] })).body as SyncResult;
  assert.deepEqual(r.results.map(x => x.outcome), ['applied', 'applied', 'applied']);
  assert.equal(r.state.bundles.find(x => x.id === 'B1')!.status, 'delivered');
  r = (await w.call('POST', '/sync', { deviceId: 'phone-riya', ops: [a, b, c] })).body as SyncResult;
  assert.ok(r.results.every(x => x.outcome === 'duplicate'), 'replaying the queue changes nothing');

  // Aman claimed B2 online while Sana was offline: her claim loses and her pick-up is superseded.
  await w.post('/bundles/B2/claim', { volunteerId: 'vol-aman', requestId: 'online' });
  const sana = hlcClock('phone-sana', () => Date.parse(t0));
  r = (await w.call('POST', '/sync', { deviceId: 'phone-sana', ops: [
    { kind: 'claim', bundleId: 'B2', volunteerId: 'vol-sana', requestId: 'o1', hlc: sana.now() },
    { kind: 'pickup', bundleId: 'B2', volunteerId: 'vol-sana', requestId: 'o2', hlc: sana.now() },
  ] })).body as SyncResult;
  assert.deepEqual(r.results.map(x => x.outcome), ['lost-race', 'superseded']);
  assert.ok(r.results[0].alternativeBundleId);

  // Kabir claimed B9, lost signal for 20 minutes (his claim expired), then delivered it: facts beat plans.
  await w.post('/bundles/B9/claim', { volunteerId: 'vol-kabir', requestId: 'k1' });
  w.advance(20);
  const kabir = hlcClock('phone-kabir', () => Date.parse(t0) + 20 * 60_000);
  r = (await w.call('POST', '/sync', { deviceId: 'phone-kabir', ops: [
    { kind: 'pickup', bundleId: 'B9', volunteerId: 'vol-kabir', requestId: 'k2', hlc: kabir.now() },
    { kind: 'deliver', bundleId: 'B9', volunteerId: 'vol-kabir', requestId: 'k3', hlc: kabir.now() },
  ] })).body as SyncResult;
  assert.equal(r.results[0].outcome, 'reconciled');
  assert.equal(r.state.bundles.find(x => x.id === 'B9')!.status, 'delivered');
  assert.deepEqual(await replay((await w.store.read('live'))!.journal!), r.state, 'the journal still replays');
});

test('property: hybrid logical clocks order events, and last-writer-wins headcounts converge in any delivery order', async () => {
  const r = rng(99);
  const c = hlcClock('a', () => 1000);
  let prev = c.now();
  for (let i = 0; i < 50; i++) { const n = c.now(); assert.equal(compareHlc(n, prev), 1); prev = n; }
  const remote = formatHlc(5000, 7, 'b');
  assert.equal(compareHlc(c.receive(remote), remote), 1, 'a received clock is after what it saw');

  for (let trial = 0; trial < 40; trial++) {
    const ops = Array.from({ length: 6 }, (_, i) => ({
      people: { adults: Math.floor(r() * 40), children: Math.floor(r() * 10), elderly: Math.floor(r() * 10) },
      hlc: formatHlc(1_700_000_000_000 + Math.floor(r() * 1000), Math.floor(r() * 3), `d${i}`),
      requestId: `h${trial}-${i}`,
    }));
    const winner = [...ops].sort((x, y) => compareHlc(y.hlc, x.hlc))[0];
    const finals = [];
    for (let perm = 0; perm < 3; perm++) {
      const w = world();
      await w.state();
      const order = [...ops].sort(() => r() - 0.5);
      for (const o of order) await w.post('/shelters/sh-a/headcount', { ...o, kind: 'indoor' });
      finals.push((await w.state()).shelters[0].people);
    }
    for (const f of finals) assert.deepEqual(f, winner.people);
  }
});

test('what-if planning never changes the live plan, and responds to colder nights and more blankets', async () => {
  const w = world();
  const before = await w.state();
  const base = (await w.call('POST', '/whatif', {})).body as WhatIfResult;
  const cold = (await w.call('POST', '/whatif', { minTempC: 2 })).body as WhatIfResult;
  const more = (await w.call('POST', '/whatif', { extraBlankets: 60, extraJackets: 60 })).body as WhatIfResult;
  assert.deepEqual(await w.state(), before, 'live state unchanged');
  assert.ok(cold.risk.expectedShort > base.risk.expectedShort);
  assert.ok(more.risk.expectedShort < base.risk.expectedShort);
  assert.ok(base.risk.p90Short >= base.risk.expectedShort);
  assert.ok(base.risk.shelters.every(s => s.pLow >= 0 && s.pLow <= 1));
  assert.deepEqual((await w.call('POST', '/whatif', {})).body, base, 'seeded: the same question gives the same answer');
  assert.ok(base.robust.summary.length > 10);
});

test('demand forecast from the data-lake sample', async () => {
  const w = world();
  const i = (await w.call('GET', '/insights')).body as InsightsView;
  assert.equal(i.nights, 60);
  assert.ok(i.model.perDegreeBelow10 > 0 && i.model.r2 >= 0 && i.model.r2 <= 1);
  assert.ok(i.forecast.every(f => f.p10 <= f.p50 && f.p50 <= f.p90));
  assert.ok(i.queries.every(q => /FROM warmroute_events/.test(q.sql)));
});

test('WhatsApp and phone check-ins wait for a coordinator, webhooks are signed, open data has no personal details', async () => {
  const w = world('s3cret');
  const body = { from: '+919876543210', text: '11 aaj raat 50 log hain, 10 bacche, 5 buzurg' };
  assert.equal((await w.call('POST', '/integrations/whatsapp', body)).status, 401, 'unsigned');
  const sig = await sign('s3cret', JSON.stringify(body));
  const ok = await w.call('POST', '/integrations/whatsapp', body, { 'x-signature': sig });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.accepted, true);
  let s = await w.state();
  assert.equal(s.shelters[0].people.adults, 30, 'nothing changes before a person confirms');
  const item = s.inbox![0];
  assert.deepEqual([item.status, item.channel, item.from, item.people.children], ['pending', 'whatsapp', '+919xxxxx210', 10]);
  const again = await w.call('POST', '/integrations/whatsapp', body, { 'x-signature': sig });
  assert.equal(again.status, 200);
  assert.equal((await w.state()).inbox!.length, 1, 'a redelivered webhook is counted once');
  await w.post(`/inbox/${item.id}/confirm`, { requestId: 'ok1' });
  s = await w.state();
  assert.deepEqual(s.shelters[0].people, { adults: 35, children: 10, elderly: 5 });
  assert.equal(s.inbox![0].status, 'confirmed');
  await assert.rejects(w.post(`/inbox/${item.id}/confirm`, { requestId: 'ok2' }), /ALREADY_RESOLVED/);

  const bad = { from: '+911234567890', text: 'hello' };
  const r = await w.call('POST', '/integrations/whatsapp', bad, { 'x-signature': await sign('s3cret', JSON.stringify(bad)) });
  assert.equal(r.body.accepted, false);
  assert.match(r.body.reply, /11 = Station Road/);
  const ivr = { from: '+919000000001', digits: '13*20*4*6*1#' };
  const v = await w.call('POST', '/integrations/ivr', ivr, { 'x-signature': await sign('s3cret', JSON.stringify(ivr)) });
  assert.equal(v.body.accepted, true);
  assert.equal((await w.state()).inbox![0].people.adults, 10);

  const open = await w.call('GET', '/open/v1/shelters');
  assert.equal(open.body.license, 'CC BY 4.0');
  assert.ok(!JSON.stringify(open.body).includes('vol-'), 'no volunteer data');
  const csv = await w.call('GET', '/open/v1/needs.csv');
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.equal((csv.body as string).trim().split('\n').length, 4);
});

test('chaos: 100 racing claims with injected conflicts, errors, lost acknowledgements and delays still give exactly one winner', async () => {
  const base = memoryStore();
  const store = chaos(base, { conflict: 0.15, error: 0.1, lostAck: 0.1, maxDelayMs: 3, random: rng(7) });
  const engine = service(store, { clock: () => t0, fetchWeather: async () => forecast, wait: async () => {} });
  for (;;) { try { await engine({ action: 'state' }); break; } catch (e) { if (!(e instanceof ChaosError)) throw e; } }
  const vols = ['vol-riya', 'vol-aman', 'vol-sana', 'vol-kabir'];
  // Each client retries its own request (same requestId) until it gets an answer, as the app does.
  const outcome = await Promise.all(Array.from({ length: 100 }, async (_, i) => {
    for (let tries = 0; tries < 50; tries++) {
      try {
        await engine({ action: 'claim', target: 'B1', volunteerId: vols[i % 4], requestId: `r${i}` });
        return 'won';
      } catch (e) {
        if (e instanceof ApiFailure && e.status === 409) return 'lost';
        if (e instanceof ApiFailure && e.status === 503) continue;
        if (e instanceof ChaosError) continue;
        throw e;
      }
    }
    return 'gave up';
  }));
  assert.equal(outcome.filter(x => x === 'won').length, 1);
  assert.equal(outcome.filter(x => x === 'gave up').length, 0);
  assert.ok(store.injected.conflict + store.injected.error + store.injected.lostAck > 10, 'faults were injected');
  const snap = (await base.read('live'))!;
  assert.equal(snap.journal!.filter(e => e.action === 'claim').length, 1, 'one claim in the journal');
  assert.deepEqual(await replay(snap.journal!), snap.state);
});

test('stream projector: only real cities and their journal entries go to the data lake', async () => {
  const { belongsInLake, lakeRow } = await import('../src/projector');
  const { changedRows, journalOf, tenantOf } = await import('../src/stream');
  const { memoryCity } = await import('../scripts/memory');
  const records: unknown[] = [];
  const city = memoryCity({ windowMs: null, onRows: rows => records.push(...rows.map(r => ({ eventName: 'INSERT', dynamodb: { NewImage: r } }))) });
  const engine = service(city.store, { planning: 'async', clock: () => t0, fetchWeather: async () => forecast });
  await engine({ action: 'state' });
  await engine({ action: 'claim', target: 'B1', volunteerId: 'vol-riya', requestId: 'c1' });
  const entries = changedRows(records as never, x => x).flatMap(x => journalOf(x.row) ?? []);
  assert.deepEqual(entries.map(e => e.action), ['genesis', 'claim'], 'bundles, receipts and plans are not events');
  assert.equal(tenantOf('t#dhanbad#sbx#abc'), 'dhanbad');
  assert.ok(belongsInLake('live', entries[1]));
  assert.ok(!belongsInLake('sbx#abc', entries[1]));
  const row = JSON.parse(lakeRow('live', entries[1]));
  assert.deepEqual([row.tenant, row.dt, row.action, JSON.parse(row.data).target], ['ranchi', '2026-12-18', 'claim', 'B1']);
});

test('weather: each city asks for its own forecast', async () => {
  const asked: ({ lat: number; lng: number } | undefined)[] = [];
  const run = service(memoryStore(), { fetchWeather: async (at, _get, near) => { asked.push(near); return { minTempC: 8, fetchedAt: at, source: 'open-meteo' }; } });
  await run({ action: 'forecast-check', sandbox: 'abc' });
  const s = await run({ action: 'forecast-check', sandbox: 'abc', tenant: 'dhanbad' }) as State;
  assert.equal(new Set(asked.map(x => x?.lat)).size, 2);
  assert.match(s.events.find(e => e.text.startsWith('Scheduled'))!.text, /in Dhanbad is/);
});
