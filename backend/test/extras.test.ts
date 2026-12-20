import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type Anthropic from '@anthropic-ai/sdk';
import type { AiLogView, CostsView, EventsView, ExperimentView, FlagsView, JournalEntry, LiteView, State, TourPlan, WebhookInfo, WebhooksView } from '../../shared/contract';
import { actorFrom, handle } from '../../shared/engine/http';
import { platform, type PlatformOptions } from '../../shared/engine/platform';
import { service } from '../../shared/engine/service';
import { memoryStore } from '../../shared/engine/memoryStore';
import { replay } from '../../shared/engine/journal';
import { memorySide } from '../../shared/engine/side';
import { deltaFor, localCipher, redact } from '../../shared/engine/privacy';
import { costsView } from '../../shared/engine/finops';
import { backtest, variantAt } from '../../shared/engine/flags';
import { badUrl, eventsOf, privateAddress } from '../../shared/engine/webhooks';
import { monthlyCost } from '../../shared/engine/cost';
import { MEASURED } from '../../shared/engine/usage';
import { rulesDraft } from '../../shared/engine/nightplan';
import { planTours } from '../../shared/engine/vrp';
import { bedrockDrafter } from '../src/nightplan';
import { pollFlags } from '../src/flags';
import { rowsOf, yesterday } from '../src/costs';
import { sendOverHttps } from '../src/webhooks';
import { lakeRow } from '../src/projector';
import { memoryCity } from '../scripts/memory';

const t0 = '2026-12-18T14:00:00.000Z';

function world(options: PlatformOptions = {}) {
  let now = t0;
  const clock = () => now;
  const store = memoryStore();
  const side = memorySide(() => Date.parse(now));
  const engine = service(store, { clock, fetchWeather: async () => ({ minTempC: 8, source: 'open-meteo', fetchedAt: now }), wait: async () => {} });
  const run = platform(engine, store, { clock, side, ...options });
  const call = async <T = State>(method: string, path: string, body: object = {}, role = 'coordinator', user?: string): Promise<{ status: number; body: T & { error?: string } }> => {
    const r = await handle(run, { method, path, body: JSON.stringify(body), store: 'memory', actor: actorFrom(undefined, { 'x-warmroute-role': role, 'x-warmroute-user': user }) });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  };
  return { call, run, store, side, advance: (min: number) => { now = new Date(Date.parse(now) + min * 60_000).toISOString(); } };
}

/* ---------- Night plan ---------- */

test('night plan: drafted in two languages, approved by a person, and only then used by the routes', async () => {
  const w = world();
  const { body: drafted } = await w.call('POST', '/briefing/draft');
  const plan = drafted.nightPlan!;
  assert.equal(plan.status, 'draft');
  assert.equal(plan.source, 'rules');
  assert.equal(plan.en.steps.length, plan.hi.steps.length);
  assert.match(plan.hi.headline, /\p{Script=Devanagari}/u);
  assert.equal((await w.call('POST', '/briefing/draft', {}, 'volunteer')).status, 403);
  assert.equal((await w.call('GET', '/state', {}, 'volunteer')).body.nightPlan, undefined, 'a draft is for the coordinator only');

  const { status, body } = await w.call('POST', `/briefing/${plan.id}/confirm`, { requestId: 'a1' });
  assert.equal(status, 200);
  assert.equal(body.nightPlan!.status, 'approved');
  assert.equal((await w.call('POST', `/briefing/${plan.id}/confirm`, { requestId: 'a2' })).status, 409);
  assert.ok((await w.call('GET', '/state', {}, 'volunteer')).body.nightPlan);
  const before = (await w.call('GET', '/state')).body.bundles;
  assert.deepEqual((await w.call<TourPlan>('POST', '/tours')).body.unserved, []);
  assert.deepEqual((await w.call('GET', '/state')).body.bundles, before, 'nothing moves by itself');

  const log = (await w.call<AiLogView>('GET', '/ai-log')).body;
  assert.deepEqual(log.entries.map(e => e.kind), ['plan-approved', 'plan-drafted']);
  assert.deepEqual([log.byModel, log.byRules, log.decidedByPeople], [0, 1, 1]);
  const snap = (await w.store.read('live'))!;
  assert.deepEqual((await replay(snap.journal!)).nightPlan, snap.state.nightPlan, 'a replay shows the same plan');
});

