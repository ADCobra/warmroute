import { service } from '../../shared/engine/service';
import { platform } from '../../shared/engine/platform';
import { deltaOf } from '../../shared/engine/delta';
import type { State } from '../../shared/contract';
import type { Row } from '../../shared/engine/entities';
import { memoryCity } from './memory';

/*
 * Measures what one delivered bundle uses, for the cost model (docs/cost-model.md). It plays one night in
 * one city through the production write path, on a table metered by DynamoDB's billing rules.
 * The night: every bundle is claimed, picked up and delivered; 1 claim in 10 is cancelled and claimed
 * again; 3 donations, 3 headcounts and 3 forecast checks; everyone opens the app twice.
 */
const SCREENS = 10; // phones and screens watching this city at once (an assumption)
const SWEEP_EVERY = 1;

async function main() {
  let now = Date.parse('2026-12-18T11:00:00Z');
  const clock = () => new Date(now).toISOString();
  let pushes = 0, pushedBytes = 0, entries = 0;
  const city = memoryCity({ windowMs: null, clock, nowMs: () => now, wait: async () => {}, onRows: (rows: Row[]) => {
    entries += rows.filter(r => r.kind === 'journal').length;
    if (rows.every(r => r.sk === 'R')) return;
    pushes++;
    pushedBytes += JSON.stringify(deltaOf(rows)).length;
  } });
  const run = service(city.store, { planning: 'async', clock, fetchWeather: async fetchedAt => ({ minTempC: 8, source: 'open-meteo', fetchedAt }) });
  const app = platform(run, city.store, { clock });
  let requests = 0;
  const call = async (op: object) => { requests++; now += 20_000; const r = await app(op as never); await city.flush(); return r; };
  const first = await app({ action: 'state' }) as State;
  Object.assign(city.table.units, { read: 0, write: 0, streamed: 0 });
  pushes = pushedBytes = entries = 0;

  for (let i = 0; i < SCREENS * 2; i++) await call({ action: 'state' });
  for (const [i, id] of ['sh-a', 'sh-b', 'sh-c'].entries()) {
    await call({ action: 'headcount', target: id, people: { adults: 20 + i, children: 5, elderly: 5 }, kind: 'indoor', requestId: 'h' + i });
    await call({ action: 'donation', target: id, item: 'blanket', quantity: 5, requestId: 'd' + i });
    await run({ action: 'forecast-check', minTempC: 8 - i });
    await city.flush();
  }
  let delivered = 0, turn = 0;
  for (let round = 0; round < 3; round++) {
    const s = await app({ action: 'state' }) as State;
    for (const b of s.bundles.filter(x => x.status === 'available' && x.shelterId)) {
      const v = first.volunteers[turn++ % first.volunteers.length].id;
      const base = { target: b.id, volunteerId: v };
      await call({ action: 'claim', ...base, requestId: 'c' + turn });
      if (turn % 10 === 0) { await call({ action: 'release', ...base }); await call({ action: 'claim', ...base, requestId: 'c2' + turn }); }
      await call({ action: 'pickup', ...base });
      await call({ action: 'deliver', ...base, requestId: 'x' + turn });
      delivered++;
    }
  }
  const { read, write } = city.table.units;
  // The sweep is counted per city and minute in the model, so measure one by itself.
  const before = { ...city.table.units };
  await run({ action: 'tick' });
  const sweep = city.table.units.read - before.read;
  const per = (n: number) => Math.round((n / delivered) * 100) / 100;
  console.log(JSON.stringify({ delivered, requests, perDelivery: { requests: per(requests), readUnits: per(read), writeUnits: per(write), pushes: per(pushes),
    wsMessages: per(pushes * SCREENS), journalEntries: per(entries) }, bytesPerPush: Math.round(pushedBytes / pushes), stateBytes: JSON.stringify(await app({ action: 'state' })).length,
    sweepReadUnits: sweep, sweepEveryMinutes: SWEEP_EVERY }, null, 2));
}
void main();
