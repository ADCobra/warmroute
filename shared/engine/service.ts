import { ITEMS, type Actor, type InboxItem, type JournalEntry, type NightPlan, type OptimiserVersion, type Role, type Bundle, type CheckinProposal, type ClaimConflict, type Item, type People, type PhotoUpload, type PhotoView, type RouteInfo, type ShelterKind, type State } from '../contract';
import { distanceKm } from './allocate';
import { logEvent as log, newLowStock, replan, sendAlerts, shelterName, track } from './planner';
import { needsPlan } from './entities';
export { newLowStock };
import { rulesParser, summarize, validPeople } from './checkin';
import { cityCentre, DEFAULT_TENANT, seed, tenantInfo } from './seed';
import { compareHlc } from './hlc';
import { weather } from './weather';
import { straightLine } from './routes';
import { coverageAsIs } from './metrics';
import { basisOf } from './nightplan';
import type { CheckinParser, FailedEvent, Guard, Notifier, PhotoStore, RoutePlanner, Snapshot, Store, Trace } from './types';

/*
 * The WarmRoute engine. The same code runs in AWS Lambda (with DynamoDB) and in the
 * browser demo (with localStorage), so both always behave the same way.
 */

export class ApiFailure extends Error {
  readonly status: number;
  readonly body: ClaimConflict | { error: string };
  constructor(status: number, body: ClaimConflict | { error: string }) {
    super(body.error);
    this.status = status;
    this.body = body;
  }
}

function fail(error: string, status = 400): never {
  throw new ApiFailure(status, { error });
}

/** An optional idempotency key: absent, or a valid id. */
function optionalId(value: unknown) {
  return value === undefined ? {} : { requestId: id(value) };
}

function id(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) fail('INVALID_ID');
  return value;
}

const CLAIM_MINUTES = 15;
const MAX_HOLD_MINUTES = 120;
const SANDBOX_DAYS = 3;
const PHOTO_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/**
 * Every write takes an idempotency key (`requestId` in the body, or the Idempotency-Key header).
 * Claims, deliveries, donations and check-ins require one; the other writes accept one. A repeated key
 * returns the saved response of the first call instead of applying the change again.
 */
export type Operation = { sandbox?: string; tenant?: string; actor?: Actor } & (
  | { action: 'state' | 'tick' }
  | { action: 'reset'; requestId?: string }
  | { action: 'forecast'; minTempC: number; requestId?: string }
  | { action: 'forecast-check'; minTempC?: number; requestId?: string }
  | { action: 'donation'; target: string; item: Item; quantity: number; requestId: string }
  | { action: 'claim'; target: string; volunteerId: string; requestId: string; holdMinutes?: number }
  | { action: 'deliver'; target: string; volunteerId: string; requestId: string }
  | { action: 'pickup' | 'release'; target: string; volunteerId: string; requestId?: string }
  | { action: 'checkin'; target: string; text: string }
  | { action: 'headcount'; target: string; people: People; kind: ShelterKind; requestId: string; hlc?: string }
  | { action: 'inbox-add'; item: Omit<InboxItem, 'id' | 'at' | 'status'>; requestId: string }
  | { action: 'inbox-resolve'; target: string; decision: 'confirm' | 'dismiss'; requestId: string }
  /** Only the platform layer sends these three: no URL leads to them. */
  | { action: 'briefing-save'; plan: NightPlan }
  | { action: 'note'; kind: string; summary: string; about: Record<string, unknown> }
  | { action: 'briefing-resolve'; target: string; decision: 'confirm' | 'dismiss'; requestId: string }
  | { action: 'forget'; volunteerId: string; requestId: string }
  | { action: 'route'; pointId: string; shelterId: string }
  | { action: 'photo-upload'; target: string; volunteerId: string; contentType: string }
  | { action: 'photo'; target: string; volunteerId: string; key: string; requestId?: string }
  | { action: 'photo-view'; target: string }
);

export type Result = State | Bundle | CheckinProposal | RouteInfo | PhotoUpload | PhotoView;

/**
 * Sandbox ids are short lowercase tokens chosen by the browser. Each tenant (an NGO network in one
 * city) has its own partition-key prefix, so one tenant can never read or write another's items.
 */
