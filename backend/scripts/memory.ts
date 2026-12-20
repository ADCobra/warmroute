import { entityStore, type Row } from '../../shared/engine/entities';
import { memoryTable } from '../../shared/engine/memoryTable';
import { memoryStore } from '../../shared/engine/memoryStore';
import { planChanged } from '../src/optimiser';
import type { StreamRecord } from '../src/stream';
import type { PlanCityOptions } from '../../shared/engine/planner';

// Local tests and development only. The Lambda handler always uses DynamoDB.
export const memory = () => memoryStore();

/**
 * The AWS write path without AWS: the same per-item store and optimiser as production, with an in-memory
 * table and its changes delivered in batches, as DynamoDB Streams does. `windowMs: null` = only on flush().
 */
export function memoryCity(options: PlanCityOptions & { windowMs?: number | null; nowMs?: () => number; onRows?: (rows: Row[]) => void } = {}) {
  let queue: StreamRecord[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let n = 0;
  const table = memoryTable({ nowMs: options.nowMs, onChange: changes => {
    options.onRows?.(changes.map(x => x.next));
    queue.push(...changes.filter(x => x.next.plan === 1).map(x => ({ eventName: x.eventName, dynamodb: { NewImage: x.next, SequenceNumber: String(++n) } })));
    if (queue.length && options.windowMs !== null) timer ??= setTimeout(() => void flush(), options.windowMs ?? 1000);
  } });
  const store = entityStore(table, options.nowMs);
  async function flush() {
    timer = undefined;
    const batch = queue;
    queue = [];
    return planChanged(batch, x => x, () => store, options);
  }
  return { table, store, flush };
}
