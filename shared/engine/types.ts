import type { Bundle, CheckinProposal, People, Shelter, State } from '../contract';

/** One demo's state. pk is 'live' for the shared demo or 'sbx#<id>' for a private sandbox. */
export type Snapshot = { pk: string; revision: string; generation: string; state: State; ttl?: number };
export type Receipt = { pk: string; fingerprint: string; result: Bundle | State; ttl?: number };
export type Guard = { index: number; at: string; action: 'claim' | 'pickup' | 'expire' };

export interface Store {
  read(pk: string): Promise<Snapshot | undefined>;
  receipt(key: string): Promise<Receipt | undefined>;
  save(previous: Snapshot | undefined, next: Snapshot, receipt?: Receipt, guard?: Guard): Promise<boolean>;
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
}

/** Turns a caretaker's free-text check-in into headcounts. */
export type CheckinParser = (text: string, shelter: Shelter) =>
  Promise<{ people: People; kind: Shelter['kind']; summary: string; source: CheckinProposal['source'] }>;
