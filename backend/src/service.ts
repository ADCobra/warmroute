import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ITEMS, type Bundle, type ClaimConflict, type EventLogEntry, type State, type Item } from '../../shared/contract';
import { allocate, distanceKm } from './allocate';
import { seed } from './seed';
import { weather } from './weather';
import type { Guard, Snapshot, Store } from './store';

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

type Operation =
  | { action: 'state' | 'reset' | 'tick' }
  | { action: 'forecast'; minTempC: number }
  | { action: 'donation'; target: string; item: Item; quantity: number; requestId: string }
  | { action: 'claim' | 'deliver'; target: string; volunteerId: string; requestId: string }
  | { action: 'pickup' | 'release'; target: string; volunteerId: string };

export function route(method: string, path: string, body: Record<string, unknown>): Operation {
  if (method === 'GET' && path === '/state') return { action: 'state' };
  if (method !== 'POST') fail('NOT_FOUND', 404);
  if (path === '/demo/reset') return { action: 'reset' };
  if (path === '/demo/forecast') {
    const minTempC = body.minTempC;
    if (typeof minTempC !== 'number' || !Number.isFinite(minTempC) || Math.abs(minTempC) > 100) fail('INVALID_TEMPERATURE');
    return { action: 'forecast', minTempC };
  }
  const donation = path.match(/^\/shelters\/([^/]+)\/external-donation$/);
  if (donation) {
    const { item, quantity } = body;
    if (!ITEMS.includes(item as Item) || typeof quantity !== 'number' ||
        !Number.isSafeInteger(quantity) || quantity < 1) fail('INVALID_DONATION');
    return { action: 'donation', target: donation[1], item: item as Item, quantity, requestId: id(body.requestId) };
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

function log(s: State, at: string, kind: EventLogEntry['kind'], text: string) {
  s.events = [{ at, text, kind }, ...s.events].slice(0, 30);
  s.updatedAt = at;
}

function updateBundle(s: State, op: Extract<Operation, { volunteerId: string }>, at: string) {
  const index = s.bundles.findIndex(b => b.id === op.target);
  const b = s.bundles[index];
  const v = s.volunteers.find(v => v.id === op.volunteerId);
  if (!b) fail('BUNDLE_NOT_FOUND', 404);
  if (!v) fail('UNKNOWN_VOLUNTEER');
  if (op.action === 'claim') {
    if (b.status !== 'available' && !expired(b, at)) {
      const km = (x: Bundle) => distanceKm(v, s.points.find(p => p.id === x.pointId)!);
      const alt = s.bundles.filter(x => x.shelterId && (x.status === 'available' || expired(x, at)))
        .sort((a, b) => km(a) - km(b))[0];
      throw new ApiFailure(409, { error: 'ALREADY_CLAIMED', ...(alt && { alternativeBundleId: alt.id }) });
    }
    if (!b.shelterId) fail('NO_UNMET_NEED');
    b.status = 'claimed';
    b.volunteerId = v.id;
    b.claimExpiresAt = new Date(Date.parse(at) + 15 * 60_000).toISOString();
    log(s, at, 'claim', `${v.name} claimed ${b.id} for 15 minutes.`);
  } else {
    if (b.volunteerId !== v.id || expired(b, at)) fail('NOT_OWNER_OR_EXPIRED');
    if (op.action === 'pickup') {
      if (b.status !== 'claimed' || !b.shelterId) fail('NOT_ASSIGNED');
      b.status = 'in_transit';
      delete b.claimExpiresAt;
      log(s, at, 'info', `${v.name} picked up ${b.id}.`);
    } else if (op.action === 'deliver') {
      if (b.status !== 'in_transit') fail('NOT_IN_TRANSIT');
      b.status = 'delivered';
      log(s, at, 'delivery', `${v.name} delivered ${b.quantity} ${b.item}s to ${s.shelters.find(x => x.id === b.shelterId)!.name}.`);
    } else {
      if (b.status !== 'claimed' && b.status !== 'in_transit') fail('CANNOT_RELEASE');
      release(b);
      log(s, at, 'cancel', `${v.name} released ${b.id}.`);
    }
  }
  b.version++;
  return index;
}

export function service(store: Store, clock = () => new Date().toISOString(), fetchWeather = weather) {
  return async function run(op: Operation): Promise<State | Bundle> {
    const fingerprint = JSON.stringify(op);
    for (let attempt = 0; attempt < 8; attempt++) {
      if (attempt) await delay(Math.random() * Math.min(200, 10 * 2 ** attempt));
      const prev = await store.read();
      const at = clock();
      if (!prev || op.action === 'reset') {
        const state = seed(await fetchWeather(at), at);
        const next: Snapshot = { pk: 'live', generation: randomUUID(), revision: randomUUID(), state };
        if (!await store.save(prev, next)) continue;
        if (op.action === 'reset' || op.action === 'state' || op.action === 'tick') return state;
        continue;
      }
      if (op.action === 'state') return prev.state;
      const key = 'requestId' in op ? `${prev.generation}#${op.action}#${op.requestId}` : '';
      if (key) {
        const saved = await store.receipt(key);
        if (saved) {
          if (saved.fingerprint !== fingerprint) fail('REQUEST_ID_REUSED');
          return saved.result;
        }
      }
      const s = structuredClone(prev.state);
      let guard: Guard | undefined;
      let index = -1;
      if ('volunteerId' in op) {
        index = updateBundle(s, op, at);
        if (op.action === 'claim' || op.action === 'pickup') guard = { action: op.action, at, index };
      } else if (op.action === 'donation') {
        const shelter = s.shelters.find(x => x.id === op.target);
        if (!shelter) fail('SHELTER_NOT_FOUND', 404);
        shelter.receivedExternal[op.item] += op.quantity;
        if (!Number.isSafeInteger(shelter.receivedExternal[op.item])) fail('INVALID_DONATION');
        log(s, at, 'donation', `${shelter.name} received ${op.quantity} ${op.item}s from another group.`);
      } else if (op.action === 'forecast') {
        s.forecast = { minTempC: op.minTempC, fetchedAt: at, source: 'demo' };
        log(s, at, 'weather', `Demo forecast set to ${op.minTempC} °C.`);
      } else {
        for (const [i, b] of s.bundles.entries()) {
          if (!expired(b, at)) continue;
          guard = { action: 'expire', at, index: i };
          release(b);
          b.version++;
          log(s, at, 'cancel', `Claim expired for ${b.id}.`);
        }
        if (s.forecast.source !== 'demo' && Date.parse(at) - Date.parse(s.forecast.fetchedAt) >= 3600000) {
          s.forecast = await fetchWeather(at);
          log(s, at, 'weather', `Ranchi minimum: ${s.forecast.minTempC} °C (${s.forecast.source}).`);
        }
        if (!guard && s.forecast.fetchedAt === prev.state.forecast.fetchedAt) return prev.state;
      }
      Object.assign(s, allocate(s));
      const moved = s.bundles.filter((b, i) => {
        const old = prev.state.bundles[i];
        if (old.shelterId === b.shelterId) return false;
        b.version = old.version + 1;
        return true;
      });
      if (moved.length) log(s, at, 'rebalance', `Updated destinations for ${moved.map(b => b.id).join(', ')}.`);
      const result = index < 0 ? s : s.bundles[index];
      const receipt = key ? { pk: key, fingerprint, result } : undefined;
      if (await store.save(prev, { ...prev, state: s, revision: randomUUID() }, receipt, guard)) return result;
    }
    fail('RETRY_LATER', 503);
  };
}
