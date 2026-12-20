import { ITEMS, LOW_STOCK_RATIO, perPersonFor, type Bundle, type DemandForecast, type InsightsView, type State, type WhatIfRequest, type WhatIfResult } from '../contract';
import { allocate, totalPeople } from './allocate';
import { planMetrics } from './metrics';

/*
 * Planning under uncertainty.
 *
 * Tonight's headcount and temperature are forecasts, not facts. We model them, sample scenarios
 * (Monte Carlo, seeded so results repeat), and score a plan by its expected shortfall and its bad-night
 * (90th percentile) shortfall. "What if" changes are applied to a copy of the state, so they never
 * touch the live plan. A robust plan is planned for the 80th-percentile night instead of the
 * expected one, and kept only if it lowers the bad-night shortfall.
 *
 * Demand model (fitted on the data-lake sample, see `insights`): people at a shelter grow by
 * `perDegreeBelow10` of the base headcount for each degree below 10 °C; the spread is lognormal with
 * 12% sigma indoors and 22% outdoors (outdoor counts swing more). Temperature error: normal, sigma 1.8 °C.
 */

export function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 4294967296;
  };
}
function normal(r: () => number) {
  const u = Math.max(1e-12, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

const SIGMA = { indoor: 0.12, outdoor: 0.22 };
const TEMP_SIGMA = 1.8;

type Scenario = { minTempC: number; people: Map<string, number> };

function scenarios(state: State, n: number, seedValue: number): Scenario[] {
  const r = rng(seedValue);
  return Array.from({ length: n }, () => {
    const minTempC = state.forecast.minTempC + normal(r) * TEMP_SIGMA;
    const people = new Map(state.shelters.map(s => {
      const base = totalPeople(s);
      const factor = Math.exp(normal(r) * SIGMA[s.kind] - SIGMA[s.kind] ** 2 / 2);
      return [s.id, Math.max(0, Math.round(base * factor))];
    }));
    return { minTempC, people };
  });
}

/** Items short across all shelters if the plan meets this scenario. */
function evaluate(state: State, bundles: Bundle[], sc: Scenario) {
  const per = perPersonFor(sc.minTempC);
  let short = 0;
  const low = new Map<string, boolean>();
  const cov = new Map<string, number>();
  for (const s of state.shelters) {
    for (const item of ITEMS) {
      const need = (sc.people.get(s.id) ?? 0) * per;
      const covered = s.receivedExternal[item] + bundles.filter(b => b.item === item && b.shelterId === s.id).reduce((n, b) => n + b.quantity, 0);
      short += Math.max(0, need - covered);
      if (item === 'blanket') {
        low.set(s.id, need > 0 && covered / need < LOW_STOCK_RATIO);
        cov.set(s.id, need === 0 ? 1 : Math.min(1, covered / need));
      }
    }
  }
  return { short, low, cov };
}

function quantile(xs: number[], q: number) {
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(q * a.length))] ?? 0;
}

function risk(state: State, bundles: Bundle[], scs: Scenario[]) {
  const results = scs.map(sc => evaluate(state, bundles, sc));
  const shorts = results.map(x => x.short);
  return {
    expectedShort: Math.round(shorts.reduce((a, b) => a + b, 0) / shorts.length),
    p90Short: quantile(shorts, 0.9),
    shelters: state.shelters.map(s => ({
      shelterId: s.id,
      name: s.name,
      pLow: Math.round((results.filter(x => x.low.get(s.id)).length / results.length) * 100) / 100,
      expectedCoverage: Math.round((results.reduce((n, x) => n + (x.cov.get(s.id) ?? 0), 0) / results.length) * 100) / 100,
    })),
  };
}

/** A copy of the state with the what-if changes applied and a fresh plan. */
export function applyWhatIf(state: State, req: WhatIfRequest): State {
  const s = structuredClone(state);
  if (typeof req.minTempC === 'number') s.forecast = { ...s.forecast, minTempC: req.minTempC, source: 'demo' };
  const pct = Math.max(-50, Math.min(100, req.headcountPct ?? 0));
  if (pct) {
    for (const sh of s.shelters) {
      const f = 1 + pct / 100;
      sh.people = { adults: Math.round(sh.people.adults * f), children: Math.round(sh.people.children * f), elderly: Math.round(sh.people.elderly * f) };
    }
  }
  const add = (item: Bundle['item'], qty: number) => {
    for (let i = 0; qty > 0; i++) {
      const q = Math.min(5, qty);
      qty -= q;
      const point = s.points[i % s.points.length];
      s.bundles.push({ id: `W${item[0].toUpperCase()}${s.bundles.length + 1}`, pointId: point.id, item, quantity: q, status: 'available', version: 1 });
    }
  };
  add('blanket', Math.max(0, Math.min(500, Math.round(req.extraBlankets ?? 0))));
  add('jacket', Math.max(0, Math.min(500, Math.round(req.extraJackets ?? 0))));
  const noShow = Math.max(0, Math.min(0.9, req.noShowRate ?? 0));
  if (noShow) {
    const r = rng(7);
    for (const b of s.bundles) if (b.status === 'claimed' && r() < noShow) { b.status = 'available'; delete b.volunteerId; delete b.claimExpiresAt; }
  }
  Object.assign(s, allocate(s, true));
  return s;
}

