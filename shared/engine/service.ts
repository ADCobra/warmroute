import { ITEMS, type Bundle, type CheckinProposal, type ClaimConflict, type EventLogEntry, type Item, type People, type ShelterKind, type State } from '../contract';
import { allocate, distanceKm } from './allocate';
import { rulesParser, summarize, validPeople } from './checkin';
import { seed } from './seed';
import { weather } from './weather';
import type { CheckinParser, Guard, Snapshot, Store, Trace } from './types';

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

function id(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) fail('INVALID_ID');
  return value;
}

const CLAIM_MINUTES = 15;
const SANDBOX_DAYS = 3;
const MAX_HISTORY = 12;

export type Operation = { sandbox?: string } & (
  | { action: 'state' | 'reset' | 'tick' }
  | { action: 'forecast'; minTempC: number }
  | { action: 'donation'; target: string; item: Item; quantity: number; requestId: string }
  | { action: 'claim' | 'deliver'; target: string; volunteerId: string; requestId: string }
  | { action: 'pickup' | 'release'; target: string; volunteerId: string }
  | { action: 'checkin'; target: string; text: string }
  | { action: 'headcount'; target: string; people: People; kind: ShelterKind; requestId: string }
);

/** Sandbox ids are short lowercase tokens chosen by the browser. */
export function sandboxKey(raw: string | undefined) {
  if (!raw || raw === 'live') return 'live';
  if (!/^[a-z0-9-]{3,32}$/.test(raw)) fail('INVALID_SANDBOX');
  return 'sbx#' + raw;
}

export function route(method: string, path: string, body: Record<string, unknown>): Operation {
  if (method === 'GET' && path === '/state') return { action: 'state' };
  if (method !== 'POST') fail('NOT_FOUND', 404);
  if (path === '/demo/reset') return { action: 'reset' };
  if (path === '/demo/forecast') {
    const minTempC = body.minTempC;
    if (typeof minTempC !== 'number' || !Number.isFinite(minTempC) || Math.abs(minTempC) > 100) fail('INVALID_TEMPERATURE');
    return { action: 'forecast', minTempC };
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
      return { action: 'headcount', target, people, kind: body.kind, requestId: id(body.requestId) };
    }
    const { item, quantity } = body;
    if (!ITEMS.includes(item as Item) || typeof quantity !== 'number' ||
        !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000) fail('INVALID_DONATION');
    return { action: 'donation', target, item: item as Item, quantity, requestId: id(body.requestId) };
  }
  const match = path.match(/^\/bundles\/([^/]+)\/(claim|pickup|release|deliver)$/);
  if (!match) fail('NOT_FOUND', 404);
  const [, target, action] = match;
  const volunteerId = id(body.volunteerId);
  if (action === 'pickup' || action === 'release') return { action, target, volunteerId };
  return { action: action as 'claim' | 'deliver', target, volunteerId, requestId: id(body.requestId) };
}

function expired(b: Bundle, now: string) {
  return b.status === 'claimed' && !!b.claimExpiresAt && b.claimExpiresAt <= now;
}

function release(b: Bundle) {
  b.status = 'available';
  delete b.volunteerId;
  delete b.claimExpiresAt;
}

function track(b: Bundle, at: string, status: NonNullable<Bundle['history']>[number]['status']) {
  b.history = [...(b.history ?? []), { at, status, shelterId: b.shelterId, volunteerId: b.volunteerId }].slice(-MAX_HISTORY);
}

function log(s: State, at: string, kind: EventLogEntry['kind'], text: string) {
  s.events = [{ at, text, kind }, ...s.events].slice(0, 30);
  s.updatedAt = at;
}

const shelterName = (s: State, id?: string) => s.shelters.find(x => x.id === id)?.name ?? 'no shelter';
const label = (b: Bundle) => `${b.id} (${b.quantity} ${b.item}s)`;

function staleForecast(s: State, at: string) {
  return s.forecast.source !== 'demo' && Date.parse(at) - Date.parse(s.forecast.fetchedAt) >= 3600000;
}

/** Applies a bundle action to the draft state. Returns the bundle's index and a sentence for the plan summary. */
function updateBundle(s: State, op: Extract<Operation, { volunteerId: string }>, at: string) {
  const index = s.bundles.findIndex(b => b.id === op.target);
  const b = s.bundles[index];
  const v = s.volunteers.find(v => v.id === op.volunteerId);
  if (!b) fail('BUNDLE_NOT_FOUND', 404);
  if (!v) fail('UNKNOWN_VOLUNTEER');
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
    b.claimExpiresAt = new Date(Date.parse(at) + CLAIM_MINUTES * 60_000).toISOString();
    trigger = `${v.name} claimed ${b.id}`;
    log(s, at, 'claim', `${v.name} claimed ${label(b)} for ${shelterName(s, b.shelterId)}. Pick-up window: ${CLAIM_MINUTES} minutes.`);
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
}

const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const uuid = () => globalThis.crypto.randomUUID();