export function sandboxKey(raw: string | undefined, tenant?: string) {
  const t = tenant ?? DEFAULT_TENANT;
  if (!tenantInfo(t)) fail('UNKNOWN_TENANT', 403);
  const prefix = t === DEFAULT_TENANT ? '' : `t#${t}#`;
  if (!raw || raw === 'live') return prefix + 'live';
  if (!/^[a-z0-9-]{3,32}$/.test(raw)) fail('INVALID_SANDBOX');
  return prefix + 'sbx#' + raw;
}

/** What each role may do. Coordinators may do everything. Checked before any read or write. */
const ALLOWED: Record<Exclude<Role, 'coordinator'>, string[]> = {
  volunteer: ['state', 'tick', 'claim', 'pickup', 'deliver', 'release', 'route', 'photo-upload', 'photo', 'photo-view', 'forget'],
  shelter: ['state', 'tick', 'checkin', 'headcount', 'route', 'photo-view'],
  viewer: ['state', 'tick', 'route', 'photo-view'],
};
export function authorize(actor: Actor | undefined, action: string, volunteerId?: string) {
  if (!actor || actor.role === 'coordinator') return;
  if (!ALLOWED[actor.role]?.includes(action)) fail('FORBIDDEN', 403);
  // A volunteer acts only as themselves.
  if (actor.role === 'volunteer' && volunteerId && actor.userId && actor.userId !== volunteerId) fail('FORBIDDEN', 403);
}

const MAX_JOURNAL = 400;

export function route(method: string, path: string, body: Record<string, unknown>): Operation {
  if (method === 'GET' && path === '/state') return { action: 'state' };
  if (method !== 'POST') fail('NOT_FOUND', 404);
  if (path === '/demo/reset') return { action: 'reset', ...optionalId(body.requestId) };
  if (path === '/demo/forecast-check') {
    const { minTempC } = body;
    if (minTempC === undefined) return { action: 'forecast-check', ...optionalId(body.requestId) };
    if (typeof minTempC !== 'number' || !Number.isFinite(minTempC) || Math.abs(minTempC) > 100) fail('INVALID_TEMPERATURE');
    return { action: 'forecast-check', minTempC, ...optionalId(body.requestId) };
  }
  if (path === '/routes') return { action: 'route', pointId: id(body.pointId), shelterId: id(body.shelterId) };
  const photo = path.match(/^\/bundles\/([^/]+)\/(photo-upload|photo|photo-view)$/);
  if (photo) {
    const [, target, kind] = photo;
    if (kind === 'photo-view') return { action: 'photo-view', target };
    const volunteerId = id(body.volunteerId);
    if (kind === 'photo') {
      if (typeof body.key !== 'string' || !/^photos\/[a-z0-9-]{3,32}\/[A-Za-z0-9-]+\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(body.key)) fail('INVALID_PHOTO_KEY');
      return { action: 'photo', target, volunteerId, key: body.key, ...optionalId(body.requestId) };
    }
    if (typeof body.contentType !== 'string' || !PHOTO_TYPES[body.contentType]) fail('INVALID_CONTENT_TYPE');
    return { action: 'photo-upload', target, volunteerId, contentType: body.contentType };
  }
  if (path === '/demo/forecast') {
    const minTempC = body.minTempC;
    if (typeof minTempC !== 'number' || !Number.isFinite(minTempC) || Math.abs(minTempC) > 100) fail('INVALID_TEMPERATURE');
    return { action: 'forecast', minTempC, ...optionalId(body.requestId) };
  }
  const shelter = path.match(/^\/shelters\/([^/]+)\/(external-donation|checkin|headcount)$/);
  if (shelter) {
    const [, target, kind] = shelter;
    if (kind === 'checkin') {
      if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 500) fail('INVALID_CHECKIN');
      return { action: 'checkin', target, text: body.text };
    }
    if (kind === 'headcount') {
      const people = validPeople(body.people);
      if (!people || (body.kind !== 'indoor' && body.kind !== 'outdoor')) fail('INVALID_HEADCOUNT');
      if (body.hlc !== undefined && (typeof body.hlc !== 'string' || !/^\d{13}:\d{4}:[a-z0-9-]{1,40}$/.test(body.hlc))) fail('INVALID_CLOCK');
      return { action: 'headcount', target, people, kind: body.kind, requestId: id(body.requestId), ...(body.hlc ? { hlc: body.hlc as string } : {}) };
    }
    const { item, quantity } = body;
    if (!ITEMS.includes(item as Item) || typeof quantity !== 'number' ||
        !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000) fail('INVALID_DONATION');
    return { action: 'donation', target, item: item as Item, quantity, requestId: id(body.requestId) };
  }
  const inbox = path.match(/^\/inbox\/([^/]+)\/(confirm|dismiss)$/);
  if (inbox) return { action: 'inbox-resolve', target: inbox[1], decision: inbox[2] as 'confirm' | 'dismiss', requestId: id(body.requestId) };
  const brief = path.match(/^\/briefing\/([^/]+)\/(confirm|dismiss)$/);
  if (brief) return { action: 'briefing-resolve', target: brief[1], decision: brief[2] as 'confirm' | 'dismiss', requestId: id(body.requestId) };
  const forget = path.match(/^\/volunteers\/([^/]+)\/forget$/);
  if (forget) return { action: 'forget', volunteerId: forget[1], requestId: id(body.requestId) };
  const match = path.match(/^\/bundles\/([^/]+)\/(claim|pickup|release|deliver)$/);
  if (!match) fail('NOT_FOUND', 404);
  const [, target, action] = match;
  const volunteerId = id(body.volunteerId);
  if (action === 'pickup' || action === 'release') return { action, target, volunteerId, ...optionalId(body.requestId) };
  const requestId = id(body.requestId);
  if (action === 'deliver') return { action, target, volunteerId, requestId };
  const { holdMinutes } = body;
  if (holdMinutes === undefined) return { action: 'claim', target, volunteerId, requestId };
  if (typeof holdMinutes !== 'number' || !Number.isInteger(holdMinutes) || holdMinutes < CLAIM_MINUTES || holdMinutes > MAX_HOLD_MINUTES) fail('INVALID_HOLD');
  return { action: 'claim', target, volunteerId, requestId, holdMinutes };
}

