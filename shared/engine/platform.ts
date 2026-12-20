import type { Actor, StatusView, SyncOp, SyncResult, WhatIfRequest } from '../contract';
import { readIvr, readWhatsApp, openCsv, openShelters, maskPhone, sha256, verify } from './integrations';
import { project, replay } from './journal';
import { insights, whatIf } from './demand';
import { compareHlc } from './hlc';
import { DEFAULT_TENANT, TENANT_IDS, tenantInfo } from './seed';
import { needsPlan } from './entities';
import { rulesParser } from './checkin';
import { ApiFailure, sandboxKey, type Operation, type Result, type service } from './service';
import { planTours, tourStart } from './vrp';
import { savedMatrix, straightLineMatrix } from './routes';
import { memorySide, type SideStore } from './side';
import { EXTRA_READERS, extras, routeExtra, type ExtraOp, type ExtraOptions } from './extras';
import { minimiseAnswer, redact } from './privacy';
import type { CheckinProposal, State } from '../contract';
import type { CheckinParser, RouteMatrix, Snapshot, Store, Trace } from './types';

/*
 * The platform layer around the engine: the event journal's read side, offline sync, what-if
 * planning, insights, WhatsApp / phone check-ins and open data. Reads go straight to the store;
 * every write still goes through the engine (service.ts), so the journal, receipts and conditional
 * writes cover them too.
 */

export type PlatformOp = ExtraOp | ({ sandbox?: string; tenant?: string; actor?: Actor } & (
  | { action: 'events' }
  | { action: 'replay'; seq: number }
  | { action: 'sync'; deviceId: string; ops: SyncOp[] }
  | ({ action: 'whatif' } & WhatIfRequest)
  | { action: 'insights' }
  | { action: 'tours'; volunteerId?: string; start?: number }
  | { action: 'open-shelters' }
  | { action: 'open-csv' }
  | { action: 'tenants' }
  /** `only`: just this city, when the caller gathers the cell's cities itself. */
  | { action: 'status'; only?: string }
  | ({ action: 'ingest' } & IncomingMessage)
  | { action: 'whatsapp'; from: string; text: string; raw: string; signature?: string }
  | { action: 'ivr'; from: string; digits: string; raw: string; signature?: string }
));

/** A verified WhatsApp or phone check-in on its way through the queue. The number is already masked. */
export interface IncomingMessage { channel: 'whatsapp' | 'ivr'; from: string; text: string; messageId: string }

/** A raw (non-JSON) response, such as CSV. */
export interface RawResult { __raw: true; contentType: string; body: string }

const fail = (error: string, status = 400): never => { throw new ApiFailure(status, { error }); };
const num = (x: unknown, lo: number, hi: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : undefined);

