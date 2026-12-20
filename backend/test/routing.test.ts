import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costOf, drive, placements, planTours, solve, STOP_MINUTES, type Job, type Problem, type Visit } from '../../shared/engine/vrp';
import { rng } from '../../shared/engine/demand';
import { platform } from '../../shared/engine/platform';
import { service } from '../../shared/engine/service';
import { seed } from '../../shared/engine/seed';
import { savedMatrix, straightLineMatrix } from '../../shared/engine/routes';
import { memorySide } from '../../shared/engine/side';
import type { State, TourPlan } from '../../shared/contract';
import type { RouteMatrix } from '../../shared/engine/types';
import { memoryCity } from '../scripts/memory';

const now = '2026-12-19T13:00:00.000Z'; // 6:30 PM in India
const night = () => seed({ minTempC: 8, source: 'demo', fetchedAt: now }, now);
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const opt = { start: 18 * 60, now };

/** Re-checks a plan from its output alone, without trusting the solver. */
function audit(state: State, plan: TourPlan) {
  const seen = new Set<string>();
  for (const t of plan.tours) {
    const v = state.volunteers.find(x => x.id === t.volunteerId)!;
    const picked = new Set(state.bundles.filter(b => b.status === 'in_transit' && b.volunteerId === v.id).map(b => b.id));
    for (const s of t.stops) {
      const place = [...state.points, ...state.shelters].find(x => x.id === s.placeId)!;
      assert.ok(mins(s.leave) - STOP_MINUTES <= mins(place.open!.to) + 1, `${s.name} is closed at ${s.leave}`);
      assert.ok(mins(s.leave) >= mins(place.open!.from));
      assert.ok(s.load >= 0 && s.load <= v.capacity!, `${v.name} carries ${s.load} of ${v.capacity}`);
      for (const id of s.bundleIds) {
        const b = state.bundles.find(x => x.id === id)!;
        if (s.kind === 'pickup') { assert.equal(b.pointId, s.placeId); picked.add(id); } else {
          assert.ok(picked.has(id), `${id} is delivered before it is picked up`);
          assert.equal(b.shelterId, s.placeId);
          assert.ok(!seen.has(id), `${id} is delivered twice`);
          seen.add(id);
        }
      }
    }
    if (t.stops.length) { assert.ok(mins(t.finish) <= mins(v.shift!.to)); assert.equal(t.stops.at(-1)!.load, 0); }
  }
  const wanted = state.bundles.filter(b => b.shelterId && b.status !== 'delivered').map(b => b.id).sort();
  assert.deepEqual([...seen, ...plan.unserved.map(x => x.bundleId)].sort(), wanted);
}

test('routes: every planned bundle is on exactly one route, within capacity and time windows', async () => {
  const s = night();
  const plan = await planTours(s, opt);
  audit(s, plan);
  assert.deepEqual(plan.unserved, []);
  assert.ok(plan.km < plan.separateKm / 2, `${plan.km} km, or ${plan.separateKm} km one bundle at a time`);
  assert.ok(plan.tours.some(t => t.stops.length > 2), 'some route has several stops');
  assert.deepEqual(await planTours(s, opt), plan, 'the same night gives the same routes');
});

test('routes: bundles a volunteer already holds stay with them, and a lapsed claim is free again', async () => {
  const s = night();
  Object.assign(s.bundles[0], { status: 'in_transit', volunteerId: 'vol-kabir' });
  Object.assign(s.bundles[1], { status: 'claimed', volunteerId: 'vol-sana', claimExpiresAt: '2026-12-19T13:10:00.000Z' });
  Object.assign(s.bundles[2], { status: 'claimed', volunteerId: 'vol-sana', claimExpiresAt: '2026-12-19T12:00:00.000Z' });
  const plan = await planTours(s, opt);
  audit(s, plan);
  const of = (id: string) => plan.tours.find(t => t.stops.some(x => x.kind === 'dropoff' && x.bundleIds.includes(id)))?.volunteerId;
  assert.equal(of(s.bundles[0].id), 'vol-kabir');
  assert.ok(!plan.tours.some(t => t.stops.some(x => x.kind === 'pickup' && x.bundleIds.includes(s.bundles[0].id))), 'it is already on board');
  assert.equal(of(s.bundles[1].id), 'vol-sana');
});