test('night plan: a colder night is written with one decimal at most', async () => {
  const w = await world();
  const state = (await w.call('GET', '/state')).body;
  state.forecast.minTempC = 8.3; // 8.3 - 3 is 5.300000000000001 in floating point
  const { content } = await rulesDraft({ state, tours: () => planTours(state, { start: 1200, now: new Date().toISOString() }) });
  const text = [...content.en.steps, ...content.hi.steps].join(' ');
  assert.match(text, /5\.3 °C/);
  assert.doesNotMatch(text, /\d\.\d{2,}/);
});

test('night plan: cannot be approved after the weather or a headcount changed', async () => {
  const w = world();
  const id = (await w.call('POST', '/briefing/draft')).body.nightPlan!.id;
  await w.call('POST', '/demo/forecast', { minTempC: 3 });
  const r = await w.call('POST', `/briefing/${id}/confirm`, { requestId: 'a' });
  assert.deepEqual([r.status, r.body.error], [409, 'PLAN_OUT_OF_DATE']);
  assert.equal((await w.call('POST', `/briefing/${id}/dismiss`, { requestId: 'b' })).status, 200);
});

const message = (content: object[], stop_reason: string) => ({ content, stop_reason, usage: { input_tokens: 100, output_tokens: 10 } }) as unknown as Anthropic.Message;
const use = (name: string, input: object, id = name) => ({ type: 'tool_use', id, name, input });
const good = { headline_en: 'It gets to 8 °C tonight.', steps_en: ['Start early.', 'Check the sky.'], headline_hi: 'आज रात 8 °C होगा।', steps_hi: ['जल्दी शुरू करें।', 'मौसम देखें।'], focus: ['sh-a'], ask_blankets: 0, ask_jackets: 0 };

test('night plan agent: looks things up, is corrected once, and its plan is used', async () => {
  const bodies: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const script = [
    message([{ type: 'thinking', thinking: '', signature: 's' }, use('tonight', {}), use('what_if', { minTempC: 5, headcountPct: 0 })], 'tool_use'),
    message([use('submit_plan', { ...good, steps_en: ['Expect 9731 people.', 'Check the sky.'] }, 's1')], 'tool_use'),
    message([use('submit_plan', good, 's2')], 'tool_use'),
  ];
  const w = world({ draft: bedrockDrafter(async b => { bodies.push(structuredClone(b)); return script.shift()!; }, 'test-model') });
  const plan = (await w.call('POST', '/briefing/draft')).body.nightPlan!;
  assert.equal(plan.source, 'bedrock');
  assert.equal(plan.model, 'test-model');
  assert.deepEqual(plan.focus, ['sh-a']);
  assert.deepEqual(plan.tools.map(t => t.name), ['tonight', 'what_if']);
  assert.deepEqual(plan.tokens, { input: 300, output: 30 });
  const last = bodies[2].messages;
  assert.equal((last[1].content as object[]).length, 3, 'thinking goes back unchanged');
  assert.equal((last[2].content as object[]).length, 2, 'all tool results in one message');
  const refusal = (last[4].content as { is_error?: boolean; content: string }[])[0];
  assert.ok(refusal.is_error && refusal.content.includes('9731'));
  assert.doesNotMatch(JSON.stringify(bodies), /Riya|Aman|Sana/, 'no volunteer names reach the model');
  assert.ok(bodies.every(b => b.tool_choice?.type === 'auto' && !('thinking' in b)));
  assert.equal((await w.call<AiLogView>('GET', '/ai-log')).body.byModel, 1);
});

test('night plan agent: errors, refusals and repeated made-up numbers fall back to the rules', async () => {
  const bad = use('submit_plan', { ...good, ask_blankets: 4821 });
  for (const create of [async () => { throw new Error('down'); }, async () => message([], 'refusal'), async () => message([bad], 'tool_use'), async () => message([{ type: 'text', text: 'hm' }], 'end_turn')]) {
    const plan = (await world({ draft: bedrockDrafter(create) }).call('POST', '/briefing/draft')).body.nightPlan!;
    assert.equal(plan.source, 'rules');
    assert.ok(plan.note);
  }
});

