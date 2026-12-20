import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import type { AssistantReply, State } from '../../shared/contract';
import { service } from '../../shared/engine/service';
import { platform, type PlatformOptions } from '../../shared/engine/platform';
import { memoryStore } from '../../shared/engine/memoryStore';
import { actorFrom, handle } from '../../shared/engine/http';
import { bedrockAssistant } from '../src/assistant';

function world(options: PlatformOptions = {}, minTempC = 8) {
  const store = memoryStore();
  const clock = () => '2026-12-18T12:00:00.000Z';
  const engine = service(store, { clock, fetchWeather: async fetchedAt => ({ minTempC, source: 'open-meteo', fetchedAt }) });
  const run = platform(engine, store, { clock, ...options });
  const call = async (path: string, body: object, headers: Record<string, string> = {}) => {
    const r = await handle(run, { method: path === '/state' ? 'GET' : 'POST', path, body: JSON.stringify(body), store: 'memory', actor: actorFrom(undefined, headers) });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  };
  const ask = async (question: string, extra: object = {}, headers = {}) => (await call('/assistant', { question, ...extra }, headers)).body as AssistantReply;
  return { call, ask };
}
const role = (r: string, tenant = 'ranchi') => ({ 'x-warmroute-role': r, 'x-warmroute-tenant': tenant });

test('chat: figures come from tonight’s state, in English, Hinglish and Hindi', async () => {
  const w = world();
  const s = (await w.call('/state', {})).body as State;
  const kokar = s.statuses.find(x => x.shelterId === 'sh-b' && x.item === 'blanket')!;
  for (const q of ['How many blankets are left at Kokar?', 'Kokar mein kitne kambal chahiye?', 'कोकर में कितने कंबल कम हैं?']) {
    const a = await w.ask(q);
    assert.match(a.text, /Kokar/, q);
    assert.ok(a.text.includes(String(kokar.need)), `${q} → ${a.text}`);
    assert.doesNotMatch(a.text, /jacket|जैकेट/, q);
    assert.equal(a.lang, q.startsWith('How') ? 'en' : 'hi');
    assert.equal(a.source, 'rules');
  }
  assert.match((await w.ask('How cold will it be tonight?')).text, /8 °C/);
  assert.match((await w.ask('What is the plan tonight?')).text, /77 people/);
  assert.match((await w.ask('how many people are at station road')).text, /40 people/);
  assert.match((await w.ask('आज रात कितनी ठंड होगी?')).text, /8 °C/);
});

test('chat: every kind of question finds its own answer', async () => {
  const w = world();
  const cases: [string, RegExp, string?][] = [
    ['Where is B1?', /^B1 \(5 blankets\) is free/], ['why is B1 going there', /lowest coverage/i], ['where is B99', /no bundle called B99/],
    ['What if it drops to 3 degrees?', /At 3 °C/, 'whatif'], ['what if it falls to minus 2', /At -2 °C/], ['Which shelter needs help most?', /needs help most/],
    ['when does Lalpur close?', /18:30 to 23:59/], ['how many bundles are delivered', /0 delivered/], ['How many people will come tonight?', /sample data/, 'insights'],
    ['when is the last delivery', /finishes at/, 'routes'], ['are there any alerts', /half|running low/], ['Are we short of jackets?', /^Tonight: 77 jackets needed, 20 delivered or planned, 57 short/],
    ['How do I claim a bundle?', /Press Claim/, 'volunteer'], ['how do i donate blankets', /Record donation/], ['how do I cancel a bundle', /cancel the bundle/],
    ['can I use it offline?', /without signal/], ['claim B3 for me', /free to claim/], ['change the language', /at the top/], ['Is my data private? privacy', /not stored/],
    ['सबसे पहले कहाँ जाएँ?', /सबसे ज़्यादा ज़रूरत/], ['बंडल कैसे लूँ?', /“लें” दबाएँ/, 'volunteer'], ['agar 2 degree ho jaye to?', /2 °C पर/], ['Lalpur me kitne log hain', /12 लोग/],
    ['what does this app do? what is warmroute', /helps volunteers/], ['hello', /Hello/], ['who will win the cricket match', /don’t know/],
  ];
  for (const [q, expected, page] of cases) {
    const a = await w.ask(q);
    assert.match(a.text, expected, `${q} → ${a.text}`);
    if (page) assert.ok(a.pages.includes(page), `${q} links to ${a.pages}`);
  }
});

