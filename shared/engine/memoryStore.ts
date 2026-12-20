import type { Receipt, Snapshot, Store } from './types';

/** An in-memory store: tests, the local server, and replaying the journal. */
export function memoryStore(name = 'In-memory store'): Store {
  const items = new Map<string, Snapshot>();
  const receipts = new Map<string, Receipt>();
  return {
    name,
    async read(pk) { return structuredClone(items.get(pk)); },
    async receipt(key) { return structuredClone(receipts.get(key)); },
    async save(previous, next, receipt) {
      if (items.get(next.pk)?.revision !== previous?.revision || (receipt && receipts.has(receipt.pk))) return false;
      items.set(next.pk, structuredClone(next));
      if (receipt) receipts.set(receipt.pk, structuredClone(receipt));
      return true;
    },
  };
}
