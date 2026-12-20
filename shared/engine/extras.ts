import type { Actor, AssistantReply, AssistantTurn, AiLogEntry, AiLogView, CostDay, Flags, InboxItem, JournalEntry, LiteView, NightPlan, State, WebhookDelivery, WebhookEventType, WebhooksView } from '../contract';
import { costsView, estimateDays } from './finops';
import { experimentView, readFlags, sideFlags, type FlagSource } from './flags';
import { basisOf, PROMPT_VERSION, rulesDraft, type Drafter } from './nightplan';
import { answerLang, emergency, maskQuestion, MAX_QUESTION, PAGES, rulesAnswer, type Assistant } from './assistant';
import { localCipher, minimise, sealContext, type FieldCipher } from './privacy';
import { ApiFailure, sandboxKey, type Operation, type service } from './service';
import { DEFAULT_TENANT } from './seed';
import { badUrl, dispatch, MAX_WEBHOOKS, newSecret, publicHook, sealSecret, validEvents, type SendHook, type StoredWebhook, type WebhookEvent, type WebhookJob } from './webhooks';
import type { SideStore } from './side';
import type { Snapshot, Trace } from './types';

/* The night plan, privacy, flags, webhooks and cost endpoints. platform.ts calls in here. */

type Who = { sandbox?: string; tenant?: string; actor?: Actor };
export type ExtraOp = Who & (
  | { action: 'briefing-draft' }
  /** The drafting worker finishes a plan that was asked for (AWS only). */
  | { action: 'briefing-write'; id: string }
  | { action: 'ai-log' }
  | { action: 'assistant'; question: string; lang: 'en' | 'hi'; history: AssistantTurn[] }
  | { action: 'inbox-reveal'; target: string }
  | { action: 'flags' }
  | { action: 'flags-set'; flags: Record<string, unknown> }
  | { action: 'experiments' }
  | { action: 'webhooks' }
  | { action: 'webhook-add'; url: string; events: WebhookEventType[] }
  | { action: 'webhook-test' | 'webhook-delete'; target: string }
  | { action: 'costs' }
  | { action: 'lite' }
);

const fail = (error: string, status = 400): never => { throw new ApiFailure(status, { error }); };

export function routeExtra(method: string, path: string, body: Record<string, unknown>): ExtraOp | undefined {
  if (method === 'GET') {
    const reads: Record<string, ExtraOp> = { '/ai-log': { action: 'ai-log' }, '/flags': { action: 'flags' }, '/experiments': { action: 'experiments' }, '/webhooks': { action: 'webhooks' }, '/costs': { action: 'costs' } };
    if (path === '/lite') return { action: 'lite' };
    return reads[path];
  }
  if (path === '/briefing/draft') return { action: 'briefing-draft' };
  if (path === '/assistant') {
    const { question, lang, history = [] } = body;
    if (typeof question !== 'string' || !question.trim() || question.length > MAX_QUESTION) fail('INVALID_QUESTION');
    if (!Array.isArray(history) || history.length > 12 || history.some(x => !x || !['user', 'assistant'].includes(x.role) || typeof x.text !== 'string')) fail('INVALID_HISTORY');
    return { action: 'assistant', question: (question as string).trim(), lang: lang === 'hi' ? 'hi' : 'en',
      history: (history as AssistantTurn[]).slice(-6).map(x => ({ role: x.role, text: x.text.slice(0, 600) })) };
  }
  if (path === '/flags') return { action: 'flags-set', flags: body };
  if (path === '/webhooks') {
    if (typeof body.url !== 'string') fail('INVALID_URL');
    if (!validEvents(body.events)) fail('INVALID_EVENTS');
    return { action: 'webhook-add', url: body.url as string, events: [...new Set(body.events as WebhookEventType[])] };
  }
  const hook = path.match(/^\/webhooks\/([^/]+)\/(test|delete)$/);
  if (hook) return { action: `webhook-${hook[2]}` as 'webhook-test', target: hook[1] };
  const reveal = path.match(/^\/inbox\/([^/]+)\/reveal$/);
  if (reveal) return { action: 'inbox-reveal', target: reveal[1] };
  return undefined;
}