export function routePlatform(method: string, path: string, body: Record<string, unknown>, raw = ''): PlatformOp | undefined {
  const extra = routeExtra(method, path, body);
  if (extra) return extra;
  if (method === 'GET' && path === '/events') return { action: 'events' };
  if (method === 'GET' && path === '/insights') return { action: 'insights' };
  if (method === 'GET' && path === '/tenants') return { action: 'tenants' };
  if (method === 'GET' && path === '/open/v1/status') return { action: 'status' };
  if (method === 'GET' && path === '/open/v1/shelters') return { action: 'open-shelters' };
  if (method === 'GET' && path === '/open/v1/needs.csv') return { action: 'open-csv' };
  if (method !== 'POST') return undefined;
  if (path === '/events/replay') {
    const seq = body.seq;
    if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) fail('INVALID_SEQ');
    return { action: 'replay', seq: seq as number };
  }
  if (path === '/whatif') {
    return {
      action: 'whatif',
      minTempC: num(body.minTempC, -30, 40), headcountPct: num(body.headcountPct, -50, 100),
      extraBlankets: num(body.extraBlankets, 0, 500), extraJackets: num(body.extraJackets, 0, 500),
      noShowRate: num(body.noShowRate, 0, 0.9), scenarios: num(body.scenarios, 20, 1000),
    };
  }
  if (path === '/tours') {
    const { volunteerId, start } = body;
    if (volunteerId !== undefined && (typeof volunteerId !== 'string' || volunteerId.length > 128)) fail('INVALID_ID');
    if (start !== undefined && (typeof start !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(start))) fail('INVALID_TIME');
    const at = start as string | undefined;
    return { action: 'tours', ...(volunteerId !== undefined && { volunteerId: volunteerId as string }), ...(at && { start: Number(at.slice(0, 2)) * 60 + Number(at.slice(3)) }) };
  }
  if (path === '/sync') {
    const ops = body.ops;
    if (typeof body.deviceId !== 'string' || !/^[a-z0-9-]{1,40}$/.test(body.deviceId) || !Array.isArray(ops) || ops.length > 50) fail('INVALID_SYNC');
    for (const o of ops as SyncOp[]) {
      if (!o || !['claim', 'pickup', 'deliver', 'release'].includes(o.kind) || typeof o.bundleId !== 'string' ||
          typeof o.volunteerId !== 'string' || typeof o.requestId !== 'string' || typeof o.hlc !== 'string') fail('INVALID_SYNC');
    }
    return { action: 'sync', deviceId: body.deviceId as string, ops: ops as SyncOp[] };
  }
  if (path === '/integrations/whatsapp') {
    if (typeof body.from !== 'string' || typeof body.text !== 'string' || body.text.length > 500) fail('INVALID_MESSAGE');
    return { action: 'whatsapp', from: body.from as string, text: body.text as string, raw, signature: body.signature as string | undefined };
  }
  if (path === '/integrations/ivr') {
    if (typeof body.from !== 'string' || typeof body.digits !== 'string' || !/^[\d*#]{1,40}$/.test(body.digits)) fail('INVALID_DIGITS');
    return { action: 'ivr', from: body.from as string, digits: body.digits as string, raw, signature: body.signature as string | undefined };
  }
  return undefined;
}

const READERS: Record<string, string[]> = {
  events: ['coordinator', 'viewer'], replay: ['coordinator', 'viewer'], whatif: ['coordinator', 'viewer'],
  insights: ['coordinator', 'viewer'], tours: ['coordinator', 'volunteer'], sync: ['coordinator', 'volunteer'],
  ...EXTRA_READERS,
};

export interface PlatformOptions extends ExtraOptions {
  clock?: () => string;
  parseCheckin?: CheckinParser;
  /** Shared secret for signed WhatsApp / IVR webhooks. Unset in the demo. */
  integrationSecret?: string;
  /**
   * Amazon SQS in front of check-in processing: the webhook only verifies and queues, so a rush of
   * messages waits in line instead of overloading anything. Without it they are handled at once.
   */
  enqueue?: (message: IncomingMessage & { sandbox?: string; tenant?: string }) => Promise<void>;
  /** Records kept beside the plan (side.ts). */
  side?: SideStore;
  /** Driving times between many places (Amazon Location's route matrix). Defaults to straight lines. */
  matrix?: RouteMatrix;
  /** The cell this copy runs in, and the only cities it may serve (cells.ts). */
  cell?: { id: string; region: string; tenants: string[] };
}

export function platform(run: ReturnType<typeof service>, store: Store, options: PlatformOptions = {}) {
  const clock = options.clock ?? (() => new Date().toISOString());
  const side = options.side ?? memorySide();
  async function current(op: { sandbox?: string; tenant?: string }) {
    const pk = sandboxKey(op.sandbox, op.tenant);
    let snap = await store.read(pk);
    if (!snap) {
      await run({ action: 'state', sandbox: op.sandbox, tenant: op.tenant });
      snap = await store.read(pk);
    }
    return snap!;
  }

  const wholeJournal = async (snap: Snapshot) => (store.journal ? store.journal(snap.pk) : snap.journal ?? []);

  /** Tonight's routes. An approved night plan says which shelters come first. */
  const toursOf = (state: State, pk: string, start?: number) => {
    const plan = state.nightPlan;
    const fresh = plan?.status === 'approved' && Date.parse(clock()) - Date.parse(plan.at) < 18 * 3600_000;
    return planTours(state, { now: clock(), start: start ?? tourStart(clock()), ...(fresh && { focus: plan.focus }),
      matrix: options.matrix ? savedMatrix(side, pk, options.matrix) : straightLineMatrix });
  };
  const more = extras({ run, side, clock, current, journal: wholeJournal, tours: toursOf, cities: options.cell?.tenants.length ?? TENANT_IDS.length }, options);

  async function sync(op: Extract<PlatformOp, { action: 'sync' }>, trace: Trace): Promise<SyncResult> {
    const now = Date.parse(clock());
    const lapsed = (until?: string) => !!until && Date.parse(until) <= now;
    const base = { sandbox: op.sandbox, tenant: op.tenant, actor: op.actor };
    const results: SyncResult['results'] = [];
    const lost = new Set<string>();
    // Apply in causal order (hybrid logical clock), whatever order the phone sent them in.
    for (const o of [...op.ops].sort((a, b) => compareHlc(a.hlc, b.hlc))) {
      const sub = { ...base, target: o.bundleId, volunteerId: o.volunteerId, requestId: o.requestId };
      if (lost.has(o.bundleId) && o.kind !== 'claim') {
        results.push({ requestId: o.requestId, outcome: 'superseded', detail: 'Skipped: this bundle went to another volunteer while you were offline.' });
        continue;
      }
      const t: Trace = { attempts: 0, conflicts: 0, outcome: '' };
      try {
        await run({ ...sub, action: o.kind } as Operation, t);
        trace.conflicts += t.conflicts;
        const dup = t.outcome.startsWith('Duplicate');
        results.push({ requestId: o.requestId, outcome: dup ? 'duplicate' : 'applied', detail: dup ? 'Already recorded (the same tap was sent twice).' : 'Recorded.' });
      } catch (e) {
        if (!(e instanceof ApiFailure)) throw e;
        const err = e.body.error;
        if (err === 'ALREADY_CLAIMED') {
          lost.add(o.bundleId);
          results.push({ requestId: o.requestId, outcome: 'lost-race', detail: 'Someone else claimed it first.', ...('alternativeBundleId' in e.body && e.body.alternativeBundleId ? { alternativeBundleId: e.body.alternativeBundleId } : {}) });
          continue;
        }
        // Conflict rules for taps made offline:
        const b = (await current(base)).state.bundles.find(x => x.id === o.bundleId);
        if (o.kind === 'release') {
          results.push({ requestId: o.requestId, outcome: 'superseded', detail: 'Nothing to cancel: the claim had already ended.' });
        } else if (b && b.volunteerId === o.volunteerId && (b.status === 'delivered' || (o.kind === 'pickup' && b.status === 'in_transit'))) {
          results.push({ requestId: o.requestId, outcome: 'duplicate', detail: 'Already recorded.' });
        } else if (b && b.shelterId && (o.kind === 'deliver' || o.kind === 'pickup') &&
                   (b.status === 'available' || (b.status === 'claimed' && (b.volunteerId === o.volunteerId || lapsed(b.claimExpiresAt))))) {
          // A delivery or pick-up is a physical fact: if the claim expired while the phone was offline and
          // nobody else took the bundle, the server re-claims it for this volunteer and records what happened.
          const steps = b.status === 'claimed' && !lapsed(b.claimExpiresAt) ? ['pickup', 'deliver'] : ['claim', 'pickup', 'deliver'];
          for (const step of steps.slice(0, o.kind === 'pickup' ? steps.indexOf('pickup') + 1 : steps.length)) {
            await run({ ...sub, action: step, requestId: `${o.requestId}-${step[0]}` } as Operation);
          }
          results.push({ requestId: o.requestId, outcome: 'reconciled', detail: 'Your claim had expired offline, but nobody else took the bundle, so your ' + o.kind + ' was recorded.' });
        } else {
          results.push({ requestId: o.requestId, outcome: 'rejected', detail: b?.volunteerId && b.volunteerId !== o.volunteerId ? 'Another volunteer has this bundle now. Tell the coordinator.' : err });
        }
      }
    }
    trace.outcome = `Synced ${results.length} offline tap${results.length === 1 ? '' : 's'} in clock order`;
    return { results, state: (await current(base)).state };
  }

  /** Reads one message, whether straight from the webhook or from the queue. */
  async function takeIn(op: IncomingMessage & { sandbox?: string; tenant?: string }, trace: Trace) {
    const state = (await current(op)).state;
    const read = op.channel === 'whatsapp' ? await readWhatsApp(state, op.text, options.parseCheckin) : readIvr(state, op.text);
    const reply = 'reply' in read ? read.reply : read.say;
    if (!read.ok) return { accepted: false, reply };
    const c = read.checkin;
    // The plan and the journal keep a masked copy; the original waits sealed until a coordinator answers.
    const sealed = op.channel === 'whatsapp' ? await more.seal(op, op.messageId, op.text) : undefined;
    await run({
      action: 'inbox-add', sandbox: op.sandbox, tenant: op.tenant, requestId: op.messageId,
      item: { channel: op.channel, from: op.from, shelterId: c.shelter.id, text: redact(c.text), people: c.people, kind: c.kind, summary: c.summary, source: c.source, ...(sealed && { sealed }) },
    });
    trace.outcome = `${op.channel === 'ivr' ? 'Phone line' : 'WhatsApp'} check-in queued for a coordinator`;
    return { accepted: true, reply, shelterId: c.shelter.id };
  }

  /** The public status page: is each city readable, is its plan up to date, is its forecast fresh? */
  async function status(op: { sandbox?: string; tenant?: string; only?: string }): Promise<StatusView> {
    const now = Date.parse(clock());
    const ids = op.only ? [op.only] : options.cell?.tenants ?? [op.tenant ?? DEFAULT_TENANT];
    const cities = await Promise.all(ids.map(async (id): Promise<StatusView['cities'][number]> => {
      const base = { id, name: tenantInfo(id)?.city ?? id };
      try {
        const snap = await current({ sandbox: op.sandbox, tenant: id });
        const oldest = (snap.journal ?? []).find(e => (e.id ?? '') > (snap.through ?? '') && e.id && needsPlan(e));
        const planLag = oldest ? Math.max(0, Math.round((now - Date.parse(oldest.at)) / 1000)) : 0;
        const forecastAge = Math.round((now - Date.parse(snap.state.forecast.fetchedAt)) / 60_000);
        return { ...base, checks: [
          { name: 'Claims and deliveries', ok: true, detail: 'Working' },
          { name: 'Planning', ok: planLag < 60, detail: planLag ? `Newest change waiting ${planLag} s` : 'Up to date' },
          { name: 'Weather', ok: snap.state.forecast.source !== 'fallback' && (snap.state.forecast.source === 'demo' || forecastAge < 180),
            detail: snap.state.forecast.source === 'fallback' ? 'Forecast service unreachable; using a typical night' : `Updated ${forecastAge} min ago` },
        ] };
      } catch (e) {
        console.error('Status check failed:', e);
        return { ...base, checks: [{ name: 'Claims and deliveries', ok: false, detail: 'Not responding' }] };
      }
    }));
    const bad = cities.flatMap(c => c.checks.filter(x => !x.ok));
    const down = bad.some(x => x.name === 'Claims and deliveries');
    return { at: clock(), cell: options.cell?.id ?? 'local', region: options.cell?.region ?? 'local', overall: down ? 'down' : bad.length ? 'degraded' : 'ok', cities };
  }

  /** Every answer is trimmed to what the caller's role needs (privacy.ts). */
  const runAll = async (op: Operation | PlatformOp, trace: Trace = { attempts: 0, conflicts: 0, outcome: '' }): Promise<Result | unknown> => {
    const answer = await handleOp(op, trace);
    const names = op.action === 'events' && op.actor?.role === 'viewer' ? (await current(op)).state.volunteers : [];
    return minimiseAnswer(answer, op.actor, names);
  };
  return Object.assign(runAll, { announce: more.announce, flags: more.flags });

  async function handleOp(op: Operation | PlatformOp, trace: Trace): Promise<Result | unknown> {
    trace.action = op.action;
    // A request for a city that lives in another cell is refused, never served from the wrong table.
    if (options.cell && !options.cell.tenants.includes(op.tenant ?? DEFAULT_TENANT) && op.action !== 'status' && op.action !== 'tenants') fail('WRONG_CELL', 421);
    const roles = READERS[op.action];
    if (roles && op.actor && !roles.includes(op.actor.role)) fail('FORBIDDEN', 403);
    switch (op.action) {
      case 'tenants':
        return TENANT_IDS.map(id => tenantInfo(id));
      case 'events': {
        const snap = await current(op);
        trace.outcome = 'Read the journal and projected the read models';
        return project(await wholeJournal(snap), snap.state, op.tenant ?? DEFAULT_TENANT);
      }
      case 'replay': {
        const snap = await current(op);
        const journal = await wholeJournal(snap);
        if (!journal.length) fail('NO_JOURNAL', 404);
        trace.outcome = `Replayed ${journal.filter(e => e.seq <= op.seq).length} journal entries`;
        return replay(journal, op.seq);
      }
      case 'whatif': {
        const { action: _a, sandbox: _s, tenant: _t, actor: _ac, ...req } = op;
        trace.outcome = 'What-if planned on a copy; the live plan is unchanged';
        return whatIf((await current(op)).state, req);
      }
      case 'insights':
        trace.outcome = 'Demand model fitted on the data-lake sample';
        return insights((await current(op)).state);
      case 'tours': {
        const snap = await current(op);
        const plan = await toursOf(snap.state, snap.pk, op.start);
        trace.outcome = `${plan.tours.filter(x => x.stops.length).length} routes planned with ${plan.source === 'amazon-location' ? 'the Amazon Location route matrix' : 'straight-line distances'}`;
        // A volunteer sees their own route, not where the others will be.
        const only = op.actor?.role === 'volunteer' ? op.actor.userId ?? op.volunteerId : op.volunteerId;
        return only || op.actor?.role === 'volunteer' ? { ...plan, tours: plan.tours.filter(x => x.volunteerId === only) } : plan;
      }
      case 'open-shelters':
        trace.outcome = 'Open data (CC BY 4.0)';
        return { license: 'CC BY 4.0', source: 'WarmRoute', tenant: tenantInfo(op.tenant), shelters: openShelters((await current(op)).state) };
      case 'open-csv':
        return { __raw: true, contentType: 'text/csv; charset=utf-8', body: openCsv((await current(op)).state) } satisfies RawResult;
      case 'sync':
        return sync(op, trace);
      case 'whatsapp':
      case 'ivr': {
        if (!(await verify(options.integrationSecret, op.raw, op.signature))) fail('BAD_SIGNATURE', 401);
        const message: IncomingMessage = {
          channel: op.action, from: maskPhone(op.from), text: op.action === 'whatsapp' ? op.text : op.digits,
          messageId: `${op.action}-${(await sha256(op.from + op.raw)).slice(0, 24)}`,
        };
        if (!options.enqueue) return takeIn({ ...message, sandbox: op.sandbox, tenant: op.tenant }, trace);
        // Answer at once from the keyword rules (the caller is waiting); the worker does the careful reading.
        const { state } = await current(op);
        const quick = op.action === 'whatsapp' ? await readWhatsApp(state, op.text, rulesParser) : readIvr(state, op.digits);
        if (!quick.ok) return { accepted: false, reply: 'reply' in quick ? quick.reply : quick.say };
        await options.enqueue({ ...message, sandbox: op.sandbox, tenant: op.tenant });
        trace.outcome = 'Check-in accepted and placed in the Amazon SQS queue';
        return { accepted: true, queued: true, shelterId: quick.checkin.shelter.id,
          reply: 'say' in quick ? quick.say : `Thank you. We have your message for ${quick.checkin.shelter.name}. A coordinator will confirm it shortly. / धन्यवाद, समन्वयक जल्द पुष्टि करेंगे।` };
      }
      case 'ingest':
        return takeIn(op, trace);
      case 'status':
        trace.outcome = 'Public status';
        return status(op);
      case 'checkin': {
        const read = await run(op, trace) as CheckinProposal;
        // Reading changes nothing, but what a model understood is kept for the record. The message is not.
        if (read.source === 'bedrock') {
          await run({ sandbox: op.sandbox, tenant: op.tenant, action: 'note', kind: 'ai-read', summary: 'A check-in was read by AI',
            about: { shelterId: read.shelterId, source: read.source, result: read.summary, by: op.actor?.role ?? 'coordinator' } });
        }
        return read;
      }
      case 'inbox-resolve': {
        const item = (await current(op)).state.inbox?.find(x => x.id === op.target);
        const state = await run(op, trace);
        await more.forgetMessage(op, item);
        return state;
      }
      default:
        return op.action in EXTRA_READERS || op.action === 'briefing-write' ? more.handle(op as ExtraOp, trace) : run(op as Operation, trace);
    }
  }
}