export function whatIf(state: State, req: WhatIfRequest): WhatIfResult {
  const n = Math.max(20, Math.min(1000, Math.round(req.scenarios ?? 300)));
  const next = applyWhatIf(state, req);
  const scs = scenarios(next, n, 2026);
  const r = risk(next, next.bundles, scs);

  // Robust alternative: plan for the 80th-percentile night (more people, colder).
  const p80 = structuredClone(next);
  p80.forecast = { ...p80.forecast, minTempC: p80.forecast.minTempC - 0.84 * TEMP_SIGMA };
  for (const sh of p80.shelters) {
    const f = Math.exp(0.84 * SIGMA[sh.kind]);
    sh.people = { adults: Math.round(sh.people.adults * f), children: Math.round(sh.people.children * f), elderly: Math.round(sh.people.elderly * f) };
  }
  const robustPlan = allocate(p80, true).bundles;
  const rr = risk(next, robustPlan, scs);
  const moved = robustPlan.filter((b, i) => b.shelterId !== next.bundles[i].shelterId).length;
  const better = rr.p90Short < r.p90Short;
  return {
    baseline: planMetrics(state.shelters, state.statuses),
    whatIf: planMetrics(next.shelters, next.statuses),
    risk: { scenarios: n, ...r },
    robust: {
      expectedShort: rr.expectedShort,
      p90Short: rr.p90Short,
      moved,
      summary: better
        ? `Planning for a bad night moves ${moved} bundle${moved === 1 ? '' : 's'} and cuts the bad-night shortfall from ${r.p90Short} to ${rr.p90Short} items.`
        : moved
          ? `Planning for a bad night would move ${moved} bundle${moved === 1 ? '' : 's'} without lowering the bad-night shortfall, so the current plan stands.`
          : 'The current plan is already the robust one.',
    },
  };
}

/* ---------- Data lake sample and demand forecast ---------- */

/** Sample history: what the S3 data lake holds for past nights (fictional, seeded, labelled as sample data). */
export function history(state: State, nights = 60, today = state.updatedAt) {
  const r = rng(42);
  const end = Date.parse(today.slice(0, 10));
  const base = state.shelters.map(s => totalPeople(s));
  const rows: { date: string; minTempC: number; people: number; covered: number; byShelter: number[] }[] = [];
  for (let i = nights; i >= 1; i--) {
    const date = new Date(end - i * 86400000).toISOString().slice(0, 10);
    const season = 9 + 4 * Math.cos(((i - 5) / 60) * Math.PI);
    const minTempC = Math.round((season + normal(r) * 2.2) * 10) / 10;
    const cold = Math.max(0, 10 - minTempC);
    const byShelter = base.map((b, k) => Math.max(0, Math.round(b * (0.82 + 0.045 * cold) * Math.exp(normal(r) * SIGMA[state.shelters[k].kind]))));
    const people = byShelter.reduce((a, b) => a + b, 0);
    rows.push({ date, minTempC, people, covered: Math.round(people * (0.55 + r() * 0.3)), byShelter });
  }
  return rows;
}

/** Ordinary least squares: people = a + b · max(0, 10 − minTempC). */
function fit(rows: { minTempC: number; people: number }[]) {
  const xs = rows.map(x => Math.max(0, 10 - x.minTempC));
  const ys = rows.map(x => x.people);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0, sxx = 0, sst = 0;
  for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; sst += (ys[i] - my) ** 2; }
  const b = sxx ? sxy / sxx : 0;
  const a = my - b * mx;
  const sse = ys.reduce((n, y, i) => n + (y - (a + b * xs[i])) ** 2, 0);
  return { a, b, r2: sst ? 1 - sse / sst : 0, sd: Math.sqrt(sse / Math.max(1, ys.length - 2)) };
}

export const ATHENA_QUERIES = [
  { name: 'Deliveries per shelter per night', sql: "SELECT tenant, date(from_iso8601_timestamp(at)) AS night, json_extract_scalar(data, '$.target') AS bundle, count(*) AS deliveries\nFROM warmroute_events WHERE action = 'deliver'\nGROUP BY 1, 2, 3 ORDER BY night DESC" },
  { name: 'Claim races lost per night', sql: "SELECT date(from_iso8601_timestamp(at)) AS night, count(*) AS claims\nFROM warmroute_events WHERE action = 'claim'\nGROUP BY 1 ORDER BY 1 DESC" },
  { name: 'Cold nights and headcount', sql: "SELECT dt, avg(CAST(json_extract_scalar(data, '$.forecast.minTempC') AS double)) AS min_temp_c\nFROM warmroute_events WHERE action IN ('forecast', 'forecast-check', 'tick')\nGROUP BY dt ORDER BY dt" },
];

export function insights(state: State): InsightsView {
  const rows = history(state);
  const m = fit(rows);
  const cold = Math.max(0, 10 - state.forecast.minTempC);
  const total = Math.max(1, rows.reduce((n, x) => n + x.people, 0));
  const share = state.shelters.map((_, k) => rows.reduce((n, x) => n + x.byShelter[k], 0) / total);
  const forecast: DemandForecast[] = state.shelters.map((s, k) => {
    const p50 = (m.a + m.b * cold) * share[k];
    const sd = Math.hypot(m.sd * share[k], p50 * SIGMA[s.kind]);
    return {
      shelterId: s.id,
      name: s.name,
      p10: Math.max(0, Math.round(p50 - 1.2816 * sd)),
      p50: Math.round(p50),
      p90: Math.round(p50 + 1.2816 * sd),
      tonight: totalPeople(s),
    };
  });
  return {
    nights: rows.length,
    model: { intercept: Math.round(m.a * 10) / 10, perDegreeBelow10: Math.round(m.b * 100) / 100, r2: Math.round(m.r2 * 100) / 100, method: 'Least squares on the data-lake sample: people = a + b × max(0, 10 − min °C)' },
    forecast,
    history: rows.map(({ byShelter: _b, ...x }) => x),
    queries: ATHENA_QUERIES,
  };
}
