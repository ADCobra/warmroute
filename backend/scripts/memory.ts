import type { Receipt, Snapshot, Store } from '../src/store';

// Local tests and development only. The Lambda handler always uses DynamoDB.
export function memory(): Store {
  let live: Snapshot | undefined;
  const receipts = new Map<string, Receipt>();
  return {
    async read() { return structuredClone(live); },
    async receipt(key) { return structuredClone(receipts.get(key)); },
    async save(previous, next, receipt) {
      if (live?.revision !== previous?.revision || (receipt && receipts.has(receipt.pk))) return false;
      live = structuredClone(next);
      if (receipt) receipts.set(receipt.pk, structuredClone(receipt));
      return true;
    }
  };
}