test('night plan on AWS: queued, written once by the worker, and the flag switches the model off', async () => {
  const jobs: { draft: string }[] = [];
  let asked = 0;
  const w = world({ enqueueDraft: async j => { jobs.push(j); }, draft: async ctx => { asked++; return bedrockDrafter(async () => message([use('submit_plan', good)], 'tool_use'))(ctx); } });
  assert.equal((await w.call('POST', '/briefing/draft')).body.nightPlan!.status, 'drafting');
  await w.call('POST', '/briefing/draft');
  assert.equal(jobs.length, 1, 'a second tap while it is drafting asks for nothing');
  for (let i = 0; i < 2; i++) await w.run({ action: 'briefing-write', id: jobs[0].draft });
  assert.equal(asked, 1);
  assert.equal((await w.call('GET', '/state')).body.nightPlan!.status, 'draft');
  await w.call('POST', '/flags', { ai_night_plan: { enabled: false } });
  w.advance(5);
  await w.call('POST', '/briefing/draft');
  await w.run({ action: 'briefing-write', id: jobs[1].draft });
  assert.equal(asked, 1);
  assert.equal((await w.call('GET', '/state')).body.nightPlan!.source, 'rules');
});

/* ---------- Privacy ---------- */

test('privacy: names, phone numbers and illnesses are masked, the numbers a plan needs are not', () => {
  assert.equal(redact('12 log, 3 bachche, 2 buzurg, sab bahar'), '12 log, 3 bachche, 2 buzurg, sab bahar');
  const r = redact('Ramesh Kumar (9876543210) has TB, 14 log andar, call ramesh@example.com');
  assert.doesNotMatch(r, /Ramesh|9876|TB|example/i);
  assert.match(r, /14 log andar/);
});

test('privacy: a message is stored masked and sealed, opening it is logged, answering erases it', async () => {
  const w = world({ cipher: localCipher() });
  const code = '11';
  const text = `${code} 20 log, 4 bachche, 3 buzurg. Suresh bimar hai`;
  const sent = await w.call<{ accepted: boolean }>('POST', '/integrations/whatsapp', { from: '+919876543210', text });
  assert.ok(sent.body.accepted, JSON.stringify(sent.body));
  const item = (await w.call('GET', '/state')).body.inbox![0];
  const snap = (await w.store.read('live'))!;
  assert.doesNotMatch(JSON.stringify(snap), /Suresh|bimar|9876543/);
  assert.doesNotMatch(JSON.stringify(await w.side.list('live', 'SEALED')), /Suresh/);
  assert.equal((await w.call('POST', `/inbox/${item.id}/reveal`, {}, 'viewer')).status, 403);
  const open = await w.call<{ text: string }>('POST', `/inbox/${item.id}/reveal`);
  assert.match(open.body.text, /Suresh/);
  assert.ok((await w.store.read('live'))!.journal!.some(e => e.action === 'note' && e.data.kind === 'reveal'));
  await w.call('POST', `/inbox/${item.id}/confirm`, { requestId: 'c' });
  assert.equal((await w.call('POST', `/inbox/${item.id}/reveal`)).status, 410);
});

test('privacy: a sealed value opens only for its own city and field', async () => {
  const c = localCipher();
  const sealed = await c.seal('secret', { tenant: 'ranchi', field: 'x' });
  assert.equal(await c.open(sealed, { field: 'x', tenant: 'ranchi' }), 'secret');
  await assert.rejects(c.open(sealed, { tenant: 'dhanbad', field: 'x' }));
});