/** Who may read what. Everything not listed here is for coordinators only. */
export const EXTRA_READERS: Record<string, string[]> = {
  assistant: ['coordinator', 'volunteer', 'shelter', 'viewer'],
  'briefing-draft': ['coordinator'], 'ai-log': ['coordinator', 'viewer'], 'inbox-reveal': ['coordinator'], flags: ['coordinator', 'viewer'], 'flags-set': ['coordinator'],
  experiments: ['coordinator', 'viewer'], webhooks: ['coordinator'], 'webhook-add': ['coordinator'], 'webhook-test': ['coordinator'], 'webhook-delete': ['coordinator'], costs: ['coordinator', 'viewer'], lite: ['coordinator', 'volunteer'],
};

export interface ExtraOptions {
  /** Feature flags (AWS AppConfig). Defaults to a record beside the plan that the demo can change. */
  flags?: FlagSource;
  /** Field encryption (AWS KMS). Defaults to a key that lives only in this process. */
  cipher?: FieldCipher;
  /** Claude on Amazon Bedrock. Without it the fixed rules write the night plan. */
  draft?: Drafter;
  /** Claude on Amazon Bedrock for the chat helper. Without it the fixed rules answer. */
  assistant?: Assistant;
  /** Questions a day per city that may use the model; after that the rules answer. The demo has no sign-in, so this caps the bill. */
  assistantDaily?: number;
  /** Drafting takes longer than an API call may, so AWS does it in a worker behind a queue. */
  enqueueDraft?: (job: { draft: string; sandbox?: string; tenant?: string }) => Promise<void>;
  /** Sends a webhook over the network. Without it sending is simulated. */
  sendHook?: SendHook;
  /** Amazon SQS in front of the webhook sender. */
  enqueueHook?: (job: WebhookJob) => Promise<void>;
  /** Accept http://localhost addresses (the local server). */
  localHooks?: boolean;
  /** Requests counted on this computer (the local server). */
  metered?: (tenant: string) => CostDay[];
}

export const SIMULATED: SendHook = async () => ({ status: 200 });
let demoCipher: FieldCipher | undefined;
/** A draft that never came back can be asked for again after this long. */
const DRAFT_MS = 3 * 60_000;

export interface ExtraContext {
  run: ReturnType<typeof service>;
  side: SideStore;
  clock: () => string;
  current: (op: Who) => Promise<Snapshot>;
  journal: (snap: Snapshot) => Promise<JournalEntry[]>;
  tours: (state: State, pk: string) => Promise<import('../contract').TourPlan>;
  cities: number;
}

