import type { Store } from './types';

/*
 * Fault injection for the claim path. Wraps any store and, at the given rates:
 *  - conflict: reports a lost conditional write without writing (someone else wrote first);
 *  - error: throws before writing (a throttled or failed request);
 *  - lostAck: writes, then throws (the write committed but the reply never arrived);
 *  - delay: waits up to `maxDelayMs` before each call.
 * Used by the chaos tests and, with CHAOS_* environment variables, by a staging Lambda. The
 * invariants (one winner per bundle, no double counting, journal = state) must hold under all of them.
 */
export interface ChaosOptions {
  conflict?: number;
  error?: number;
  lostAck?: number;
  maxDelayMs?: number;
  random?: () => number;
}

export class ChaosError extends Error {
  constructor(kind: string) {
    super(`Injected fault: ${kind}`);
    this.name = 'ChaosError';
  }
}

export function chaos(store: Store, o: ChaosOptions): Store & { injected: Record<string, number> } {
  const r = o.random ?? Math.random;
  const injected = { conflict: 0, error: 0, lostAck: 0, delay: 0 };
  const delay = async () => {
    if (o.maxDelayMs) {
      injected.delay++;
      await new Promise(res => setTimeout(res, r() * o.maxDelayMs!));
    }
  };
  return {
    name: `${store.name} + chaos`,
    injected,
    async read(pk, focus) { await delay(); return store.read(pk, focus); },
    async receipt(key, pk) { await delay(); return store.receipt(key, pk); },
    ...(store.journal && { journal: (pk: string) => store.journal!(pk) }),
    ...(store.snapshot && { snapshot: (pk: string) => store.snapshot!(pk) }),
    async save(prev, next, receipt, guard) {
      await delay();
      if (r() < (o.conflict ?? 0)) { injected.conflict++; return false; }
      if (r() < (o.error ?? 0)) { injected.error++; throw new ChaosError('error'); }
      const ok = await store.save(prev, next, receipt, guard);
      if (ok && r() < (o.lostAck ?? 0)) { injected.lostAck++; throw new ChaosError('lost acknowledgement'); }
      return ok;
    },
  };
}
