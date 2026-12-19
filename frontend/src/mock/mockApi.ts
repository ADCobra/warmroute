import {
  ClaimConflictError,
  type Bundle,
  type ClaimRequest,
  type DeliverRequest,
  type EventLogEntry,
  type ExternalDonationRequest,
  type ForecastOverrideRequest,
  type State,
  type VolunteerRequest,
  type WarmRouteApi,
} from '../../../shared/contract';
import { distanceKm } from '../geo';
import { allocate } from './allocate';
import { SEED_MIN_TEMP_C, SEED_POINTS, SEED_SHELTERS, SEED_VOLUNTEERS, seedBundles } from './seed';

/**
 * In-browser stand-in for the AWS backend. Same contract as the real API.
 * State lives in localStorage so several tabs (e.g. two "phones") share it.
 */

const STORAGE_KEY = 'warmroute.mock.v1';
const CLAIM_MINUTES = 15;
const MAX_EVENTS = 60;

interface Store {
  state: State;
  /** requestId -> stored result, for idempotency. */
  requests: Record<string, unknown>;
  lastConflict?: { bundleId: string; at: number; count: number };
}

class ApiError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const latency = () => sleep(120 + Math.random() * 220);
const now = () => new Date().toISOString();
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

function freshStore(): Store {
  const state: State = {
    shelters: clone(SEED_SHELTERS),
    points: clone(SEED_POINTS),
    bundles: seedBundles(),
    volunteers: clone(SEED_VOLUNTEERS),
    allocations: [],
    statuses: [],
    forecast: { minTempC: SEED_MIN_TEMP_C, fetchedAt: now(), source: 'demo' },
    events: [],
    updatedAt: now(),
  };
  const store: Store = { state, requests: {} };
  log(store, 'Demo data loaded: 3 shelters, 45 blankets, 20 jackets, 4 volunteers', 'info');
  recompute(store, false);
  return store;
}

function load(): Store {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as Store;
  } catch {
    /* fall through to a fresh store */
  }
  const s = freshStore();
  save(s);
  return s;
}

const listeners = new Set<() => void>();

function save(store: Store) {
  store.state.updatedAt = now();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  listeners.forEach((fn) => fn());
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) listeners.forEach((fn) => fn());
  });
}

function log(store: Store, text: string, kind: EventLogEntry['kind'] = 'info') {
  store.state.events.unshift({ at: now(), text, kind });
  store.state.events.length = Math.min(store.state.events.length, MAX_EVENTS);
}

function nameOf(store: Store, volunteerId: string | undefined) {
  if (volunteerId?.startsWith('race-')) return `Simulated volunteer #${volunteerId.slice(5)}`;
  return store.state.volunteers.find((v) => v.id === volunteerId)?.name ?? volunteerId ?? 'Someone';
}

function shelterName(store: Store, id: string | undefined) {
  return store.state.shelters.find((s) => s.id === id)?.name ?? 'no shelter';
}

function label(b: Bundle) {
  return `${b.id} (${b.quantity} ${b.item}s)`;
}

/** Re-run allocation and log every bundle whose destination changed. */
function recompute(store: Store, logMoves = true) {
  const st = store.state;
  const before = new Map(st.bundles.map((b) => [b.id, b.shelterId]));
  const result = allocate(st.shelters, st.points, st.bundles, st.forecast.minTempC);
  st.bundles = result.bundles;
  st.allocations = result.allocations;
  st.statuses = result.statuses;
  if (!logMoves) return;

  for (const b of st.bundles) {
    if (b.status === 'delivered' || b.status === 'in_transit') continue;
    const prev = before.get(b.id);
    if (prev === b.shelterId) continue;
    const alloc = st.allocations.find((a) => a.bundleId === b.id);
    if (prev && b.shelterId) {
      const who = b.status === 'claimed' ? ` ${nameOf(store, b.volunteerId)} has new directions.` : '';
      log(
        store,
        `Rebalanced: ${label(b)} now goes to ${shelterName(store, b.shelterId)} instead of ${shelterName(store, prev)}. ${alloc?.reason ?? ''}.${who}`,
        'rebalance',
      );
    } else if (prev && !b.shelterId) {
      log(store, `${label(b)} is now spare: every shelter's ${b.item} need is covered.`, 'rebalance');
    } else if (!prev && b.shelterId) {
      log(store, `${label(b)} assigned to ${shelterName(store, b.shelterId)}. ${alloc?.reason ?? ''}.`, 'rebalance');
    }
  }
}

