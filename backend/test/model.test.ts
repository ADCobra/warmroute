import { test } from 'node:test';
import assert from 'node:assert/strict';
import { service, ApiFailure } from '../../shared/engine/service';
import { memoryStore } from '../../shared/engine/memoryStore';
import { rng } from '../../shared/engine/demand';
import type { Store } from '../../shared/engine/types';
import { modelCheck } from '../../shared/engine/modelcheck';

/*
 * Exhaustive model check of the claim protocol: the same state machine as formal/ClaimProtocol.tla,
 * explored breadth-first over EVERY interleaving of 3 phones with up to 2 lost acknowledgements.
 * (TLC needs Java; this runs with the other tests.) A mutation check then removes the revision
 * condition from the write and confirms the checker finds the double claim, so it is not vacuous.
 */

test('model check: every interleaving of 3 phones with lost acknowledgements has one winner and always terminates', () => {
  const r = modelCheck({ phones: 3, maxLost: 2 });
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(modelCheck({ phones: 4, maxLost: 1 }).ok);
  assert.ok(r.states > 50, `explored ${r.states} states`);
});

test('model check finds the bug if the write forgets the revision condition (mutation check)', () => {
  const r = modelCheck({ checkRevision: false });
  assert.equal(r.ok, false);
  assert.ok(r.trace!.length >= 3, 'a counterexample trace is given');
});

test('property: random schedules against the real engine never double-claim, with retries after lost replies', async () => {
  for (let trial = 0; trial < 25; trial++) {
    const r = rng(1000 + trial);
    const base = memoryStore();
    let lostLeft = 3;
    // A store that sometimes commits and then "loses the reply", and yields between steps.
    const store: Store = {
      name: 'property',
      read: async pk => { await new Promise(res => setImmediate(res)); return base.read(pk); },
      receipt: k => base.receipt(k),
      async save(prev, nxt, rc, g) {
        await new Promise(res => setTimeout(res, r() * 2));
        const ok = await base.save(prev, nxt, rc, g);
        if (ok && lostLeft > 0 && r() < 0.3) { lostLeft--; throw new Error('lost reply'); }
        return ok;
      },
    };
    const run = service(store, { clock: () => '2026-12-18T12:00:00.000Z', fetchWeather: async () => ({ minTempC: 8, source: 'fallback', fetchedAt: '' }), wait: async () => {} });
    await run({ action: 'state' }).catch(() => run({ action: 'state' }));
    const vols = ['vol-riya', 'vol-aman', 'vol-sana', 'vol-kabir'];
    const n = 4 + Math.floor(r() * 12);
    const answers = await Promise.all(Array.from({ length: n }, async (_, i) => {
      for (;;) {
        try { await run({ action: 'claim', target: 'B2', volunteerId: vols[i % 4], requestId: `t${trial}-${i}` }); return vols[i % 4]; }
        catch (e) { if (e instanceof ApiFailure && e.status === 409) return null; if (e instanceof ApiFailure) throw e; }
      }
    }));
    const winners = answers.filter(Boolean);
    assert.equal(winners.length, 1, `trial ${trial}`);
    const owner = (await base.read('live'))!.state.bundles.find(b => b.id === 'B2')!.volunteerId;
    assert.equal(owner, winners[0]);
  }
});
