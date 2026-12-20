import { ITEMS, type Allocation, type Bundle, type EventLogEntry, type InboxItem, type JournalEntry, type Shelter, type State } from '../contract';
import { DEFAULT_TENANT } from './seed';
import { coverageAsIs } from './metrics';
import type { Receipt, Snapshot, Store } from './types';

/*
 * One item per thing (ADR 0008). A demo ("city") is a collection of small items instead of one big one:
 *
 *   pk                              sk              what
 *   TENANT#ranchi#live              META            forecast, collection points, volunteers, shelter names
 *                                   SHELTER#sh-a    one shelter: headcount and outside donations
 *                                   BUNDLE#B1       one bundle: status, owner, destination
 *                                   INBOX#in-1      one WhatsApp / phone check-in waiting for a person
 *                                   PLAN            the optimiser's last plan (only the optimiser writes it)
 *                                   BRIEF           tonight's plan in words, and who approved it
 *                                   WHY#sh-a        the reasons behind each bundle sent to that shelter
 *   TENANT#ranchi#live#J#<gen>#<n>  <time>#<rand>   journal, spread over JOURNAL_SHARDS partitions
 *   TENANT#ranchi#live#R#<key>      R               idempotency receipt
 *
 * A claim reads META and its own bundle, then writes that bundle, a journal entry and a receipt in one
 * transaction, on condition that the bundle has not changed. Claims on different bundles never touch the
 * same item, and cities never share a partition key.
 */

export interface Row { pk: string; sk: string; rev?: string; ttl?: number; [field: string]: unknown }
export interface Write {
  put: Row;
  /** 'absent': no such item (or it has expired); { rev }: unchanged since we read it; 'any': no condition. */
  expect: 'absent' | 'any' | { rev: string };
}
/** The few DynamoDB calls the store needs. backend/src/table.ts is the real one, memoryTable.ts the test one. */
export interface Table {
  readonly name: string;
  get(key: { pk: string; sk: string }): Promise<Row | undefined>;
  query(pk: string, options?: { newest?: number }): Promise<Row[]>;
  /** All or nothing. Returns false when a condition failed. */
  write(writes: Write[]): Promise<boolean>;
  /** Separate, unconditional writes. */
  writeLoose(rows: Row[]): Promise<void>;
}

export const JOURNAL_SHARDS = 4;
/** DynamoDB's limit for one transaction. */
export const MAX_TRANSACTION = 100;
const TAIL = 30;
const JOURNAL_DAYS = 90;
const RECEIPT_DAYS = 2;

/** Commands that can change where bundles should go. Only these wake the optimiser. */
const PLANNING = ['donation', 'headcount', 'release', 'forecast', 'forecast-check', 'tick'];
export const needsPlan = (e: Pick<JournalEntry, 'action' | 'data'>) =>
  PLANNING.includes(e.action) || (e.action === 'inbox-resolve' && e.data.decision === 'confirm');

/** 'live' -> 'TENANT#ranchi#live'; 't#dhanbad#sbx#abc' -> 'TENANT#dhanbad#sbx#abc'. */
export const entityPk = (pk: string) => 'TENANT#' + (pk.startsWith('t#') ? pk.slice(2) : `${DEFAULT_TENANT}#${pk}`);
export const journalPk = (pk: string, generation: string, shard: number) => `${entityPk(pk)}#J#${generation}#${shard}`;
export const receiptPk = (pk: string, key: string) => `${entityPk(pk)}#R#${key}`;

export function shardOf(text: string) {
  let h = 0;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % JOURNAL_SHARDS;
}

const uuid = () => globalThis.crypto.randomUUID();
/** Journal ids sort by time; the random tail keeps two writes in the same millisecond apart. */
const journalId = (ms: number) => `${new Date(ms).toISOString()}#${uuid().slice(0, 8)}`;
const idTime = (id: unknown) => (typeof id === 'string' ? Date.parse(id.slice(0, 24)) : 0);

type Stored = NonNullable<Snapshot['rows']>;