export function extras({ run, side, clock, current, journal, tours, cities }: ExtraContext, options: ExtraOptions) {
  const flags = options.flags ?? sideFlags(side);
  const cipher = () => options.cipher ?? (demoCipher ??= localCipher());
  const base = (op: Who) => ({ sandbox: op.sandbox, tenant: op.tenant, ...(op.actor && { actor: op.actor }) });
  const inboxSeal = (pk: string) => sealContext(pk, 'check-in');

  async function write(op: Who, id: string, snap: Snapshot, trace: Trace) {
    const started = Date.now();
    const ctx = { state: snap.state, tours: () => tours(snap.state, snap.pk) };
    const on = (await flags.get(snap.pk)).ai_night_plan.enabled;
    const { content, ...how } = await (on && options.draft ? options.draft : rulesDraft)(ctx);
    const plan: NightPlan = { id, at: clock(), status: 'draft', promptVersion: PROMPT_VERSION, basis: basisOf(snap.state), ...content, ...how, ms: Date.now() - started };
    trace.outcome = how.source === 'bedrock' ? 'Drafted by Claude on Amazon Bedrock; waiting for a coordinator' : 'Drafted by the built-in rules; waiting for a coordinator';
    return run({ ...base(op), action: 'briefing-save', plan } as Operation);
  }

  async function hooks(pk: string): Promise<WebhooksView> {
    const [all, log] = await Promise.all([side.list<StoredWebhook>(pk, 'HOOK'), side.list<WebhookDelivery>(pk, 'HOOKLOG')]);
    return { webhooks: all.map(publicHook).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)), deliveries: log.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 25) };
  }

  return {
    flags,
    /** Seals the original message and returns the id it is kept under. */
    async seal(op: Who, id: string, text: string) {
      const pk = sandboxKey(op.sandbox, op.tenant);
      await side.put(pk, 'SEALED', id, await cipher().seal(text, inboxSeal(pk)), 24);
      return id;
    },
    async forgetMessage(op: Who, item: InboxItem | undefined) {
      if (item?.sealed) await side.put(sandboxKey(op.sandbox, op.tenant), 'SEALED', item.sealed, null);
    },

    async handle(op: ExtraOp, trace: Trace): Promise<unknown> {
      const pk = sandboxKey(op.sandbox, op.tenant);
      switch (op.action) {
        case 'briefing-draft': {
          const snap = await current(op);
          const last = snap.state.nightPlan;
          if (last?.status === 'drafting' && Date.parse(clock()) - Date.parse(last.at) < DRAFT_MS) return snap.state;
          const id = `np-${globalThis.crypto.randomUUID().slice(0, 8)}`;
          if (!options.enqueueDraft) return write(op, id, snap, trace);
          const empty = { headline: '', steps: [] };
          const waiting = await run({ ...base(op), action: 'briefing-save', plan: { id, at: clock(), status: 'drafting', source: 'bedrock', promptVersion: PROMPT_VERSION, basis: basisOf(snap.state),
            en: empty, hi: empty, focus: [], ask: { blanket: 0, jacket: 0 }, tools: [] } } as Operation);
          await options.enqueueDraft({ draft: id, sandbox: op.sandbox, tenant: op.tenant });
          trace.outcome = 'Asked the drafting worker; the plan appears in about a minute';
          return waiting;
        }
        case 'briefing-write': {
          const snap = await current(op);
          // The queue may deliver twice. A plan that is no longer waiting needs nothing.
          if (snap.state.nightPlan?.id !== op.id || snap.state.nightPlan.status !== 'drafting') return snap.state;
          return write(op, op.id, snap, trace);
        }
        case 'assistant': {
          const lang = answerLang(op.question, op.lang);
          const done = (a: Awaited<ReturnType<Assistant>>): AssistantReply => {
            trace.outcome = a.source === 'bedrock' ? 'Answered by Claude on Amazon Bedrock; nothing was changed or stored' : 'Answered by the built-in rules; nothing was changed or stored';
            return { ...a, lang, pages: a.pages.filter(p => (PAGES as readonly string[]).includes(p)).slice(0, 2) };
          };
          const urgent = emergency(op.question, lang);
          if (urgent) return done(urgent);
          const snap = await current(op);
          // Only what this role may see, so no question can bring out more.
          const state = minimise(snap.state, op.actor);
          const ctx = { state, tours: () => tours(snap.state, snap.pk), actor: op.actor, lang, history: op.history };
          if (options.assistant) {
            const city = sandboxKey(undefined, op.tenant);
            const day = clock().slice(0, 10);
            const used = (await side.get<number>(city, 'ASKED', day)) ?? 0;
            if (used < (options.assistantDaily ?? 300)) {
              await side.put(city, 'ASKED', day, used + 1, 48);
              const mask = (t: string) => maskQuestion(t, snap.state);
              return done(await options.assistant(mask(op.question), { ...ctx, history: op.history.map(x => ({ ...x, text: mask(x.text) })) }));
            }
          }
          return done(await rulesAnswer(op.question, ctx));
        }
        case 'ai-log':
          return aiLog(await journal(await current(op)));
        case 'inbox-reveal': {
          const item = (await current(op)).state.inbox?.find(x => x.id === op.target);
          if (!item) return fail('INBOX_ITEM_NOT_FOUND', 404);
          const sealed = item.sealed ? await side.get<string>(pk, 'SEALED', item.sealed) : undefined;
          if (!sealed) return fail('MESSAGE_ERASED', 410);
          // Written down first: if that fails, nobody sees the message.
          await run({ ...base(op), action: 'note', kind: 'reveal', summary: 'Opened the original of a check-in', about: { inboxId: item.id, shelterId: item.shelterId } } as Operation);
          trace.outcome = cipher().name === 'kms' ? 'Opened with AWS KMS and logged' : 'Opened with this demo’s own key and logged';
          return { text: await cipher().open(sealed, inboxSeal(pk)) };
        }
        case 'flags':
          return { source: flags.source, editable: !!flags.set, flags: await flags.get(pk) };
        case 'flags-set': {
          if (!flags.set) return fail('MANAGED_BY_APPCONFIG', 409);
          const now = await flags.get(pk);
          const next: Flags = readFlags(Object.fromEntries(Object.entries(now).map(([k, v]) => [k, { ...v, ...(op.flags[k] as object | undefined) }])));
          await flags.set(pk, next);
          await run({ ...base(op), action: 'note', kind: 'flags', summary: 'Feature flags changed', about: { flags: next } } as Operation);
          return { source: flags.source, editable: true, flags: next };
        }
        case 'experiments':
          return experimentView(await journal(await current(op)), await flags.get(pk), pk, clock());
        case 'webhooks':
          return hooks(pk);
        case 'webhook-add': {
          const bad = badUrl(op.url, options.localHooks);
          if (bad) return fail(bad);
          if ((await side.list(pk, 'HOOK')).length >= MAX_WEBHOOKS) return fail('TOO_MANY_WEBHOOKS', 409);
          await current(op);
          const secret = newSecret();
          const id = `wh-${globalThis.crypto.randomUUID().slice(0, 8)}`;
          const hook: StoredWebhook = { id, url: op.url, events: op.events, createdAt: clock(), active: true, failures: 0, secret: await sealSecret(cipher(), pk, secret) };
          await side.put(pk, 'HOOK', id, hook);
          await run({ ...base(op), action: 'note', kind: 'webhook-add', summary: 'A webhook was added', about: { webhookId: id, host: new URL(op.url).hostname } } as Operation);
          return { ...publicHook(hook), secret };
        }
        case 'webhook-delete':
          if (!await side.get(pk, 'HOOK', op.target)) return fail('WEBHOOK_NOT_FOUND', 404);
          await side.put(pk, 'HOOK', op.target, null);
          await run({ ...base(op), action: 'note', kind: 'webhook-delete', summary: 'A webhook was removed', about: { webhookId: op.target } } as Operation);
          return hooks(pk);
        case 'webhook-test': {
          if (!await side.get(pk, 'HOOK', op.target)) return fail('WEBHOOK_NOT_FOUND', 404);
          const event: WebhookEvent = { id: `msg_test_${globalThis.crypto.randomUUID().slice(0, 12)}`, type: 'webhook.test', timestamp: clock(), data: { message: 'Hello from WarmRoute' } };
          const job = { pk, event, hookId: op.target };
          if (options.enqueueHook) await options.enqueueHook(job);
          else await dispatch([job], { side, cipher: cipher(), send: options.sendHook ?? SIMULATED, clock });
          trace.outcome = options.enqueueHook ? 'Test event queued in Amazon SQS' : options.sendHook ? 'Test event sent' : 'Test event simulated: nothing left this browser';
          return hooks(pk);
        }
        case 'lite': {
          const me = op.actor?.userId;
          const state = await run({ ...base(op), action: 'state' } as Operation) as State;
          return lite(state, me, clock());
        }
        case 'costs': {
          const tenant = op.tenant ?? DEFAULT_TENANT;
          const snap = await current(op);
          const saved = await side.list<CostDay>(pk, 'COST');
          if (saved.length) return costsView(tenant, 'logs', saved, cities, clock());
          const metered = options.metered?.(tenant);
          return metered?.length ? costsView(tenant, 'metered', metered, cities, clock()) : costsView(tenant, 'estimate', estimateDays(await journal(snap)), cities, clock());
        }
      }
    },

    /** After a write: tell the city's webhooks, when there is no stream to do it (the demo and the local server). */
    async announce(pk: string, events: WebhookEvent[]) {
      if (!events.length || !(await flags.get(pk)).webhooks.enabled) return;
      await dispatch(events.map(event => ({ pk, event })), { side, cipher: cipher(), send: options.sendHook ?? SIMULATED, clock });
    },
  };
}

