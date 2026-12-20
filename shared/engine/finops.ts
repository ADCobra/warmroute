import type { CostDay, CostsView, JournalEntry } from '../contract';
import { monthlyCost, requestCost } from './cost';
import { MEASURED } from './usage';

/*
 * What one city costs (docs/cost-model.md). All cities in a cell share a table and a function, so cost
 * tags cannot split the bill. Each request logs its own read and write units instead, and a nightly job adds
 * them up by city. Only API Gateway, Lambda and DynamoDB are counted per request.
 */
const IST = 5.5 * 3600_000;
export const dayOf = (at: string) => new Date(Date.parse(at) + IST).toISOString().slice(0, 10);

/** Cold-night relief runs November to February. Outside it the schedules slow down (infra/template.yaml). */
export const seasonOf = (at: string): CostsView['season'] => ([11, 12, 1, 2].includes(Number(dayOf(at).slice(5, 7))) ? 'winter' : 'off-season');

export function usdFor(x: Pick<CostDay, 'requests' | 'readUnits' | 'writeUnits'>, ms = MEASURED.ms) {
  return requestCost(x.requests, x.readUnits, x.writeUnits, ms, MEASURED.memoryMb);
}

/** The browser demo has no bill, so use what a delivery was measured to need. */
export function estimateDays(journal: JournalEntry[]): CostDay[] {
  const days = new Map<string, CostDay>();
  for (const e of journal) {
    if (['genesis', 'snapshot', 'plan', 'note', 'tick'].includes(e.action)) continue;
    const day = dayOf(e.at);
    const x = days.get(day) ?? { day, requests: 0, deliveries: 0, readUnits: 0, writeUnits: 0, usd: 0 };
    const perWrite = 1 / MEASURED.journalEntries;
    x.requests += MEASURED.requests * perWrite;
    x.readUnits += MEASURED.readUnits * perWrite;
    x.writeUnits += MEASURED.writeUnits * perWrite;
    if (e.action === 'deliver') x.deliveries++;
    days.set(day, x);
  }
  return [...days.values()].map(x => ({ ...x, requests: Math.round(x.requests), readUnits: Math.round(x.readUnits), writeUnits: Math.round(x.writeUnits), usd: usdFor(x) }));
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

export function costsView(tenant: string, source: CostsView['source'], rows: CostDay[], cities: number, at: string): CostsView {
  const days = [...rows].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-62);
  const today = dayOf(at);
  const month = days.filter(x => x.day.startsWith(today.slice(0, 7)));
  const monthToDate = month.reduce((n, x) => n + x.usd, 0);
  // A day still in progress would pull the average down.
  const full = days.filter(x => x.day < today).slice(-7);
  const perDay = full.length ? full.reduce((n, x) => n + x.usd, 0) / full.length : month.at(-1)?.usd ?? 0;
  const [y, m, d] = today.split('-').map(Number);
  const left = new Date(Date.UTC(y, m, 0)).getUTCDate() - d;
  const deliveries = month.reduce((n, x) => n + x.deliveries, 0);
  const last = full.at(-1);
  const usual = median(full.slice(0, -1).map(x => x.usd));
  const fixed = monthlyCost(1, MEASURED, { cities, waf: false }).lines.filter(x => x.note === 'fixed').reduce((n, x) => n + x.usd, 0);
  return {
    tenant, source, days, monthToDate, monthForecast: monthToDate + perDay * left, fixedShare: fixed / Math.max(1, cities), season: seasonOf(at),
    ...(deliveries && { perDelivery: monthToDate / deliveries }),
    ...(last && full.length >= 4 && last.usd > 0.05 && last.usd > 3 * usual && { anomaly: { day: last.day, usd: last.usd, usual } }),
  };
}