function releaseExpired(store: Store) {
  const t = Date.now();
  let changed = false;
  for (const b of store.state.bundles) {
    if (b.status === 'claimed' && b.claimExpiresAt && Date.parse(b.claimExpiresAt) < t) {
      log(store, `${nameOf(store, b.volunteerId)}'s claim on ${label(b)} expired; it's open again.`, 'cancel');
      b.status = 'available';
      b.volunteerId = undefined;
      b.claimExpiresAt = undefined;
      b.version++;
      changed = true;
    }
  }
  if (changed) recompute(store);
}

function findBundle(store: Store, id: string): Bundle {
  const b = store.state.bundles.find((x) => x.id === id);
  if (!b) throw new ApiError(`Bundle ${id} not found`);
  return b;
}

function nearestAlternative(store: Store, taken: Bundle, volunteerId: string): string | undefined {
  const v = store.state.volunteers.find((x) => x.id === volunteerId);
  const points = new Map(store.state.points.map((p) => [p.id, p]));
  const options = store.state.bundles.filter(
    (b) => b.status === 'available' && b.item === taken.item && b.shelterId && b.id !== taken.id,
  );
  if (!v || options.length === 0) return options[0]?.id;
  options.sort((a, b) => distanceKm(v, points.get(a.pointId)!) - distanceKm(v, points.get(b.pointId)!));
  return options[0].id;
}