test('privacy: each role sees only what it needs', async () => {
  const w = world();
  await w.call('POST', '/bundles/B1/claim', { volunteerId: 'vol-riya', requestId: '1' });
  await w.call('POST', '/integrations/whatsapp', { from: '+919876543210', text: '11 20 log' });
  await w.call('POST', '/briefing/draft');
  const full = (await w.call('GET', '/state')).body;
  const riya = (await w.call('GET', '/state', {}, 'volunteer', 'vol-riya')).body;
  assert.equal(riya.inbox, undefined);
  assert.deepEqual(riya.volunteers.find(v => v.id === 'vol-riya'), full.volunteers.find(v => v.id === 'vol-riya'));
  for (const v of riya.volunteers.filter(x => x.id !== 'vol-riya')) assert.equal(v.lat, Math.round(v.lat * 100) / 100);
  for (const path of ['/state', '/events']) {
    const text = JSON.stringify((await w.call('GET', path, {}, 'viewer')).body);
    for (const v of full.volunteers) assert.ok(!text.includes(v.name) && !text.includes(v.id), `${path} shows ${v.name}`);
  }
  const rewound = JSON.stringify((await w.call('POST', '/events/replay', { seq: 1 }, 'viewer')).body);
  assert.ok(!rewound.includes('Riya'));
  const delta = { type: 'delta', set: [{ k: 'INBOX#1', d: {} }, { k: 'BRIEF', d: { status: 'draft' } }, { k: 'BUNDLE#B1', d: {} }] };
  assert.deepEqual(deltaFor(delta, 'volunteer')!.set!.map(x => x.k), ['BUNDLE#B1']);
  assert.equal(deltaFor(delta, 'viewer'), undefined);
  assert.equal(deltaFor(delta, 'coordinator'), delta);
});

test('privacy: a volunteer can be erased, but not while holding a bundle', async () => {
  const w = world();
  await w.call('POST', '/bundles/B1/claim', { volunteerId: 'vol-riya', requestId: '1' }, 'volunteer', 'vol-riya');
  assert.equal((await w.call('POST', '/volunteers/vol-riya/forget', { requestId: 'f' }, 'volunteer', 'vol-riya')).status, 409);
  await w.call('POST', '/bundles/B1/release', { volunteerId: 'vol-riya' });
  assert.equal((await w.call('POST', '/volunteers/vol-riya/forget', { requestId: 'f' }, 'volunteer', 'vol-aman')).status, 403);
  const s = (await w.call('POST', '/volunteers/vol-riya/forget', { requestId: 'f' }, 'volunteer', 'vol-riya')).body;
  assert.doesNotMatch(JSON.stringify(s), /Riya/);
  assert.equal((await w.call('POST', '/bundles/B1/claim', { volunteerId: 'vol-riya', requestId: '2' })).status, 400);
  assert.ok(!(await w.call<TourPlan>('POST', '/tours')).body.tours.some(t => t.volunteerId === 'vol-riya'));
});

test('privacy: the data lake gets ids and numbers, not names or messages', () => {
  const row = lakeRow('live', { seq: 1, at: t0, action: 'inbox-add', summary: 'Riya said', data: { item: { text: 'Suresh', summary: 'x', from: '••10', shelterId: 'sh-a', people: { adults: 3 } } } } as unknown as JournalEntry);
  assert.doesNotMatch(row, /Riya|Suresh|••10/);
  assert.match(row, /sh-a/);
});

/* ---------- Webhooks ---------- */

test('webhooks: signed as Standard Webhooks says, ids only, and the secret is shown once', async () => {
  const got: { headers: Record<string, string | string[] | undefined>; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => { got.push({ headers: req.headers, body }); res.writeHead(204).end(); });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  try {
    const w = world({ sendHook: sendOverHttps(true), localHooks: true });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
    const added = (await w.call<WebhookInfo & { secret: string }>('POST', '/webhooks', { url, events: ['bundle.claimed'] })).body;
    assert.match(added.secret, /^whsec_/);
    assert.ok(!JSON.stringify(await w.side.list('live', 'HOOK')).includes(added.secret.slice(6)));
    assert.ok(!JSON.stringify((await w.call<WebhooksView>('GET', '/webhooks')).body).includes('secret'));
    await w.call('POST', '/bundles/B1/claim', { volunteerId: 'vol-riya', requestId: '1' });
    const entry = (await w.store.read('live'))!.journal!.find(e => e.action === 'claim')!;
    await w.run.announce('live', eventsOf(entry));
    assert.equal(got.length, 1);
    const h = got[0].headers;
    const expected = createHmac('sha256', Buffer.from(added.secret.slice(6), 'base64')).update(`${h['webhook-id']}.${h['webhook-timestamp']}.${got[0].body}`).digest('base64');
    assert.equal(h['webhook-signature'], `v1,${expected}`);
    assert.deepEqual(JSON.parse(got[0].body), { type: 'bundle.claimed', timestamp: entry.at, data: { bundleId: 'B1' } });
    const view = (await w.call<WebhooksView>('POST', `/webhooks/${added.id}/test`)).body;
    assert.deepEqual(view.deliveries.map(d => [d.ok, d.status]), [[true, 204], [true, 204]]);
    await w.call('POST', '/flags', { webhooks: { enabled: false } });
    await w.run.announce('live', eventsOf(entry));
    assert.equal(got.length, 2, 'the flag stops them');
  } finally { server.close(); }
});

