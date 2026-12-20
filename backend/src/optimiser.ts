import { entityStore } from '../../shared/engine/entities';
import { planCity, type PlanCityOptions } from '../../shared/engine/planner';
import type { Store } from '../../shared/engine/types';
import { snsNotifier, sqsDeadLetter } from './aws';
import { experimentFrom } from '../../shared/engine/flags';
import { appConfigFlags } from './flags';
import { log, metrics } from './obs';
import { byCity, changedRows, tenantOf, type StreamRecord, type Unmarshall } from './stream';
import { tenantTable } from './tenantAccess';

/*
 * The optimiser. DynamoDB Streams wakes it only for journal entries that can change the plan (an event
 * filter on `plan = 1`), with everything from the last few seconds in one batch. It plans each city in
 * the batch once, however many changes that city had. Claims never wait for it.
 */
export async function planChanged(records: StreamRecord[], unmarshall: Unmarshall, storeFor: (pk: string) => Store, options: PlanCityOptions = {}) {
  const changes = changedRows(records, unmarshall).filter(x => x.row.plan === 1);
  const cities = [...byCity(changes)];
  const failures: { itemIdentifier: string }[] = [];
  await Promise.all(cities.map(async ([pk, list]) => {
    const started = Date.now();
    try {
      const r = await planCity(storeFor(pk), pk, options);
      const ms = Date.now() - started;
      const lag = Date.now() - Math.min(...list.map(x => Date.parse(x.row.sk.slice(0, 24))));
      log('INFO', 'planned', { pk, changes: list.length, moved: r.moved, alerts: r.alerts, conflicts: r.conflicts, ms, lagMs: lag });
      metrics('plan', {
        Plans: { value: 1, unit: 'Count' }, ChangesPlanned: { value: list.length, unit: 'Count' }, BundlesMoved: { value: r.moved, unit: 'Count' },
        PlanMs: { value: ms, unit: 'Milliseconds' }, PlanLag: { value: lag, unit: 'Milliseconds' },
        WriteRetries: { value: r.conflicts, unit: 'Count' }, LowStockAlerts: { value: r.alerts, unit: 'Count' }, DeadLettered: { value: r.deadLettered, unit: 'Count' },
        OptimiserWins: { value: r.planner?.method === 'min-cost-flow' ? 1 : 0, unit: 'Count' }, OptimiserKmSaved: { value: r.planner?.kmSaved ?? 0, unit: 'None' },
      }, tenantOf(pk));
    } catch (e) {
      log('ERROR', 'planning failed', { pk, error: e instanceof Error ? e.message : String(e) });
      failures.push(...list.map(x => ({ itemIdentifier: x.record.dynamodb!.SequenceNumber! })));
    }
  }));
  return { batchItemFailures: failures };
}

export async function handler(event: { Records: StreamRecord[] }) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { unmarshall } = require('@aws-sdk/util-dynamodb');
  const env = process.env;
  return planChanged(event.Records, unmarshall, pk => entityStore(tenantTable(tenantOf(pk))), {
    experiment: experimentFrom(appConfigFlags()),
    ...(env.ALERT_TOPIC_ARN && { notifier: snsNotifier(env.ALERT_TOPIC_ARN) }),
    ...(env.DEAD_LETTER_QUEUE_URL && { deadLetter: sqsDeadLetter(env.DEAD_LETTER_QUEUE_URL) }),
  });
}
