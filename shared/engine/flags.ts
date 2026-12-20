import type { ExperimentView, Flags, JournalEntry, ExperimentResult, OptimiserVersion, State } from '../contract';
import { allocate } from './allocate';
import { rng } from './demand';
import { leximin, plannedKm, sortedCoverage } from './optimise';
import type { SideStore } from './side';

/*
 * Feature flags, and the experiment on the optimiser (docs/adr/0018). On AWS the flags live in AWS
 * AppConfig; in the demo and on a local server they are a small record beside the plan that a
 * coordinator can change on the Experiments page.
 *
 * The experiment is a switchback: each city uses one version for a whole hour, chosen by a hash of the
 * city and the hour, so nobody sees the plan flip back and forth. Both versions plan every change, which
 * makes each plan its own before-and-after pair, and v2 is dropped on the spot whenever it is less fair.
 */
export const DEFAULT_FLAGS: Flags = { ai_night_plan: { enabled: true }, webhooks: { enabled: true }, optimiser_v2: { enabled: false, share: 50 } };

export interface FlagSource { source: 'appconfig' | 'local'; get(pk: string): Promise<Flags>; set?(pk: string, flags: Flags): Promise<void> }

/** Anything missing or malformed falls back to the default for that flag. */
export function readFlags(x: unknown): Flags {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, { enabled?: unknown; share?: unknown } | undefined>;
  const on = (k: keyof Flags) => (typeof o[k]?.enabled === 'boolean' ? (o[k]!.enabled as boolean) : DEFAULT_FLAGS[k].enabled);
  const share = Number(o.optimiser_v2?.share ?? DEFAULT_FLAGS.optimiser_v2.share);
  return { ai_night_plan: { enabled: on('ai_night_plan') }, webhooks: { enabled: on('webhooks') },
    optimiser_v2: { enabled: on('optimiser_v2'), share: Number.isFinite(share) ? Math.max(0, Math.min(100, Math.round(share))) : 0 } };
}

export function sideFlags(side: SideStore): FlagSource {
  return {
    source: 'local',
    get: async pk => readFlags(await side.get(pk, 'FLAGS', 'flags')),
    set: (pk, flags) => side.put(pk, 'FLAGS', 'flags', flags),
  };
}

/** The same city and hour always give the same answer, on every machine. */
export function variantAt(flags: Flags, pk: string, at: string): OptimiserVersion | undefined {
  const { enabled, share } = flags.optimiser_v2;
  if (!enabled) return undefined;
  let h = 2166136261;
  for (const c of `${pk}|${at.slice(0, 13)}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return (h >>> 8) % 100 < share ? 'v2' : 'v1';
}
export const experimentFrom = (flags: FlagSource) => async (pk: string, at: string) => variantAt(await flags.get(pk), pk, at);

const MIN_PLANS = 20;
/** Mean of paired differences with a 95% range (normal approximation, so it needs MIN_PLANS or more). */
export function paired(xs: number[]) {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((n, x) => n + (x - mean) ** 2, 0) / Math.max(1, xs.length - 1));
  const half = 1.96 * sd / Math.sqrt(xs.length);
  const r = (x: number) => Math.round(x * 100) / 100;
  return { mean: r(mean), low: r(mean - half), high: r(mean + half) };
}

export function experimentView(journal: JournalEntry[], flags: Flags, pk: string, at: string): ExperimentView {
  const runs = journal.map(e => e.data.experiment as ExperimentResult | undefined).filter((x): x is ExperimentResult & Required<Pick<ExperimentResult, 'v1' | 'v2'>> => !!x?.v1 && !!x.v2);
  const kmDiff = runs.length ? paired(runs.map(x => x.v2.km - x.v1.km)) : undefined;
  const { enabled, share } = flags.optimiser_v2;
  return {
    enabled, share, now: variantAt(flags, pk, at) ?? 'v1', plans: runs.length,
    onV2: runs.filter(x => x.applied === 'v2').length, fallbacks: runs.filter(x => x.variant === 'v2' && x.applied === 'v1').length, kmDiff,
    verdict: !enabled ? 'off' : runs.length < MIN_PLANS || !kmDiff ? 'collecting' : kmDiff.high < 0 ? 'better' : kmDiff.low > 0 ? 'worse' : 'no-difference',
  };
}

/** Plays made-up nights through both versions before anyone turns the experiment on. Nothing is saved. */
export function backtest(state: State, nights = 200, seed = 11) {
  const r = rng(seed);
  const diffs: number[] = [];
  let lessFair = 0;
  for (let i = 0; i < nights; i++) {
    const s = structuredClone(state);
    s.forecast.minTempC = Math.round(1 + r() * 10);
    for (const x of s.shelters) {
      const f = 0.6 + r() * 0.9;
      x.people = { adults: Math.round(x.people.adults * f), children: Math.round(x.people.children * f), elderly: Math.round(x.people.elderly * f) };
    }
    s.bundles = s.bundles.filter(() => r() < 0.85).map(b => ({ ...b, status: 'available', shelterId: undefined, quantity: 3 + Math.floor(r() * 6), pointId: s.points[Math.floor(r() * s.points.length)].id }));
    const v1 = allocate(s), v2 = allocate(s, false, 'v2');
    if (leximin(sortedCoverage(v2.statuses), sortedCoverage(v1.statuses)) < 0) { lessFair++; diffs.push(0); continue; }
    diffs.push(plannedKm(s, v2.bundles) - plannedKm(s, v1.bundles));
  }
  return { nights, lessFair, kmDiff: paired(diffs) };
}
