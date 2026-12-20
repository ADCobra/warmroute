import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEMS, type Bundle, type BundleStatus, type State } from '../../shared/contract';
import { allocate, greedyAllocate } from '../../shared/engine/allocate';
import { leximin, objective, sortedCoverage } from '../../shared/engine/optimise';
import { seed } from '../../shared/engine/seed';

/*
 * Property-based tests: hundreds of random cold nights (seeded, so failures are reproducible).
 * For every one, the optimiser must never be worse than the greedy rules, and must respect every
 * safety rule of the greedy planner.
 */

function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => ((x ^= x << 13, x ^= x >>> 17, x ^= x << 5) >>> 0) / 2 ** 32;
}

type Input = Pick<State, 'shelters' | 'points' | 'bundles' | 'forecast'>;

function randomNight(r: () => number): Input {
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const at = '2026-12-18T00:00:00.000Z';
  const place = () => ({ lat: 23.30 + r() * 0.15, lng: 85.28 + r() * 0.18 });
  const shelters = Array.from({ length: int(2, 6) }, (_, i) => ({
    id: `sh-${i}`, name: `Shelter ${i}`, ...place(), kind: r() < 0.3 ? 'outdoor' as const : 'indoor' as const,
    people: { adults: int(0, 40), children: int(0, 12), elderly: int(0, 8) },
    receivedExternal: { blanket: r() < 0.3 ? int(1, 20) : 0, jacket: r() < 0.2 ? int(1, 10) : 0 },
  }));
  const points = Array.from({ length: int(1, 4) }, (_, i) => ({ id: `pt-${i}`, name: `Point ${i}`, ...place() }));
  const sizes = r() < 0.5 ? [5] : [2, 3, 5, 8, 10];
  const bundles: Bundle[] = Array.from({ length: int(3, 22) }, (_, i) => ({
    id: `X${i}`, pointId: points[int(0, points.length - 1)].id, item: ITEMS[int(0, 1)],
    quantity: sizes[int(0, sizes.length - 1)], status: 'available', version: 1,
  }));
  return { shelters, points, bundles, forecast: { minTempC: r() < 0.5 ? 3 : 8, source: 'demo', fetchedAt: at } };
}

/** Lets the night move on: some bundles get claimed, picked up or delivered, and something changes. */
function nextHour(input: Input, planned: Bundle[], r: () => number): Input {
  const bundles = planned.map(b => {
    if (!b.shelterId) return { ...b };
    const roll = r();
    const status: BundleStatus = roll < 0.15 ? 'delivered' : roll < 0.3 ? 'in_transit' : roll < 0.5 ? 'claimed' : 'available';
    return { ...b, status, ...(status !== 'available' && { volunteerId: 'v' }) };
  });
  const shelters = input.shelters.map(s => ({ ...s, people: { ...s.people }, receivedExternal: { ...s.receivedExternal } }));
  const change = r();
  if (change < 0.33) shelters[0].receivedExternal.blanket += 10;
  else if (change < 0.66) shelters[shelters.length - 1].people.children += 8;
  const forecast = change >= 0.66 ? { ...input.forecast, minTempC: input.forecast.minTempC < 5 ? 8 : 2 } : input.forecast;
  return { ...input, shelters, bundles, forecast };
}

function checkPlan(input: Input, stable: boolean) {
  const greedy = greedyAllocate(input, stable);
  const plan = allocate(input, stable);
  const original = new Map(input.bundles.map(b => [b.id, stable ? b.shelterId : undefined]));
  // Never worse than greedy: on the objective, and on fairness (sorted coverage).
  assert.ok(objective(input, plan.bundles, original) <= objective(input, greedy.bundles, original) + 1e-6,
    `objective ${objective(input, plan.bundles, original)} > ${objective(input, greedy.bundles, original)} (${plan.planner?.method}, stable=${stable})`);
  assert.ok(leximin(sortedCoverage(plan.statuses), sortedCoverage(greedy.statuses)) >= 0, 'fairness');
  for (const b of plan.bundles) {
    const before = input.bundles.find(x => x.id === b.id)!;
    const g = greedy.bundles.find(x => x.id === b.id)!;
    assert.equal(b.status, before.status, 'status never changes in planning');
    // Delivered and on-the-way bundles never move; claimed ones keep the greedy plan's destination.
    if (b.status === 'delivered' || b.status === 'in_transit') assert.equal(b.shelterId, before.shelterId, 'locked bundle moved');
    if (b.status === 'claimed') assert.equal(b.shelterId, g.shelterId, 'claimed bundle moved by optimiser');
  }
  // Statuses are consistent with the bundles; every allocation matches its bundle.
  for (const st of plan.statuses) {
    const s = input.shelters.find(x => x.id === st.shelterId)!;
    const covered = s.receivedExternal[st.item] + plan.bundles.filter(b => b.item === st.item && b.shelterId === s.id).reduce((n, b) => n + b.quantity, 0);
    assert.equal(st.covered, covered, 'covered');
  }
  for (const a of plan.allocations) {
    assert.equal(plan.bundles.find(b => b.id === a.bundleId)!.shelterId, a.shelterId);
    assert.ok(a.reason.length > 20);
  }
  assert.ok(plan.planner && ['min-cost-flow', 'greedy'].includes(plan.planner.method));
  return plan;
}

test('property: on 400 random nights the optimiser is never worse than greedy, and keeps every safety rule', () => {
  let wins = 0, fairer = 0, kmSaved = 0, churn = 0;
  for (let i = 0; i < 400; i++) {
    const r = rng(1000 + i);
    const night = randomNight(r);
    const fresh = checkPlan(night, false);
    if (fresh.planner!.method === 'min-cost-flow') wins++;
    if (leximin(sortedCoverage(fresh.statuses), sortedCoverage(greedyAllocate(night).statuses)) > 0) fairer++;
    kmSaved += fresh.planner!.kmSaved;
    const later = nextHour(night, fresh.bundles, r);
    const replan = checkPlan(later, true);
    // No churn: re-planning again with nothing changed moves a bundle only to make the night strictly
    // fairer, or to free a bundle its shelter no longer needs (it becomes spare).
    const again = allocate({ ...later, bundles: replan.bundles }, true);
    const moved = again.bundles.filter((b, k) => b.shelterId !== replan.bundles[k].shelterId);
    if (moved.length) {
      churn++;
      const fairer = leximin(sortedCoverage(again.statuses), sortedCoverage(replan.statuses)) === 1;
      const freed = moved.every(b => {
        const from = replan.bundles.find(x => x.id === b.id)!.shelterId!;
        const st = again.statuses.find(x => x.shelterId === from && x.item === b.item)!;
        return !b.shelterId && st.covered >= st.need;
      });
      assert.ok(fairer || freed, `re-plan moved bundles without a reason (night ${i})`);
    }
  }
  // The optimiser is not just a pass-through: it beats the greedy rules on a real share of nights.
  assert.ok(wins >= 20, `optimiser won only ${wins} of 400 nights`);
  console.log(`optimiser: chosen on ${wins}/400 nights, fairer on ${fairer}, ${kmSaved.toFixed(1)} km saved in total, ${churn} justified second re-plans`);
});

test('the Ranchi demo plan is optimal or improved, and reports what the optimiser did', () => {
  const at = '2026-12-18T00:00:00.000Z';
  const s = seed({ minTempC: 8, source: 'fallback', fetchedAt: at }, at);
  assert.ok(s.planner);
  assert.ok(s.planner!.objective <= s.planner!.greedyObjective);
  assert.ok(s.planner!.summary.length > 10);
});