function expired(b: Bundle, now: string) {
  return b.status === 'claimed' && !!b.claimExpiresAt && b.claimExpiresAt <= now;
}

function release(b: Bundle) {
  b.status = 'available';
  delete b.volunteerId;
  delete b.claimExpiresAt;
}

const label = (b: Bundle) => `${b.id} (${b.quantity} ${b.item}s)`;

function staleForecast(s: State, at: string) {
  return s.forecast.source !== 'demo' && Date.parse(at) - Date.parse(s.forecast.fetchedAt) >= 3600000;
}

/** Applies a bundle action to the draft state. Returns the bundle's index and a sentence for the plan summary. */
type BundleOp = Extract<Operation, { action: 'claim' | 'deliver' | 'pickup' | 'release' }>;

function updateBundle(s: State, op: BundleOp, at: string) {
  const index = s.bundles.findIndex(b => b.id === op.target);
  const b = s.bundles[index];
  const v = s.volunteers.find(v => v.id === op.volunteerId);
  if (!b) fail('BUNDLE_NOT_FOUND', 404);
  if (!v || v.left) fail('UNKNOWN_VOLUNTEER');
  let trigger: string;
  if (op.action === 'claim') {
    if (b.status !== 'available' && !expired(b, at)) {
      const km = (x: Bundle) => distanceKm(v, s.points.find(p => p.id === x.pointId)!);
      const alt = s.bundles.filter(x => x.id !== b.id && x.shelterId && (x.status === 'available' || expired(x, at)))
        .sort((a, b) => km(a) - km(b))[0];
      throw new ApiFailure(409, { error: 'ALREADY_CLAIMED', ...(alt && { alternativeBundleId: alt.id }) });
    }
    if (!b.shelterId) fail('NO_UNMET_NEED');
    b.status = 'claimed';
    b.volunteerId = v.id;
    const hold = op.holdMinutes ?? CLAIM_MINUTES;
    b.claimExpiresAt = new Date(Date.parse(at) + hold * 60_000).toISOString();
    trigger = `${v.name} claimed ${b.id}`;
    log(s, at, 'claim', `${v.name} claimed ${label(b)} for ${shelterName(s, b.shelterId)}. Pick-up window: ${hold} minutes.`);
  } else {
    if (b.volunteerId !== v.id || expired(b, at)) fail('NOT_OWNER_OR_EXPIRED');
    if (op.action === 'pickup') {
      if (b.status !== 'claimed' || !b.shelterId) fail('NOT_ASSIGNED');
      b.status = 'in_transit';
      delete b.claimExpiresAt;
      trigger = `${v.name} picked up ${b.id}`;
      log(s, at, 'claim', `${v.name} picked up ${label(b)}, heading to ${shelterName(s, b.shelterId)}.`);
    } else if (op.action === 'deliver') {
      if (b.status !== 'in_transit') fail('NOT_IN_TRANSIT');
      b.status = 'delivered';
      trigger = `${v.name} delivered ${b.id}`;
      log(s, at, 'delivery', `${v.name} delivered ${b.quantity} ${b.item}s to ${shelterName(s, b.shelterId)}.`);
    } else {
      if (b.status !== 'claimed' && b.status !== 'in_transit') fail('CANNOT_RELEASE');
      const midRoute = b.status === 'in_transit';
      release(b);
      trigger = `${v.name} cancelled ${b.id}${midRoute ? ' mid-route' : ''}`;
      log(s, at, 'cancel', `${v.name} cancelled ${label(b)}${midRoute ? ' mid-route; it goes back to its pick-up point' : ''}. It is open for another volunteer.`);
    }
  }
  b.version++;
  track(b, at, b.status);
  return { index, trigger };
}

