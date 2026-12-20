import { CloudWatchLogsClient, GetQueryResultsCommand, StartQueryCommand } from '@aws-sdk/client-cloudwatch-logs';
import type { CostDay } from '../../shared/contract';

/*
 * The nightly cost job: CloudWatch Logs Insights adds up yesterday's request log by city, and one small row per
 * city and day is kept. The Costs page reads those rows, so opening it never scans a log.
 */
const QUERY = `filter message = "request" and sandbox = "live"
| stats count(*) as requests, sum(operation = "deliver" and status = 200) as deliveries, sum(readUnits) as readUnits, sum(writeUnits) as writeUnits, sum(costMicroUsd) / 1000000 as usd by tenant`;

/** Yesterday in India, as a date and a span in seconds. */
export function yesterday(now: number) {
  const IST = 5.5 * 3600_000, DAY = 86_400_000;
  const start = Math.floor((now + IST) / DAY) * DAY - DAY - IST;
  return { day: new Date(start + IST).toISOString().slice(0, 10), from: start / 1000, to: (start + DAY) / 1000 - 1 };
}

export function rowsOf(results: { field?: string; value?: string }[][], day: string): Map<string, CostDay> {
  return new Map(results.map(r => {
    const x = Object.fromEntries(r.map(f => [f.field ?? '', f.value ?? '']));
    const n = (k: string) => Number(x[k]) || 0;
    return [x.tenant, { day, requests: n('requests'), deliveries: n('deliveries'), readUnits: n('readUnits'), writeUnits: n('writeUnits'), usd: n('usd') }];
  }));
}

export async function costsByCity(logGroupNames: string[], now = Date.now()) {
  const logs = new CloudWatchLogsClient({});
  const { day, from, to } = yesterday(now);
  const { queryId } = await logs.send(new StartQueryCommand({ logGroupNames, startTime: from, endTime: to, queryString: QUERY }));
  for (const end = Date.now() + 15_000; Date.now() < end;) {
    await new Promise(r => setTimeout(r, 700));
    const out = await logs.send(new GetQueryResultsCommand({ queryId }));
    if (out.status === 'Complete') return { day, rows: rowsOf(out.results ?? [], day) };
    if (out.status !== 'Running' && out.status !== 'Scheduled') throw new Error(`Cost query ${out.status}`);
  }
  // Lambda runs a failed scheduled job again.
  throw new Error('Cost query took too long');
}
