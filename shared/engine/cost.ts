/*
 * What WarmRoute costs to run on AWS, from list prices in Mumbai (ap-south-1) in US dollars before tax.
 * Prices come from the AWS Price List API, published 10-17 December 2026. Usage per delivery is measured
 * by `npm run measure` in backend/ and copied here; docs/cost-model.md explains every assumption.
 */
export const UNIT_PRICES = {
  httpApiPerMillion: 1.05,
  restApiPerMillion: 3.5,
  lambdaPerMillion: 0.2,
  lambdaGbSecond: 0.0000133334, // arm64
  writePerMillion: 0.71,
  readPerMillion: 0.1425,
  dynamoGbMonth: 0.285,
  wsMessagePerMillion: 1,
  wsMinutePerMillion: 0.25,
  sqsPerMillion: 0.5, // standard 0.40 + fair queue 0.10
  firehoseGb: 0.034 + 0.021 + 0.029, // ingest + Parquet + partitioning; each record is billed as 5 KB
  logsGb: 0.67,
  xrayPerMillion: 5,
  metricMonth: 0.3,
  alarmMonth: 0.1,
  kmsKeyMonth: 1,
  wafMonth: 8, // one web ACL and three rules
  amplifyGb: 0.15,
} as const;

/** Monthly amounts AWS does not charge for. Credits for new accounts are not counted. */
export const FREE = { lambdaRequests: 1e6, lambdaGbSeconds: 400_000, sqsRequests: 1e6, dynamoGb: 25, metrics: 10, alarms: 10, logsGb: 5, xrayTraces: 100_000 } as const;

/** Usage per delivered bundle, everything behind it included. */
export interface Usage {
  /** API requests: claim, pick up, deliver, opening the app, donations and headcounts. */
  requests: number;
  readUnits: number;
  writeUnits: number;
  /** Batches of changes sent to the screens open on that city. */
  pushes: number;
  journalEntries: number;
  /** Reads by one run of the every-minute sweep, per city. */
  sweepReadUnits: number;
  /** Billed milliseconds per run, and the size of the function. */
  ms: number;
  memoryMb: number;
  logKb: number;
  /** Screens open on a city at once, and minutes each stays open per delivery. */
  screens: number;
  minutesOpen: number;
  /** Web app downloads, averaged over deliveries (most visits reuse the saved copy). */
  webMb: number;
  /** Share of deliveries with a WhatsApp or phone check-in. */
  checkins: number;
}

export interface CostLine { name: string; usd: number; note: string }

export interface CostOptions {
  cities?: number;
  freeTier?: boolean;
  /** Keep a copy of the table in a second region: every write is paid for twice. */
  standby?: boolean;
  /** The sign-in firewall (AuthMode=cognito). */
  waf?: boolean;
  /** March to October the sweep runs every hour, not every minute. */
  season?: 'winter' | 'off-season';
}

export function monthlyCost(deliveries: number, u: Usage, { cities = 1, freeTier = true, standby = false, waf = true, season = 'winter' }: CostOptions = {}): { lines: CostLine[]; total: number; perDelivery: number } {
  const p = UNIT_PRICES;
  const f = freeTier ? FREE : { lambdaRequests: 0, lambdaGbSeconds: 0, sqsRequests: 0, dynamoGb: 0, metrics: 0, alarms: 0, logsGb: 0, xrayTraces: 0 };
  const over = (x: number, free: number) => Math.max(0, x - free);
  const requests = deliveries * u.requests;
  const sweeps = season === 'winter' ? 43_200 : 720; // one run a minute (or an hour), for all cities together
  // The projector and the optimiser each run once per batch of changes.
  const runs = requests + deliveries * u.pushes * 2 + sweeps;
  const gbSeconds = (runs * u.ms / 1000) * (u.memoryMb / 1024);
  const copies = standby ? 2 : 1;
  // Lambda traces the first request each second and 5% of the rest, so at most this many.
  const secondsInMonth = 2_592_000;
  const traces = Math.min(requests, secondsInMonth) + over(requests, secondsInMonth) * 0.05;
  // 90 days of journal entries (about 1 KB each) plus the live items.
  const gb = deliveries * 3 * u.journalEntries * 1e-6 * copies;
  const lines: CostLine[] = [
    { name: 'API Gateway', usd: requests / 1e6 * p.httpApiPerMillion, note: 'HTTP API' },
    { name: 'Lambda', usd: over(runs, f.lambdaRequests) / 1e6 * p.lambdaPerMillion + over(gbSeconds, f.lambdaGbSeconds) * p.lambdaGbSecond, note: 'arm64' },
    { name: 'DynamoDB', usd: deliveries * u.writeUnits * copies / 1e6 * p.writePerMillion + (deliveries * u.readUnits + sweeps * cities * u.sweepReadUnits) / 1e6 * p.readPerMillion
      + over(gb, f.dynamoGb) * p.dynamoGbMonth, note: standby ? 'on-demand, two regions' : 'on-demand' },
    { name: 'Live updates', usd: deliveries * u.screens * (u.pushes * p.wsMessagePerMillion + u.minutesOpen * p.wsMinutePerMillion) / 1e6, note: 'WebSocket' },
    { name: 'Data lake', usd: deliveries * u.journalEntries * 5e3 / 1e9 * p.firehoseGb, note: 'Firehose to Parquet' },
    { name: 'Logs and traces', usd: over(deliveries * u.logKb / 1e6, f.logsGb) * p.logsGb + over(traces, f.xrayTraces) / 1e6 * p.xrayPerMillion, note: 'kept 7 days, sampled' },
    { name: 'Check-in queue', usd: over(deliveries * u.checkins * 3, f.sqsRequests) / 1e6 * p.sqsPerMillion, note: 'SQS' },
    { name: 'Web app', usd: deliveries * u.webMb / 1000 * p.amplifyGb, note: 'Amplify' },
    { name: 'Metrics and alarms', usd: over(20, f.metrics) * p.metricMonth + over(13, f.alarms) * p.alarmMonth, note: 'fixed' },
    { name: 'Encryption key', usd: p.kmsKeyMonth * copies, note: 'fixed' },
    { name: 'Web firewall', usd: waf ? p.wafMonth : 0, note: 'fixed; guards sign-in' },
  ];
  const total = lines.reduce((n, l) => n + l.usd, 0);
  return { lines, total, perDelivery: total / deliveries };
}

/** API Gateway, Lambda and DynamoDB for a number of requests, with no free allowance. */
export function requestCost(requests: number, readUnits: number, writeUnits: number, ms: number, memoryMb: number): number {
  const p = UNIT_PRICES;
  return (requests * (p.httpApiPerMillion + p.lambdaPerMillion) + readUnits * p.readPerMillion + writeUnits * p.writePerMillion) / 1e6 + (requests * ms / 1000) * (memoryMb / 1024) * p.lambdaGbSecond;
}