export const mockApi: WarmRouteApi & { subscribe(fn: () => void): () => void } = {
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  async getState() {
    await sleep(40);
    const store = load();
    releaseExpired(store);
    return clone(store.state);
  },

  async claim(bundleId: string, body: ClaimRequest) {
    await latency();
    // Everything below runs synchronously, so it is atomic: the in-browser
    // equivalent of a DynamoDB conditional write.
    const store = load();
    if (store.requests[body.requestId]) return clone(store.requests[body.requestId] as Bundle);
    releaseExpired(store);
    const b = findBundle(store, bundleId);

    if (b.status !== 'available') {
      if (b.status === 'claimed' && b.volunteerId === body.volunteerId) return clone(b);
      const lc = store.lastConflict;
      const t = Date.now();
      if (lc && lc.bundleId === b.id && t - lc.at < 3000) {
        lc.count++;
        lc.at = t;
        store.state.events[0] = {
          at: now(),
          kind: 'conflict',
          text: `Blocked ${lc.count} duplicate claims on ${b.id}: only ${nameOf(store, b.volunteerId)}'s claim counts.`,
        };
      } else {
        store.lastConflict = { bundleId: b.id, at: t, count: 1 };
        log(
          store,
          `${nameOf(store, body.volunteerId)} tried to claim ${b.id}, but ${nameOf(store, b.volunteerId)} already has it. No double claim.`,
          'conflict',
        );
      }
      save(store);
      throw new ClaimConflictError({
        error: 'ALREADY_CLAIMED',
        alternativeBundleId: nearestAlternative(store, b, body.volunteerId),
      });
    }

    if (!b.shelterId) throw new ApiError(`${b.id} is spare right now; no shelter needs it`);
    b.status = 'claimed';
    b.volunteerId = body.volunteerId;
    b.claimExpiresAt = new Date(Date.now() + CLAIM_MINUTES * 60_000).toISOString();
    b.version++;
    log(store, `${nameOf(store, body.volunteerId)} claimed ${label(b)} for ${shelterName(store, b.shelterId)}.`, 'claim');
    recompute(store);
    const result = clone(store.state.bundles.find((x) => x.id === b.id)!);
    store.requests[body.requestId] = result;
    save(store);
    return result;
  },

  async pickup(bundleId: string, body: VolunteerRequest) {
    await latency();
    const store = load();
    const b = findBundle(store, bundleId);
    if (b.status !== 'claimed' || b.volunteerId !== body.volunteerId) {
      throw new ApiError(`${bundleId} isn't claimed by you`);
    }
    b.status = 'in_transit';
    b.claimExpiresAt = undefined;
    b.version++;
    log(store, `${nameOf(store, body.volunteerId)} picked up ${label(b)}, heading to ${shelterName(store, b.shelterId)}.`, 'claim');
    recompute(store);
    save(store);
    return clone(findBundle(store, bundleId));
  },

  async deliver(bundleId: string, body: DeliverRequest) {
    await latency();
    const store = load();
    if (store.requests[body.requestId]) return clone(store.requests[body.requestId] as Bundle);
    const b = findBundle(store, bundleId);
    if (b.status !== 'in_transit' || b.volunteerId !== body.volunteerId) {
      throw new ApiError(`${bundleId} isn't in transit with you`);
    }
    b.status = 'delivered';
    b.version++;
    log(store, `${nameOf(store, body.volunteerId)} delivered ${label(b)} to ${shelterName(store, b.shelterId)}.`, 'delivery');
    recompute(store);
    const result = clone(findBundle(store, bundleId));
    store.requests[body.requestId] = result;
    save(store);
    return result;
  },

  async release(bundleId: string, body: VolunteerRequest) {
    await latency();
    const store = load();
    const b = findBundle(store, bundleId);
    if ((b.status !== 'claimed' && b.status !== 'in_transit') || b.volunteerId !== body.volunteerId) {
      throw new ApiError(`${bundleId} isn't yours to cancel`);
    }
    const wasMoving = b.status === 'in_transit';
    log(
      store,
      `${nameOf(store, body.volunteerId)} cancelled ${label(b)}${wasMoving ? ' mid-route; it goes back to its pickup point' : ''}. It's open for another volunteer.`,
      'cancel',
    );
    b.status = 'available';
    b.volunteerId = undefined;
    b.claimExpiresAt = undefined;
    b.version++;
    recompute(store);
    save(store);
    return clone(findBundle(store, bundleId));
  },

  async externalDonation(shelterId: string, body: ExternalDonationRequest) {
    await latency();
    const store = load();
    if (store.requests[body.requestId]) return clone(store.state);
    const s = store.state.shelters.find((x) => x.id === shelterId);
    if (!s) throw new ApiError(`Shelter ${shelterId} not found`);
    s.receivedExternal[body.item] = (s.receivedExternal[body.item] ?? 0) + body.quantity;
    log(store, `${s.name} received ${body.quantity} ${body.item}s from another group.`, 'donation');
    recompute(store);
    store.requests[body.requestId] = true;
    save(store);
    return clone(store.state);
  },

  async resetDemo() {
    await latency();
    const store = freshStore();
    save(store);
    return clone(store.state);
  },

  async setForecast(body: ForecastOverrideRequest) {
    await latency();
    const store = load();
    const prev = store.state.forecast.minTempC;
    store.state.forecast = { minTempC: body.minTempC, fetchedAt: now(), source: 'demo' };
    log(
      store,
      `Forecast for tonight changed from ${prev}°C to ${body.minTempC}°C.${body.minTempC < 5 ? ' Below 5°C everyone needs 2 of each item.' : ''}`,
      'weather',
    );
    recompute(store);
    save(store);
    return clone(store.state);
  },
};