test('routes: when there is not enough time, the shelters put first are served first', async () => {
  const s = night();
  for (const v of s.volunteers) Object.assign(v, { capacity: 5, shift: { from: '18:00', to: '19:10' } });
  for (const focus of ['sh-a', 'sh-c']) {
    const plan = await planTours(s, { ...opt, focus: [focus] });
    audit(s, plan);
    assert.ok(plan.unserved.length > 0);
    const to = new Set(plan.tours.flatMap(t => t.stops.filter(x => x.kind === 'dropoff').map(x => x.placeId)));
    assert.ok(to.has(focus));
  }
  for (const v of s.volunteers) v.capacity = 4;
  assert.ok((await planTours(s, opt)).unserved.every(x => x.reason === 'capacity'));
});

test('routes: close to the true optimum on small random nights', () => {
  const rand = rng(7);
  let worst = 1, total = 0;
  for (let n = 0; n < 40; n++) {
    const at = Array.from({ length: 7 }, () => [rand() * 30, rand() * 30]);
    const minutes = at.map(a => at.slice(0, 5).map(b => Math.hypot(a[0] - b[0], a[1] - b[1])));
    const p: Problem = { start: 0, minutes, windows: at.slice(0, 5).map(() => { const from = rand() * 40; return { from, to: from + 120 }; }),
      vehicles: [{ site: 5, capacity: 10, from: 0, to: 300 }, { site: 6, capacity: 10, from: 0, to: 300 }] };
    const jobs = Array.from({ length: 4 }, (_, i): Job => ({ b: { id: `B${i}`, quantity: 5 } as Job['b'], from: Math.floor(rand() * 2), to: 2 + Math.floor(rand() * 3), aboard: false }));
    let best = Infinity;
    const all = (routes: Visit[][], i: number) => {
      if (i === jobs.length) { best = Math.min(best, costOf(p, routes)); return; }
      routes.forEach((r, v) => { for (const x of placements(r, jobs[i])) if (drive(p, v, x)) all(routes.map((y, k) => (k === v ? x : y)), i + 1); });
    };
    all([[], []], 0);
    const mine = solve(p, jobs);
    assert.equal(mine.left.length, 0);
    assert.ok(mine.cost >= best - 1e-6, 'nothing beats the exhaustive search');
    worst = Math.max(worst, mine.cost / best);
    total += mine.cost / best;
  }
  assert.ok(total / 40 < 1.03 && worst < 1.2, `mean ${(total / 40).toFixed(3)}, worst ${worst.toFixed(3)}`);
});

test('routes API: the matrix is asked for once a day, a volunteer sees only their own route, and a long claim holds', async () => {
  const city = memoryCity({ windowMs: null });
  let clock = now, asked = 0;
  const matrix: RouteMatrix = async (a, b) => { asked++; return { ...await straightLineMatrix(a, b), source: 'amazon-location' }; };
  const run = platform(service(city.store, { planning: 'async', clock: () => clock, fetchWeather: async fetchedAt => ({ minTempC: 8, source: 'open-meteo', fetchedAt }) }), city.store, { clock: () => clock, matrix, side: memorySide() });
  const actor = { role: 'volunteer' as const, tenant: 'ranchi', userId: 'vol-aman' };
  const mine = await run({ action: 'tours', actor, volunteerId: 'vol-riya' }) as TourPlan;
  assert.deepEqual(mine.tours.map(t => t.volunteerId), ['vol-aman']);
  await run({ action: 'tours' });
  assert.equal(asked, 1);
  await assert.rejects(run({ action: 'tours', actor: { role: 'viewer', tenant: 'ranchi' } }) as Promise<unknown>, /FORBIDDEN/);
  await run({ action: 'claim', target: 'B1', volunteerId: 'vol-aman', requestId: 'r', holdMinutes: 60 });
  clock = '2026-12-19T13:50:00.000Z';
  await run({ action: 'tick' });
  assert.equal(((await run({ action: 'state' })) as State).bundles[0].status, 'claimed', 'still held after 50 minutes');
  clock = '2026-12-19T14:01:00.000Z';
  await run({ action: 'tick' });
  const s = (await run({ action: 'state' })) as State;
  assert.equal(s.bundles[0].status, 'available');
  assert.ok(s.events.some(e => /within 60 minutes/.test(e.text)));
});

test('a broken matrix service falls back to straight lines', async () => {
  const matrix = savedMatrix(memorySide(), 'live', async (a, b) => ({ minutes: a.map(() => b.map(() => NaN)), km: [], source: 'amazon-location' }));
  const plan = await planTours(night(), { ...opt, matrix });
  assert.equal(plan.source, 'straight-line');
});