export function lite(s: State, me: string | undefined, at: string): LiteView {
  const code = { available: 'a', claimed: 'c', in_transit: 't' } as const;
  const places = new Map([...s.points, ...s.shelters].map(x => [x.id, x]));
  const b: LiteView['b'] = [];
  for (const x of s.bundles) {
    const lapsed = x.status === 'claimed' && !!x.claimExpiresAt && x.claimExpiresAt <= at;
    const mine = !!me && x.volunteerId === me && !lapsed;
    if (x.status === 'delivered' || !x.shelterId || (x.status !== 'available' && !lapsed && !mine)) continue;
    const row: LiteView['b'][number] = [x.id, x.item === 'blanket' ? 'b' : 'j', x.quantity, x.pointId, x.shelterId, lapsed ? 'a' : code[x.status]];
    if (mine && x.claimExpiresAt) row.push(x.claimExpiresAt);
    b.push(row);
  }
  const used = new Set(b.flatMap(x => [x[3], x[4]]));
  return { at, t: s.forecast.minTempC, b, mine: b.filter(x => s.bundles.find(y => y.id === x[0])!.volunteerId === me && x[5] !== 'a').map(x => x[0]),
    p: Object.fromEntries([...used].map(id => { const x = places.get(id)!; return [id, [x.name, Number(x.lat.toFixed(4)), Number(x.lng.toFixed(4))]]; })) };
}