function entityRows(snap: Snapshot, focus: boolean): Row[] {
  const pk = entityPk(snap.pk);
  const s = snap.state;
  const row = (sk: string, fields: Record<string, unknown>): Row =>
    ({ pk, sk, demo: snap.pk, gen: snap.generation, ...fields, ...(snap.ttl && { ttl: snap.ttl }) });
  const bundles = s.bundles.map((data, n) => row('BUNDLE#' + data.id, { data, ...(!focus && { n }) }));
  if (focus) return bundles;
  return [
    row('META', { data: { forecast: s.forecast, points: s.points, volunteers: s.volunteers, tenant: s.tenant,
      shelters: s.shelters.map(x => ({ id: x.id, name: x.name })) } }),
    ...s.shelters.map((data, n) => row('SHELTER#' + data.id, { data, n })),
    ...bundles,
    ...(s.inbox ?? []).map(data => row('INBOX#' + data.id, { data })),
    ...(s.nightPlan ? [row('BRIEF', { data: s.nightPlan })] : []),
    row('PLAN', { data: { planner: s.planner, lastPlan: s.lastPlan, lastMove: s.lastMove, alerts: s.alerts, planned: snap.planned, through: snap.through } }),
    ...s.shelters.map(x => row('WHY#' + x.id, { data: s.allocations.filter(a => a.shelterId === x.id) })),
  ];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function entityStore(table: Table, nowMs: () => number = Date.now): Store {
  const alive = (r: Row | undefined) => (r && (!r.ttl || r.ttl > nowMs() / 1000) ? r : undefined);

  async function tail(pk: string, generation: string, newest?: number): Promise<JournalEntry[]> {
    const shards = await Promise.all(Array.from({ length: JOURNAL_SHARDS }, (_, i) =>
      table.query(journalPk(pk, generation, i), newest ? { newest } : {})));
    const rows = shards.flat().sort((a, b) => (a.sk < b.sk ? -1 : 1));
    return (newest ? rows.slice(-newest) : rows).map((r, seq) => ({ ...(r.entry as JournalEntry), seq, id: r.sk }));
  }

  async function readFocus(pk: string, bundleId: string): Promise<Snapshot | undefined> {
    const key = entityPk(pk);
    const [m, b] = await Promise.all([table.get({ pk: key, sk: 'META' }), table.get({ pk: key, sk: 'BUNDLE#' + bundleId })]);
    const meta = alive(m);
    if (!meta) return undefined;
    const data = meta.data as Pick<State, 'forecast' | 'points' | 'volunteers' | 'tenant'> & { shelters: { id: string; name: string }[] };
    const bundle = b && b.gen === meta.gen ? b : undefined;
    return {
      pk, generation: String(meta.gen), revision: String(meta.rev), focus: true, ...(meta.ttl && { ttl: meta.ttl }),
      rows: bundle ? { [bundle.sk]: bundle } : {},
      state: {
        ...data, shelters: data.shelters as unknown as Shelter[], bundles: bundle ? [bundle.data as Bundle] : [],
        allocations: [], statuses: [], events: [], updatedAt: '',
      },
    };
  }

  return {
    name: table.name,
    async read(pk, focus) {
      if (focus) return readFocus(pk, focus.bundleId);
      const all = await table.query(entityPk(pk));
      const meta = alive(all.find(r => r.sk === 'META'));
      if (!meta) return undefined;
      const rows = all.filter(r => r.gen === meta.gen);
      const generation = String(meta.gen);
      const journal = await tail(pk, generation, TAIL);
      const of = <T>(prefix: string) => rows.filter(r => r.sk.startsWith(prefix)).sort((a, b) => Number(a.n ?? 0) - Number(b.n ?? 0)).map(r => r.data as T);
      const m = meta.data as Pick<State, 'forecast' | 'points' | 'volunteers' | 'tenant'>;
      const plan = (rows.find(r => r.sk === 'PLAN')?.data ?? {}) as Partial<State> & Pick<Snapshot, 'planned' | 'through'>;
      const brief = rows.find(r => r.sk === 'BRIEF')?.data as State['nightPlan'];
      const bundles = of<Bundle>('BUNDLE#');
      const shelters = of<Shelter>('SHELTER#');
      // Reasons are written by the optimiser; drop any that a newer claim or pick-up has overtaken.
      const order = new Map(bundles.map((b, i) => [b.id, ITEMS.indexOf(b.item) * 1e6 + i]));
      const open = new Map(bundles.filter(b => b.status === 'available' || b.status === 'claimed').map(b => [b.id, b.shelterId]));
      const allocations = of<Allocation[]>('WHY#').flat().filter(a => open.get(a.bundleId) === a.shelterId)
        .sort((a, b) => order.get(a.bundleId)! - order.get(b.bundleId)!);
      const inbox = of<InboxItem>('INBOX#').sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 20);
      const events = journal.flatMap(e => [...(e.log ?? [])].reverse()).reverse().slice(0, 30) as EventLogEntry[];
      const waiting = journal.filter(e => e.id! > (plan.through ?? '') && needsPlan(e)).length;
      const state: State = {
        forecast: m.forecast, updatedAt: journal.at(-1)?.at ?? m.forecast.fetchedAt, bundles, allocations, events,
        statuses: coverageAsIs({ shelters, bundles, forecast: m.forecast }),
        shelters, points: m.points, volunteers: m.volunteers,
        ...(m.tenant && { tenant: m.tenant }), ...(inbox.length && { inbox }),
        ...(plan.planner && { planner: plan.planner }), ...(plan.lastPlan && { lastPlan: plan.lastPlan }),
        ...(plan.lastMove && { lastMove: plan.lastMove }), ...(plan.alerts && { alerts: plan.alerts }),
        ...(waiting && { planPending: true }), ...(brief && { nightPlan: brief }),
      };
      return { pk, generation, revision: String(meta.rev), state, journal, planned: plan.planned, through: plan.through,
        rows: Object.fromEntries(rows.map(r => [r.sk, r])), ...(meta.ttl && { ttl: meta.ttl }) };
    },

    async receipt(key, pk) {
      return alive(await table.get({ pk: receiptPk(pk!, key), sk: 'R' }))?.receipt as Receipt | undefined;
    },

    async save(previous, next, receipt) {
      const old: Stored = previous && previous.generation === next.generation ? previous.rows ?? {} : {};
      const fresh = !previous || previous.generation !== next.generation;
      const rev = uuid();
      const atomic: Write[] = [];
      const loose: Row[] = [];
      for (const row of entityRows(next, !!next.focus)) {
        const was = old[row.sk];
        if (was && same(row.data, was.data)) continue;
        if (row.sk.startsWith('WHY#')) { loose.push({ ...row, rev }); continue; }
        const put = { ...was, ...row, rev };
        if (row.sk === 'META' && fresh) atomic.push({ put, expect: previous ? { rev: previous.revision } : 'absent' });
        else atomic.push({ put, expect: fresh ? 'any' : was ? { rev: String(was.rev) } : 'absent' });
      }
      const entry = next.journal?.at(-1);
      if (entry && !entry.id) {
        // Later than everything this write was based on, even if this machine's clock is behind.
        const seen = Math.max(0, ...Object.values(old).map(r => idTime(r.last)));
        const id = journalId(Math.max(Date.parse(entry.at), seen + 1));
        for (const w of atomic) w.put.last = id;
        const { seq: _seq, ...rest } = entry;
        const shard = shardOf(String(entry.data.target ?? entry.action));
        const ttl = next.ttl ?? Math.floor(nowMs() / 1000) + JOURNAL_DAYS * 86400;
        atomic.push({ expect: 'absent', put: { pk: journalPk(next.pk, next.generation, shard), sk: id, demo: next.pk, kind: 'journal', entry: rest, ttl,
          ...(needsPlan(entry) && { plan: 1 }) } });
      }
      if (receipt) {
        atomic.push({ expect: 'absent', put: { pk: receiptPk(next.pk, receipt.pk), sk: 'R', receipt,
          ttl: Math.floor(nowMs() / 1000) + RECEIPT_DAYS * 86400 } });
      }
      if (atomic.length > MAX_TRANSACTION) throw new Error(`Too many items in one change: ${atomic.length}`);
      if (!await table.write(atomic)) return false;
      // Explanations only: losing one to a crash never affects who gets what.
      if (loose.length) await table.writeLoose(loose);
      return true;
    },

    async journal(pk) {
      const meta = alive(await table.get({ pk: entityPk(pk), sk: 'META' }));
      if (!meta) return [];
      const all = await tail(pk, String(meta.gen));
      const start = all.findIndex(e => e.action === 'genesis' || e.action === 'snapshot');
      return start < 0 ? [] : all.slice(start);
    },

    async snapshot(pk) {
      // Two identical reads in a row mean nothing changed in between, so together they are one
      // consistent picture of every item. If the city is busy, the next sweep tries again.
      const [a, b] = [await this.read(pk), await this.read(pk)];
      if (!a || !b || !same(a.rows, b.rows)) return false;
      const last = Math.max(0, ...Object.values(b.rows!).map(r => idTime(r.last)));
      const { planPending: _p, ...state } = b.state;
      const at = new Date(last || nowMs()).toISOString();
      const tenant = pk.startsWith('t#') ? pk.split('#')[1] : DEFAULT_TENANT;
      const sandbox = pk.endsWith('live') ? 'live' : pk.split('sbx#')[1];
      const entry = { at, action: 'snapshot', summary: 'Snapshot', data: { state, tenant, sandbox, planning: 'async', planned: b.planned ?? [] } };
      return table.write([{ expect: 'absent', put: { pk: journalPk(pk, b.generation, 0), sk: journalId(last + 1), demo: pk, kind: 'journal', entry,
        ttl: b.ttl ?? Math.floor(nowMs() / 1000) + JOURNAL_DAYS * 86400 } }]);
    },
  };
}
