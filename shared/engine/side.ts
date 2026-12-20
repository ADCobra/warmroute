import { entityPk, type Table } from './entities';

/*
 * Small records that belong to a city but not to its plan: webhook addresses, sealed messages, daily
 * costs and saved look-ups. They are kept out of the state and the journal on purpose, so they never
 * reach a phone, a replay or the data lake. Keys still begin with the city, so the same IAM rule guards them.
 */
export interface SideStore {
  get<T>(pk: string, kind: string, id: string): Promise<T | undefined>;
  list<T>(pk: string, kind: string): Promise<T[]>;
  /** `null` erases the record. */
  put(pk: string, kind: string, id: string, data: unknown, keepHours?: number): Promise<void>;
}

const SANDBOX_HOURS = 72;

export function tableSide(table: Table, nowMs: () => number = Date.now): SideStore {
  const key = (pk: string, kind: string) => `${entityPk(pk)}#${kind}`;
  const alive = (r: { ttl?: unknown; data?: unknown } | undefined) => !!r && r.data !== null && r.data !== undefined && (!r.ttl || Number(r.ttl) > nowMs() / 1000);
  return {
    async get<T>(pk: string, kind: string, id: string) {
      const row = await table.get({ pk: key(pk, kind), sk: id });
      return alive(row) ? (row!.data as T) : undefined;
    },
    async list<T>(pk: string, kind: string) {
      return (await table.query(key(pk, kind))).filter(alive).map(r => r.data as T);
    },
    async put(pk, kind, id, data, keepHours) {
      // Erasing overwrites the content at once; DynamoDB then removes the empty item by its TTL.
      const hours = data === null ? 0 : keepHours ?? (pk.includes('sbx#') ? SANDBOX_HOURS : undefined);
      await table.writeLoose([{ pk: key(pk, kind), sk: id, data, ...(hours !== undefined && { ttl: Math.floor(nowMs() / 1000) + hours * 3600 }) }]);
    },
  };
}

/** The browser demo (localStorage) and tests (a Map). */
export function mapSide(storage: { get(k: string): string | null; set(k: string, v: string): void; remove(k: string): void; keys(): string[] }, nowMs: () => number = Date.now): SideStore {
  const key = (pk: string, kind: string, id = '') => `${pk}|${kind}|${id}`;
  const read = (k: string) => {
    const r = JSON.parse(storage.get(k) ?? 'null') as { data: unknown; until?: number } | null;
    if (r && r.until && r.until < nowMs()) { storage.remove(k); return undefined; }
    return r?.data;
  };
  return {
    async get<T>(pk: string, kind: string, id: string) { return read(key(pk, kind, id)) as T | undefined; },
    async list<T>(pk: string, kind: string) {
      return storage.keys().filter(k => k.startsWith(key(pk, kind))).sort().map(read).filter(x => x !== undefined) as T[];
    },
    async put(pk, kind, id, data, keepHours) {
      if (data === null) storage.remove(key(pk, kind, id));
      else storage.set(key(pk, kind, id), JSON.stringify({ data, ...(keepHours !== undefined && { until: nowMs() + keepHours * 3600_000 }) }));
    },
  };
}
export function memorySide(nowMs?: () => number): SideStore {
  const m = new Map<string, string>();
  return mapSide({ get: k => m.get(k) ?? null, set: (k, v) => void m.set(k, v), remove: k => void m.delete(k), keys: () => [...m.keys()] }, nowMs);
}
