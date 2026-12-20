import type { JournalEntry } from '../../shared/contract';
import type { Row } from '../../shared/engine/entities';

/* Reading DynamoDB Stream records from the Relief table. */
export interface StreamRecord {
  eventID?: string;
  eventName?: 'INSERT' | 'MODIFY' | 'REMOVE';
  dynamodb?: { NewImage?: Record<string, unknown>; SequenceNumber?: string };
}
export interface RowChange { record: StreamRecord; row: Row & { demo?: string } }
export type Unmarshall = (image: Record<string, unknown>) => unknown;

export function changedRows(records: StreamRecord[], unmarshall: Unmarshall): RowChange[] {
  return records.filter(r => r.eventName !== 'REMOVE' && r.dynamodb?.NewImage)
    .map(record => ({ record, row: unmarshall(record.dynamodb!.NewImage!) as Row }));
}
export const journalOf = (row: Row): JournalEntry | undefined =>
  (row.kind === 'journal' ? { ...(row.entry as JournalEntry), id: row.sk } : undefined);

/** pk 'live' -> tenant ranchi; 't#dhanbad#sbx#abc' -> tenant dhanbad. */
export function tenantOf(pk: string) {
  return pk.startsWith('t#') ? pk.split('#')[1] : 'ranchi';
}
export function byCity<T extends { row: { demo?: string } }>(changes: T[]) {
  const out = new Map<string, T[]>();
  for (const c of changes) if (c.row.demo) out.set(c.row.demo, [...(out.get(c.row.demo) ?? []), c]);
  return out;
}
