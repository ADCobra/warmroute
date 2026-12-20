import type { Row, Table } from './entities';

/*
 * An in-memory stand-in for the DynamoDB table, with the same rules the store relies on: conditional
 * transactions, sorted queries and expired items that no longer count. It also adds up the read and
 * write units DynamoDB would charge (docs/cost-model.md) and hands each change to `onChange`, as
 * DynamoDB Streams would.
 */
export interface Change { eventName: 'INSERT' | 'MODIFY'; next: Row; prev?: Row }
export interface Units { read: number; write: number; streamed: number }

const bytes = (r: Row | undefined) => (r ? new TextEncoder().encode(JSON.stringify(r)).length : 0);

export function memoryTable(options: { onChange?: (changes: Change[]) => void; name?: string; nowMs?: () => number } = {}): Table & { units: Units; size(): number } {
  const items = new Map<string, Map<string, Row>>();
  const units: Units = { read: 0, write: 0, streamed: 0 };
  const nowMs = options.nowMs ?? Date.now;
  const find = (r: { pk: string; sk: string }) => items.get(r.pk)?.get(r.sk);
  const put = (row: Row, cost: number): Change => {
    const prev = find(row);
    if (!items.has(row.pk)) items.set(row.pk, new Map());
    items.get(row.pk)!.set(row.sk, structuredClone(row));
    units.write += cost * Math.max(1, Math.ceil(Math.max(bytes(row), bytes(prev)) / 1024));
    units.streamed++;
    return { eventName: prev ? 'MODIFY' : 'INSERT', next: structuredClone(row), ...(prev && { prev }) };
  };
  const tell = (changes: Change[]) => options.onChange?.(changes);
  return {
    name: options.name ?? 'In-memory table',
    units,
    size: () => [...items.values()].reduce((n, m) => n + m.size, 0),
    async get(key) {
      const row = find(key);
      units.read += Math.max(1, Math.ceil(bytes(row) / 4096));
      return structuredClone(row);
    },
    async query(pk, { newest } = {}) {
      let rows = [...(items.get(pk)?.values() ?? [])].sort((a, b) => (a.sk < b.sk ? -1 : 1));
      if (newest) rows = rows.slice(-newest);
      units.read += Math.max(1, Math.ceil(rows.reduce((n, r) => n + bytes(r), 0) / 4096));
      return structuredClone(rows);
    },
    async write(writes) {
      for (const { put: row, expect } of writes) {
        const now = find(row);
        if (expect === 'any') continue;
        if (expect === 'absent' ? now && !(now.ttl && now.ttl <= nowMs() / 1000) : now?.rev !== expect.rev) {
          // DynamoDB charges for a rejected transaction as well.
          units.write += 2 * writes.length;
          return false;
        }
      }
      // A transaction costs two write units per KB; a single conditional put costs one.
      tell(writes.map(w => put(w.put, writes.length > 1 ? 2 : 1)));
      return true;
    },
    async writeLoose(rows) { tell(rows.map(r => put(r, 1))); },
  };
}
