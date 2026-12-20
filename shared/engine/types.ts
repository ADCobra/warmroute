import type { Bundle, CheckinProposal, JournalEntry, People, Shelter, State, StockAlert } from '../contract';

/** One demo's state. pk is 'live' for the shared demo or 'sbx#<id>' for a private sandbox. */
export type Snapshot = {
  pk: string; revision: string; generation: string; state: State; ttl?: number; journal?: JournalEntry[];
  /** Coverage when the optimiser last ran, and the last journal entry it had seen (async planning). */
  planned?: State['statuses']; through?: string;
  /** The stored items this was built from (entities.ts), so a save writes only what changed. */
  rows?: Record<string, import('./entities').Row>;
  /** Only one bundle was read: enough to claim, pick up or deliver it. */
  focus?: boolean;
};
/** result is null when the saved answer was "the state": a repeat gets the current one. */
export type Receipt = { pk: string; fingerprint: string; result: Bundle | State | null; ttl?: number };
export type Guard = { index: number; at: string; action: 'claim' | 'pickup' | 'expire' };

export interface Store {
  /** With `focus`, a store may read just that bundle instead of the whole city. */
  read(pk: string, focus?: { bundleId: string }): Promise<Snapshot | undefined>;
  receipt(key: string, pk?: string): Promise<Receipt | undefined>;
  save(previous: Snapshot | undefined, next: Snapshot, receipt?: Receipt, guard?: Guard): Promise<boolean>;
  /** The whole journal, oldest first, when `read` only returns its newest entries. */
  journal?(pk: string): Promise<JournalEntry[]>;
  /** Adds a snapshot entry to the journal, so replays need not start at the beginning. */
  snapshot?(pk: string): Promise<boolean>;
  /** Shown in the "Under the hood" panel. */
  readonly name: string;
}

/** Filled in by the service for each request, and sent back as response headers. */
export interface Trace {
  /** Optimistic-concurrency attempts (1 = no conflict). */
  attempts: number;
  /** Writes the store rejected because someone else wrote first (DynamoDB ConditionalCheckFailed). */
  conflicts: number;
  /** Short description of what the store did. */
  outcome: string;
  /** Filled for logs and metrics. */
  action?: string;
  alerts?: number;
  deadLettered?: number;
  planner?: 'min-cost-flow' | 'greedy';
  kmSaved?: number;
}

/** A side effect that failed after the write committed, kept for inspection and redrive (Amazon SQS DLQ). */
export interface FailedEvent {
  type: 'low-stock-alert';
  at: string;
  sandbox: string;
  error: string;
  payload: unknown;
}

/** Turns a caretaker's free-text check-in into headcounts. */
export type CheckinParser = (text: string, shelter: Shelter) =>
  Promise<{ people: People; kind: Shelter['kind']; summary: string; source: CheckinProposal['source'] }>;

/** Sends low-stock alerts to people (Amazon SNS in AWS). Failures never block the write. */
export interface Notifier {
  readonly channel: 'sns' | 'mock';
  publish(alerts: StockAlert[], state: State): Promise<void>;
}

/** Road routes between a pick-up point and a shelter (Amazon Location Service in AWS). */
export type RoutePlanner = (from: { lat: number; lng: number }, to: { lat: number; lng: number }) =>
  Promise<{ path: [number, number][]; distanceKm: number; durationMin: number; source: 'amazon-location' | 'straight-line' }>;

/** Driving time and distance between many places at once (Amazon Location's route matrix in AWS). */
export interface Matrix { minutes: number[][]; km: number[][]; source: 'amazon-location' | 'straight-line' }
export type RouteMatrix = (from: { lat: number; lng: number }[], to: { lat: number; lng: number }[]) => Promise<Matrix>;

/** Stores delivery photos (Amazon S3 in AWS). */
export interface PhotoStore {
  uploadUrl(key: string, contentType: string): Promise<string>;
  viewUrl(key: string): Promise<string>;
}