export interface ServiceOptions {
  clock?: () => string;
  fetchWeather?: typeof weather;
  parseCheckin?: CheckinParser;
  /** Pause between optimistic-concurrency retries. */
  wait?: (ms: number) => Promise<void>;
  /** Sends low-stock alerts (Amazon SNS). Without it alerts only appear in the app. */
  notifier?: Notifier;
  /** Road routes (Amazon Location Service). Defaults to a straight-line estimate. */
  planRoute?: RoutePlanner;
  /** Delivery photos (Amazon S3). */
  photos?: PhotoStore;
  /** Where failed side effects go (an Amazon SQS dead-letter queue), so nothing is silently lost. */
  deadLetter?: (event: FailedEvent) => Promise<void>;
  /**
   * 'inline' (default, the browser demo): every request re-plans before it answers.
   * 'async' (AWS): the request only records the change, and the optimiser re-plans seconds later (planner.ts).
   */
  planning?: 'inline' | 'async';
  /** Inline planning only: which optimiser version this hour belongs to, when an experiment is running. */
  experiment?: (pk: string, at: string) => Promise<OptimiserVersion | undefined>;
}

const cityOf = (s: State) => s.tenant?.city ?? tenantInfo(DEFAULT_TENANT)!.city;

/** Actions that need nothing but their own bundle, so the store can skip reading the whole city. */
const ONE_BUNDLE = ['claim', 'pickup', 'deliver', 'release', 'photo'];

/** The sweep runs every minute in winter and every hour otherwise; after this long a read stops waiting for it. */
const LATE_MS = 2 * 60_000;

const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const uuid = () => globalThis.crypto.randomUUID();