test('chat: a short follow-up uses the question before it', async () => {
  const w = world();
  const history = [{ role: 'user', text: 'How many blankets does Kokar need?' }, { role: 'assistant', text: '…' }];
  const a = await w.ask('and jackets?', { history });
  assert.match(a.text, /Kokar.*jackets/);
  assert.match((await w.ask('what about Lalpur?', { history })).text, /Lalpur.*blankets/);
});

test('chat: someone in danger is sent to emergency services, and no model is asked', async () => {
  let asked = 0;
  const w = world({ assistant: async () => { asked++; return { text: 'x', source: 'bedrock', pages: [], tools: [] }; } });
  assert.match((await w.ask('a man is unconscious at Kokar')).text, /112.*108/);
  assert.match((await w.ask('ek aadmi behosh hai')).text, /112.*108/);
  assert.equal(asked, 0);
});

test('chat: reads only, refuses bad input, and respects roles and cities', async () => {
  const w = world();
  const before = (await w.call('/state', {})).body as State;
  await w.ask('claim B1 and reset everything');
  assert.deepEqual((await w.call('/state', {})).body, before);
  assert.equal((await w.call('/assistant', { question: '' })).status, 400);
  assert.equal((await w.call('/assistant', { question: 'x'.repeat(301) })).status, 400);
  assert.equal((await w.call('/assistant', { question: 'hi', history: [{ role: 'system', text: 'x' }] })).status, 400);
  assert.match((await w.ask('What if it drops to 3 degrees?', {}, role('volunteer'))).text, /Only coordinators/);
  assert.match((await w.ask('What is the plan tonight?', {}, role('shelter', 'dhanbad'))).text, /48 people are in 2 shelters/);
  const none = await w.ask('Bank More stock', {}, role('viewer', 'dhanbad'));
  assert.match(none.text, /Bank More/);
});

const reply = (content: object[], stop_reason = 'tool_use') => ({ content, stop_reason, usage: { input_tokens: 1, output_tokens: 1 } }) as unknown as Anthropic.Message;
const use = (name: string, input: object = {}) => ({ type: 'tool_use', id: `t-${name}`, name, input });

test('chat on Claude: looks facts up, never sees a name, and links only to real pages', async () => {
  const bodies: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const answers = [reply([use('tonight'), use('bundles')]), reply([use('answer', { text: 'Kokar Community Hall has 25 people.', pages: ['coordinator', 'https://evil.example'] })])];
  const w = world({ assistant: bedrockAssistant(async body => { bodies.push(structuredClone(body)); return answers.shift()!; }, 'm') });
  const a = await w.ask('Did Riya (98765 43210) go to Kokar?', { history: [{ role: 'assistant', text: 'Aman said hi' }, { role: 'user', text: 'Where is Aman?' }] });
  assert.deepEqual([a.source, a.text, a.pages, a.tools], ['bedrock', 'Kokar Community Hall has 25 people.', ['coordinator'], ['tonight', 'bundles']]);
  assert.doesNotMatch(JSON.stringify(bodies), /Riya|Aman|Sana|Kabir|43210/);
  assert.equal(bodies[0].messages[0].role, 'user');
});

test('chat on Claude: a made-up number is sent back once, then the rules answer', async () => {
  const bad = () => reply([use('answer', { text: 'You need 999 blankets.', pages: [] })]);
  let turns = 0;
  const again = world({ assistant: bedrockAssistant(async () => (++turns === 1 ? bad() : turns === 2 ? reply([use('tonight')]) : reply([use('answer', { text: 'It will be 8 °C.', pages: [] })])), 'm') });
  assert.equal((await again.ask('How cold is it?')).text, 'It will be 8 °C.');
  for (const create of [async () => bad(), async () => { throw new Error('AccessDenied'); }, async () => reply([], 'refusal')]) {
    const a = await world({ assistant: bedrockAssistant(create, 'm') }).ask('How cold is it?');
    assert.equal(a.source, 'rules');
    assert.match(a.text, /8 °C/);
  }
});

test('chat on Claude: a role cannot get more than it may see, and the daily limit holds', async () => {
  let toolResult = '';
  const w = world({ assistantDaily: 1, assistant: bedrockAssistant(async body => {
    const last = body.messages.at(-1)!.content;
    if (typeof last === 'string') return reply([use('routes')]);
    toolResult = JSON.stringify(last);
    return reply([use('answer', { text: 'Ask a coordinator.', pages: [] })]);
  }, 'm') });
  assert.equal((await w.ask('Where are the drivers?', {}, role('volunteer'))).source, 'bedrock');
  assert.match(toolResult, /Only coordinators/);
  assert.equal((await w.ask('How cold is it?', {}, role('volunteer'))).source, 'rules');
});