test('webhooks: never into a private network, and a dead address is switched off', async () => {
  for (const url of ['http://example.org', 'https://localhost/x', 'https://10.0.0.1/', 'https://[::1]/', 'https://169.254.169.254/latest', 'https://a.internal/', 'https://u:p@example.org/', 'https://example.org:8443/', 'https://2130706433/', 'nonsense']) assert.ok(badUrl(url), url);
  assert.equal(badUrl('https://example.org/hook'), undefined);
  for (const ip of ['10.1.1.1', '127.0.0.1', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2002:a00:1::']) assert.ok(privateAddress(ip), ip);
  for (const ip of ['8.8.8.8', '2606:4700::1111']) assert.ok(!privateAddress(ip), ip);
  await assert.rejects(sendOverHttps()('https://localhost/', {}, '{}'), /PRIVATE_ADDRESS/);
  const w = world({ sendHook: async () => ({ status: 500 }) });
  const { id } = (await w.call<WebhookInfo>('POST', '/webhooks', { url: 'https://example.org/h', events: ['stock.low'] })).body;
  for (let i = 0; i < 10; i++) await w.call('POST', `/webhooks/${id}/test`);
  assert.equal((await w.call<WebhooksView>('GET', '/webhooks')).body.webhooks[0].active, false);
  assert.equal((await w.call('GET', '/webhooks', {}, 'volunteer')).status, 403);
});

/* ---------- Flags and the experiment ---------- */

test('experiment: both versions plan every change, only fair plans are used, and a replay agrees', async () => {
  const w = world();
  await w.call('POST', '/flags', { optimiser_v2: { enabled: true, share: 100 } });
  const runner = async () => { const f = (await w.call<FlagsView>('GET', '/flags')).body.flags; return variantAt(f, 'live', t0); };
  assert.equal(await runner(), 'v2');
  let now = t0;
  const city = memoryCity({ windowMs: null, experiment: async () => 'v2' });
  const engine = service(city.store, { planning: 'async', clock: () => now, fetchWeather: async fetchedAt => ({ minTempC: 8, source: 'open-meteo', fetchedAt }) });
  const run = platform(engine, city.store);
  for (let i = 0; i < 6; i++) {
    await run({ action: 'forecast', minTempC: 2 + i } as never);
    await city.flush();
    now = new Date(Date.parse(now) + 60_000).toISOString();
  }
  const journal = await city.store.journal!('live');
  const plans = journal.filter(e => e.action === 'plan');
  assert.ok(plans.length >= 5 && plans.every(e => e.data.experiment));
  const view = await run({ action: 'experiments' }) as ExperimentView;
  assert.equal(view.plans, plans.length);
  assert.equal(view.onV2 + view.fallbacks, plans.length);
  const stored = (await city.store.read('live'))!.state;
  assert.deepEqual((await replay(journal)).bundles, stored.bundles);
});

test('experiment: hours are split by share, the same on every machine, and v2 is checked on made-up nights first', async () => {
  const flags = { ai_night_plan: { enabled: true }, webhooks: { enabled: true }, optimiser_v2: { enabled: true, share: 30 } };
  const hours = Array.from({ length: 2000 }, (_, i) => new Date(Date.parse(t0) + i * 3600_000).toISOString());
  const v2 = hours.filter(h => variantAt(flags, 'live', h) === 'v2').length / hours.length;
  assert.ok(Math.abs(v2 - 0.3) < 0.04, String(v2));
  assert.equal(variantAt({ ...flags, optimiser_v2: { enabled: false, share: 100 } }, 'live', t0), undefined);
  const r = backtest((await world().call('GET', '/state')).body, 60);
  assert.ok(r.kmDiff.high <= 0.5, JSON.stringify(r));
});

test('AppConfig: polled once a minute, keeps the last flags through an outage, starts safe', async () => {
  let now = 0, calls = 0, down = true;
  const flags = pollFlags(async c => {
    calls++;
    if (down) throw new Error('unreachable');
    return c.constructor.name.startsWith('Start') ? { InitialConfigurationToken: 'a' }
      : { NextPollConfigurationToken: 'b', Configuration: new TextEncoder().encode('{"webhooks":{"enabled":false},"optimiser_v2":{"enabled":true,"share":20}}') };
  }, () => now);
  assert.equal((await flags()).optimiser_v2.enabled, false);
  down = false; now = 61_000;
  assert.deepEqual((await Promise.all([flags(), flags()]))[1], { ai_night_plan: { enabled: true }, webhooks: { enabled: false }, optimiser_v2: { enabled: true, share: 20 } });
  assert.equal(calls, 3);
  down = true; now = 130_000;
  assert.equal((await flags()).optimiser_v2.share, 20);
});

/* ---------- Costs and low data ---------- */

test('costs: per city, with a forecast, a warning for an odd day, and a cheaper summer', async () => {
  const day = (d: number, usd: number) => ({ day: `2026-12-${String(d).padStart(2, '0')}`, requests: 10, deliveries: 2, readUnits: 1, writeUnits: 1, usd });
  const v = costsView('ranchi', 'logs', [day(1, 0.02), day(2, 0.02), day(3, 0.02), day(4, 0.02), day(5, 0.5), day(6, 0.01)], 2, '2026-12-06T10:00:00Z');
  assert.deepEqual(v.anomaly, { day: '2026-12-05', usd: 0.5, usual: 0.02 });
  assert.ok(v.monthForecast > v.monthToDate && v.season === 'winter');
  assert.equal(costsView('ranchi', 'logs', [], 2, '2026-07-06T10:00:00Z').season, 'off-season');
  assert.ok(monthlyCost(1, MEASURED, { freeTier: false, season: 'off-season' }).total < monthlyCost(1, MEASURED, { freeTier: false }).total);
  assert.deepEqual(yesterday(Date.parse('2026-12-18T20:45:00Z')), { day: '2026-12-18', from: Date.parse('2026-12-17T18:30:00Z') / 1000, to: Date.parse('2026-12-18T18:30:00Z') / 1000 - 1 });
  assert.equal(rowsOf([[{ field: 'tenant', value: 'ranchi' }, { field: 'usd', value: '0.1' }]], 'd').get('ranchi')!.usd, 0.1);
  const w = world();
  await w.call('POST', '/bundles/B1/claim', { volunteerId: 'vol-riya', requestId: '1' });
  const est = (await w.call<CostsView>('GET', '/costs')).body;
  assert.ok(est.source === 'estimate' && est.monthToDate > 0);
});

test('low data: the evening fits in a small answer and shows only open bundles and your own', async () => {
  const w = world();
  await w.call('POST', '/bundles/B1/claim', { volunteerId: 'vol-riya', requestId: '1' });
  const lite = (await w.call<LiteView>('GET', '/lite', {}, 'volunteer', 'vol-riya')).body;
  assert.deepEqual(lite.mine, ['B1']);
  assert.ok(!(await w.call<LiteView>('GET', '/lite', {}, 'volunteer', 'vol-aman')).body.b.some(x => x[0] === 'B1'));
  const full = JSON.stringify((await w.call('GET', '/state', {}, 'volunteer', 'vol-riya')).body).length;
  const small = JSON.stringify(lite).length;
  assert.ok(small < 2500 && small * 5 < full, `${small} of ${full}`);
  console.log(`low data: ${small} bytes instead of ${full}`);
});

test('events stay readable for a viewer', async () => {
  const w = world();
  await w.call('POST', '/bundles/B1/claim', { volunteerId: 'vol-riya', requestId: '1' });
  const v = (await w.call<EventsView>('GET', '/events', {}, 'viewer')).body;
  assert.ok(JSON.stringify(v).includes('Volunteer 1') || JSON.stringify(v).includes('volunteer-'));
});