export function service(store: Store, options: ServiceOptions = {}) {
  const clock = options.clock ?? (() => new Date().toISOString());
  const fetchWeather = options.fetchWeather ?? weather;
  const parseCheckin = options.parseCheckin ?? rulesParser;
  const wait = options.wait ?? pause;
  const planRoute = options.planRoute ?? straightLine;
  const channel = options.notifier?.channel ?? 'mock';
  const later = options.planning === 'async';

  return async function run(op: Operation, trace: Trace = { attempts: 0, conflicts: 0, outcome: '' }): Promise<Result> {
    const pk = sandboxKey(op.sandbox, op.tenant);
    trace.action = op.action;
    authorize(op.actor, op.action, 'volunteerId' in op ? op.volunteerId : undefined);
    const isLive = pk === 'live' || pk.endsWith('#live');
    const ttl = isLive ? undefined : Math.floor(Date.now() / 1000) + SANDBOX_DAYS * 86400;
    // Photo keys: 'live', the sandbox id (Ranchi, unchanged), or the full key for other tenants.
    const scope = pk === 'live' ? 'live' : pk.startsWith('sbx#') ? pk.slice(4) : pk.replace(/#/g, '-');
    const { sandbox: _ignored, actor: _actor, tenant: _tenant, ...body } = op;
    const fingerprint = JSON.stringify(body);
    let focus = later && ONE_BUNDLE.includes(op.action) && 'target' in op ? { bundleId: op.target } : undefined;
    for (let attempt = 0; attempt < 8; attempt++) {
      trace.attempts = attempt + 1;
      if (attempt) await wait(Math.random() * Math.min(200, 10 * 2 ** attempt));
      const prev = await store.read(pk, focus);
      const at = clock();
      if (!prev || op.action === 'reset') {
        // A reset's key is not tied to a generation, because the reset itself starts a new one.
        const resetKey = op.action === 'reset' && op.requestId ? `${pk}#reset#${op.requestId}` : '';
        if (resetKey) {
          const saved = await store.receipt(resetKey, pk);
          if (saved) {
            if (saved.fingerprint !== fingerprint) fail('REQUEST_ID_REUSED');
            trace.outcome = 'Duplicate request: returned the saved result (idempotent)';
            return saved.result ?? prev!.state;
          }
        }
        const forecast = await fetchWeather(at, undefined, cityCentre(op.tenant));
        const state = seed(forecast, at, op.tenant);
        const genesis: JournalEntry = { seq: 0, at, action: 'genesis', summary: 'Demo started',
          data: { forecast, tenant: op.tenant ?? DEFAULT_TENANT, sandbox: op.sandbox ?? 'live', channel, ...(later && { planning: 'async' }) },
          ...(later && { log: state.events }) };
        if (!later) state.journalSeq = 0;
        const next: Snapshot = { pk, generation: uuid(), revision: uuid(), state, journal: [genesis], planned: state.statuses, ...(ttl && { ttl }) };
        const receipt = resetKey ? { pk: resetKey, fingerprint, result: later ? null : state, ...(ttl && { ttl }) } : undefined;
        if (!await store.save(prev, next, receipt)) { trace.conflicts++; continue; }
        trace.outcome = prev ? 'Demo reset: new generation written' : 'New demo created';
        if (op.action === 'reset' || op.action === 'state' || op.action === 'tick') return state;
        continue;
      }
      let action = op.action;
      if (action === 'state') {
        // Release expired claims and refresh the forecast on read, so private sandboxes
        // behave like the shared demo that the scheduled sweep looks after.
        // On AWS the every-minute sweep does this for the shared demo, so reading never writes.
        // Outside winter the sweep is hourly, so a read frees a claim that lapsed minutes ago.
        const late = new Date(Date.parse(at) - LATE_MS).toISOString();
        if ((later && isLive && !prev.state.bundles.some(b => expired(b, late))) || (!prev.state.bundles.some(b => expired(b, at)) && !staleForecast(prev.state, at))) {
          trace.outcome = 'Read (strongly consistent)';
          return prev.state;
        }
        action = 'tick';
      }
      if (op.action === 'checkin') {
        const shelter = prev.state.shelters.find(x => x.id === op.target);
        if (!shelter) fail('SHELTER_NOT_FOUND', 404);
        const read = await parseCheckin(op.text, shelter);
        trace.outcome = read.source === 'bedrock' ? 'Read by Claude on Amazon Bedrock' : 'Read by the built-in keyword parser';
        return { shelterId: shelter.id, ...read };
      }
      if (op.action === 'route') {
        const point = prev.state.points.find(x => x.id === op.pointId);
        const shelter = prev.state.shelters.find(x => x.id === op.shelterId);
        if (!point || !shelter) fail('ROUTE_NOT_FOUND', 404);
        const r = await planRoute(point, shelter);
        trace.outcome = r.source === 'amazon-location' ? 'Road route from Amazon Location Service' : 'Straight-line estimate (no road routing)';
        return { pointId: point.id, shelterId: shelter.id, ...r };
      }
      if (op.action === 'photo-upload' || op.action === 'photo-view') {
        if (!options.photos) fail('PHOTOS_UNAVAILABLE', 501);
        const b = prev.state.bundles.find(x => x.id === op.target);
        if (!b) fail('BUNDLE_NOT_FOUND', 404);
        if (op.action === 'photo-view') {
          if (!b.photo) fail('NO_PHOTO', 404);
          trace.outcome = 'Presigned Amazon S3 GET URL (expires in 10 minutes)';
          return { key: b.photo.key, url: await options.photos.viewUrl(b.photo.key) };
        }
        if (b.volunteerId !== op.volunteerId || (b.status !== 'in_transit' && b.status !== 'delivered')) fail('NOT_OWNER_OR_NOT_DELIVERING');
        const key = `photos/${scope}/${b.id}/${uuid()}.${PHOTO_TYPES[op.contentType]}`;
        trace.outcome = 'Presigned Amazon S3 PUT URL (expires in 5 minutes)';
        return { key, uploadUrl: await options.photos.uploadUrl(key, op.contentType) };
      }
      const requestId = 'requestId' in op ? op.requestId : undefined;
      const key = requestId ? `${prev.generation}#${op.action}#${requestId}` : '';
      if (key) {
        const saved = await store.receipt(key, pk);
        if (saved) {
          if (saved.fingerprint !== fingerprint) fail('REQUEST_ID_REUSED');
          trace.outcome = 'Duplicate request: returned the saved result (idempotent)';
          return saved.result ?? prev.state;
        }
      }
      const s = structuredClone(prev.state);
      if (later) s.events = []; // each journal entry keeps its own log lines
      let guard: Guard | undefined;
      let index = -1;
      let trigger = '';
      if (op.action === 'claim' || op.action === 'deliver' || op.action === 'pickup' || op.action === 'release') {
        try {
          ({ index, trigger } = updateBundle(s, op, at));
        } catch (e) {
          // Refused (say, someone else has it): read the whole city to suggest another bundle.
          if (!prev.focus || !(e instanceof ApiFailure) || e.body.error !== 'ALREADY_CLAIMED') throw e;
          focus = undefined;
          continue;
        }
        if (op.action === 'claim' || op.action === 'pickup') guard = { action: op.action, at, index };
      } else if (op.action === 'photo') {
        index = s.bundles.findIndex(b => b.id === op.target);
        const b = s.bundles[index];
        if (!b) fail('BUNDLE_NOT_FOUND', 404);
        const prefix = `photos/${scope}/${b.id}/`;
        if (!op.key.startsWith(prefix)) fail('INVALID_PHOTO_KEY');
        if (b.volunteerId !== op.volunteerId || b.status !== 'delivered') fail('NOT_OWNER_OR_NOT_DELIVERED');
        b.photo = { key: op.key, at, volunteerId: op.volunteerId };
        b.version++;
        const v = s.volunteers.find(x => x.id === op.volunteerId);
        log(s, at, 'photo', `${v?.name ?? 'A volunteer'} added a delivery photo for ${b.id} at ${shelterName(s, b.shelterId)}.`);
      } else if (op.action === 'donation') {
        const shelter = s.shelters.find(x => x.id === op.target);
        if (!shelter) fail('SHELTER_NOT_FOUND', 404);
        shelter.receivedExternal[op.item] += op.quantity;
        if (!Number.isSafeInteger(shelter.receivedExternal[op.item])) fail('INVALID_DONATION');
        trigger = `Outside donation of ${op.quantity} ${op.item}s to ${shelter.name}`;
        log(s, at, 'donation', `${shelter.name} received ${op.quantity} ${op.item}s from another group.`);
      } else if (op.action === 'headcount') {
        const shelter = s.shelters.find(x => x.id === op.target);
        if (!shelter) fail('SHELTER_NOT_FOUND', 404);
        // Last writer wins by hybrid logical clock: an older check-in replayed from an offline phone
        // never overwrites a newer one, whatever order they arrive in.
        if (op.hlc && shelter.headcountClock && compareHlc(op.hlc, shelter.headcountClock) <= 0) {
          trace.outcome = 'Ignored: a newer check-in for this shelter was already applied (last-writer-wins)';
          return prev.state;
        }
        if (op.hlc) shelter.headcountClock = op.hlc;
        shelter.people = op.people;
        shelter.kind = op.kind;
        trigger = `Check-in from ${shelter.name}`;
        log(s, at, 'checkin', `${shelter.name} checked in: ${summarize(op.people, op.kind)}`);
      } else if (op.action === 'inbox-add') {
        const shelter = s.shelters.find(x => x.id === op.item.shelterId);
        if (!shelter) fail('SHELTER_NOT_FOUND', 404);
        const item: InboxItem = { ...op.item, id: `in-${uuid().slice(0, 8)}`, at, status: 'pending' };
        s.inbox = [item, ...(s.inbox ?? [])].slice(0, 20);
        log(s, at, 'inbox', `${op.item.channel === 'ivr' ? 'Phone line' : 'WhatsApp'} check-in from ${shelter.name}: ${op.item.summary} Waiting for a coordinator.`);
        trigger = `${op.item.channel === 'ivr' ? 'Phone' : 'WhatsApp'} check-in from ${shelter.name} (waiting)`;
      } else if (op.action === 'inbox-resolve') {
        const item = s.inbox?.find(x => x.id === op.target);
        if (!item) fail('INBOX_ITEM_NOT_FOUND', 404);
        if (item.status !== 'pending') fail('ALREADY_RESOLVED', 409);
        const shelter = s.shelters.find(x => x.id === item.shelterId)!;
        item.status = op.decision === 'confirm' ? 'confirmed' : 'dismissed';
        if (op.decision === 'confirm') {
          shelter.people = item.people;
          shelter.kind = item.kind;
          trigger = `Check-in from ${shelter.name}`;
          log(s, at, 'checkin', `${shelter.name} checked in by ${item.channel === 'ivr' ? 'phone' : 'WhatsApp'}: ${item.summary}`);
        } else log(s, at, 'inbox', `A ${item.channel === 'ivr' ? 'phone' : 'WhatsApp'} check-in from ${shelter.name} was dismissed.`);
      } else if (op.action === 'briefing-save') {
        const now = s.nightPlan;
        // A slow draft never replaces a newer one.
        if (now && now.id !== op.plan.id && now.at > op.plan.at) return prev.state;
        s.nightPlan = op.plan;
        trigger = op.plan.status === 'drafting' ? 'Night plan requested' : `Night plan drafted ${op.plan.source === 'bedrock' ? 'by AI' : 'by rules'}`;
        if (op.plan.status === 'draft') log(s, at, 'info', 'A plan for tonight is drafted and waiting for a coordinator.');
      } else if (op.action === 'briefing-resolve') {
        const plan = s.nightPlan;
        if (!plan || plan.id !== op.target) fail('PLAN_NOT_FOUND', 404);
        if (plan.status !== 'draft') fail('ALREADY_RESOLVED', 409);
        if (op.decision === 'confirm' && plan.basis !== basisOf(s)) fail('PLAN_OUT_OF_DATE', 409);
        plan.status = op.decision === 'confirm' ? 'approved' : 'rejected';
        plan.decidedAt = at;
        plan.decidedBy = op.actor ? op.actor.userId ?? op.actor.role : 'coordinator';
        trigger = `Night plan ${plan.status}`;
        log(s, at, 'info', `A coordinator ${plan.status} the plan for tonight.`);
      } else if (op.action === 'forget') {
        const v = s.volunteers.find(x => x.id === op.volunteerId);
        if (!v || v.left) fail('VOLUNTEER_NOT_FOUND', 404);
        if (s.bundles.some(b => b.volunteerId === v.id && (b.status === 'claimed' || b.status === 'in_transit'))) fail('HAS_BUNDLES', 409);
        const name = new RegExp(`\\b${v.name.replace(/[^\p{L}\p{N} ]/gu, '.')}\\b`, 'gu');
        s.volunteers = s.volunteers.map(x => (x.id === v.id ? { id: v.id, name: 'Former volunteer', lat: s.points[0].lat, lng: s.points[0].lng, left: true } : x));
        s.events = s.events.map(e => ({ ...e, text: e.text.replace(name, 'A former volunteer') }));
        trigger = 'A volunteer’s details were erased';
        log(s, at, 'info', 'A volunteer’s name and location were erased at their request.');
      } else if (op.action === 'note') {
        trigger = op.summary;
      } else if (op.action === 'forecast-check') {
        // The evening EventBridge schedule (4, 7 and 10 PM IST) runs this so the plan is ready before nightfall.
        const before = s.forecast.minTempC;
        s.forecast = op.minTempC === undefined ? await fetchWeather(at, undefined, cityCentre(op.tenant)) : { minTempC: op.minTempC, fetchedAt: at, source: 'demo' };
        const now = s.forecast.minTempC;
        trigger = `Evening forecast check: tonight ${now} °C`;
        log(s, at, 'weather', `Scheduled forecast check: tonight's minimum in ${cityOf(s)} is ${now} °C (was ${before} °C, ${s.forecast.source}).` +
          (now < 5 ? ' Below 5 °C everyone needs 2 of each item, so the plan was updated before nightfall.' : ' The plan was checked before nightfall.'));
      } else if (op.action === 'forecast') {
        const before = s.forecast.minTempC;
        s.forecast = { minTempC: op.minTempC, fetchedAt: at, source: 'demo' };
        trigger = `Forecast changed to ${op.minTempC} °C`;
        log(s, at, 'weather', `Tonight's forecast changed from ${before} °C to ${op.minTempC} °C.` +
          (op.minTempC < 5 ? ' Below 5 °C everyone needs 2 of each item.' : ''));
      } else if (action === 'tick') {
        for (const [i, b] of s.bundles.entries()) {
          if (!expired(b, at)) continue;
          guard = { action: 'expire', at, index: i };
          const claimedAt = [...b.history ?? []].reverse().find(h => h.status === 'claimed')?.at;
          const held = claimedAt ? Math.round((Date.parse(b.claimExpiresAt!) - Date.parse(claimedAt)) / 60_000) : CLAIM_MINUTES;
          release(b);
          b.version++;
          track(b, at, 'available');
          trigger = `Claim on ${b.id} expired`;
          log(s, at, 'cancel', `Nobody picked up ${label(b)} within ${held} minutes, so it is open again.`);
        }
        if (staleForecast(s, at)) {
          s.forecast = await fetchWeather(at, undefined, cityCentre(op.tenant));
          trigger ||= 'Hourly forecast update';
          log(s, at, 'weather', `${cityOf(s)} minimum tonight: ${s.forecast.minTempC} °C (${s.forecast.source}).`);
        }
        if (!guard && s.forecast.fetchedAt === prev.state.forecast.fetchedAt) return prev.state;
      }
      let alerts: State['alerts'] = [];
      const variant = later ? undefined : await options.experiment?.(pk, at);
      let experiment;
      if (later) {
        if (!prev.focus) s.statuses = coverageAsIs(s);
      } else ({ alerts, experiment } = replan(prev.state, s, { at, trigger, channel, planned: prev.state.statuses, variant }));
      const result = index < 0 ? s : s.bundles[index];
      const receipt = key ? { pk: key, fingerprint, result: later && index < 0 ? null : result, ...(ttl && { ttl }) } : undefined;
      // Event sourcing: the command goes into the append-only journal in the same conditional write
      // as the new state, so the journal and the state can never disagree.
      let journal = prev.journal ?? [];
      const last = journal.at(-1)?.seq ?? 0;
      if (!later && (!journal.length || journal.length >= MAX_JOURNAL)) {
        journal = [{ seq: last, at: prev.state.updatedAt, action: 'snapshot', summary: 'Snapshot (older events compacted)',
          data: { state: prev.state, tenant: op.tenant ?? DEFAULT_TENANT, sandbox: op.sandbox ?? 'live', channel } }];
      }
      const { requestId: _rid, ...data } = body as Record<string, unknown>;
      if (action === 'tick' || op.action === 'forecast-check') data.forecast = s.forecast;
      const entry: JournalEntry = { seq: last + 1, at, action, data, summary: trigger || action,
        ...(requestId && { requestId }), ...(op.actor && { actor: `${op.actor.role}${op.actor.userId ? ':' + op.actor.userId : ''}` }) };
      delete entry.data.action;
      // The version must be the same on a replay. The scores count only when something that needs planning changed.
      if (experiment) entry.data.experiment = needsPlan(entry) ? experiment : { variant: experiment.variant, applied: experiment.applied };
      if (later) {
        entry.log = s.events;
        s.events = [...s.events, ...prev.state.events].slice(0, 30);
        if (!prev.focus) s.updatedAt = at;
        if (needsPlan(entry)) s.planPending = true;
      } else s.journalSeq = entry.seq;
      if (await store.save(prev, { ...prev, state: s, revision: uuid(), journal: [...journal, entry], ...(ttl && { ttl }) }, receipt, guard)) {
        trace.outcome = `${store.name}: conditional write succeeded` +
          (trace.conflicts ? ` after ${trace.conflicts} rejected stale write${trace.conflicts === 1 ? '' : 's'}` : '');
        if (needsPlan(entry) && later) trace.outcome += ' · the optimiser will re-plan this city in a few seconds';
        if (alerts.length && options.notifier) {
          const sent = await sendAlerts(alerts, s, pk, at, options.notifier, options.deadLetter);
          if (sent.sent) trace.outcome += ` · ${channel === 'sns' ? 'Amazon SNS' : 'Alert'}: published ${alerts.length} low-stock alert${alerts.length === 1 ? '' : 's'}`;
          else trace.outcome += ' · low-stock alert could not be sent' + (sent.deadLettered ? ', kept in the dead-letter queue' : '');
          if (sent.deadLettered) trace.deadLettered = 1;
        }
        if (s.planner && s.planner !== prev.state.planner) {
          trace.planner = s.planner.method;
          trace.kmSaved = s.planner.kmSaved;
        }
        return result;
      }
      trace.conflicts++;
    }
    fail('RETRY_LATER', 503);
  };
}