export function aiLog(entries: JournalEntry[]): AiLogView {
  const out: AiLogEntry[] = [];
  for (const e of entries) {
    const d = e.data as { plan?: NightPlan; decision?: string; kind?: string; about?: Record<string, unknown>; item?: InboxItem; target?: string };
    const add = (x: Omit<AiLogEntry, 'at' | 'seq' | 'summary'> & { summary?: string }) => out.push({ summary: e.summary, ...x, at: e.at, seq: e.seq, ...(e.actor && !x.by && { by: e.actor }) });
    if (e.action === 'briefing-save' && d.plan?.status === 'draft') {
      const p = d.plan;
      add({ kind: 'plan-drafted', source: p.source, summary: p.en.headline, tools: p.tools.map(t => t.name), ...(p.model && { model: p.model }), ...(p.tokens && { tokens: p.tokens }) });
    }
    if (e.action === 'briefing-resolve') add({ kind: d.decision === 'confirm' ? 'plan-approved' : 'plan-rejected' });
    if (e.action === 'note' && d.kind === 'ai-read') add({ kind: 'checkin-read', source: d.about?.source as 'bedrock', summary: String(d.about?.result ?? '') });
    if (e.action === 'inbox-add' && d.item?.channel === 'whatsapp') add({ kind: 'checkin-read', source: d.item.source === 'bedrock' ? 'bedrock' : 'rules', summary: d.item.summary });
    if (e.action === 'inbox-resolve') add({ kind: d.decision === 'confirm' ? 'checkin-confirmed' : 'checkin-dismissed' });
  }
  const made = out.filter(x => x.kind === 'plan-drafted' || x.kind === 'checkin-read');
  return { entries: out.reverse().slice(0, 200), byModel: made.filter(x => x.source === 'bedrock').length, byRules: made.filter(x => x.source === 'rules').length, decidedByPeople: out.length - made.length };
}