export function service(store: Store, options: ServiceOptions = {}) {
  const clock = options.clock ?? (() => new Date().toISOString());
  const fetchWeather = options.fetchWeather ?? weather;
  const parseCheckin = options.parseCheckin ?? rulesParser;
  const wait = options.wait ?? pause;

  return async function run(op: Operation, trace: Trace = { attempts: 0, conflicts: 0, outcome: '' }): Promise<State | Bundle | CheckinProposal> {
    const pk = sandboxKey(op.sandbox);
    const ttl = pk === 'live' ? undefined : Math.floor(Date.now() / 1000) + SANDBOX_DAYS * 86400;
    const { sandbox: _ignored, ...body } = op;
    const fingerprint = JSON.stringify(body);
    for (let attempt = 0; attempt < 8; attempt++) {
      trace.attempts = attempt + 1;
      if (attempt) await wait(Math.random() * Math.min(200, 10 * 2 ** attempt));
      const prev = await store.read(pk);
      const at = clock();
      if (!prev || op.action === 'reset') {
        const state = seed(await fetchWeather(at), at);
        const next: Snapshot = { pk, generation: uuid(), revision: uuid(), state, ...(ttl && { ttl }) };
        if (!await store.save(prev, next)) { trace.conflicts++; continue; }
        trace.outcome = prev ? 'Demo reset: new generation written' : 'New demo created';
        if (op.action === 'reset' || op.action === 'state' || op.action === 'tick') return state;
        continue;
      }
      let action = op.action;
      if (action === 'state') {
        // Release expired claims and refresh the forecast on read, so private sandboxes
        // behave like the shared demo that the scheduled sweep looks after.
        if (!prev.state.bundles.some(b => expired(b, at)) && !staleForecast(prev.state, at)) {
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
      const key = 'requestId' in op ? `${prev.generation}#${op.action}#${op.requestId}` : '';
      if (key) {
        const saved = await store.receipt(key);
        if (saved) {
          if (saved.fingerprint !== fingerprint) fail('REQUEST_ID_REUSED');
          trace.outcome = 'Duplicate request: returned the saved result (idempotent)';
          return saved.result;
        }
      }
      const s = structuredClone(prev.state);
      let guard: Guard | undefined;
      let index = -1;
      let trigger = '';
      if ('volunteerId' in op) {
        ({ index, trigger } = updateBundle(s, op, at));
        if (op.action === 'claim' || op.action === 'pickup') guard = { action: op.action, at, index };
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
        shelter.people = op.people;
        shelter.kind = op.kind;
        trigger = `Check-in from ${shelter.name}`;
        log(s, at, 'checkin', `${shelter.name} checked in: ${summarize(op.people, op.kind)}`);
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
          release(b);
          b.version++;
          track(b, at, 'available');
          trigger = `Claim on ${b.id} expired`;
          log(s, at, 'cancel', `Nobody picked up ${label(b)} within ${CLAIM_MINUTES} minutes, so it is open again.`);
        }
        if (staleForecast(s, at)) {
          s.forecast = await fetchWeather(at);
          trigger ||= 'Hourly forecast update';
          log(s, at, 'weather', `Ranchi minimum tonight: ${s.forecast.minTempC} °C (${s.forecast.source}).`);
        }
        if (!guard && s.forecast.fetchedAt === prev.state.forecast.fetchedAt) return prev.state;
      }
      Object.assign(s, allocate(s, true));
      const moved = s.bundles.filter((b, i) => {
        const old = prev.state.bundles[i];
        if (old.shelterId === b.shelterId) return false;
        if (b.version === old.version) b.version++;
        track(b, at, 'redirected');
        return true;
      });
      const kept = s.bundles.filter((b, i) => b.shelterId && prev.state.bundles[i].shelterId === b.shelterId &&
        (b.status === 'available' || b.status === 'claimed')).length;
      if (moved.length || trigger) {
        s.lastPlan = { at, trigger, kept, moved: moved.map(b => ({ bundleId: b.id, from: prev.state.bundles.find(x => x.id === b.id)!.shelterId, to: b.shelterId })) };
      }
      if (moved.length) {
        const text = moved.map(b => {
          const from = s.lastPlan!.moved.find(m => m.bundleId === b.id)!.from;
          return b.shelterId ? `${b.id} ${from ? shelterName(s, from) + ' → ' : '→ '}${shelterName(s, b.shelterId)}` : `${b.id} is now spare`;
        }).join('; ');
        log(s, at, 'rebalance', `Re-planned: moved ${moved.length} bundle${moved.length === 1 ? '' : 's'} (${text}), kept ${kept} as they were.`);
      }
      const result = index < 0 ? s : s.bundles[index];
      const receipt = key ? { pk: key, fingerprint, result, ...(ttl && { ttl }) } : undefined;
      if (await store.save(prev, { ...prev, state: s, revision: uuid(), ...(ttl && { ttl }) }, receipt, guard)) {
        trace.outcome = `${store.name}: conditional write succeeded` +
          (trace.conflicts ? ` after ${trace.conflicts} rejected stale write${trace.conflicts === 1 ? '' : 's'}` : '');
        return result;
      }
      trace.conflicts++;
    }
    fail('RETRY_LATER', 503);
  };
}
