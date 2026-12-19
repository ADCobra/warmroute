import type { Receipt, Snapshot, Store } from '../src/store';

// Local tests and development only. The Lambda handler always uses DynamoDB.
export function memory(): Store {
  const items = new Map<string, Snapshot>();
  const receipts = new Map<string, Receipt>();
  return {
    name: 'In-memory store',
    async read(pk) { return structuredClone(items.get(pk)); },
    async receipt(key) { return structuredClone(receipts.get(key)); },
    async save(previous, next, receipt) {
      if (items.get(next.pk)?.revision !== previous?.revision || (receipt && receipts.has(receipt.pk))) return false;
      items.set(next.pk, structuredClone(next));
      if (receipt) receipts.set(receipt.pk, structuredClone(receipt));
      return true;
    }
  };
}
