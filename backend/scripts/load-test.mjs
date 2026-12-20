/*
 * Load test for the WarmRoute API. Opens a steady number of requests per second (so a slow server cannot
 * slow the test down and hide its own delay), in a realistic mix, and reports latency per operation.
 *   node scripts/load-test.mjs <api-url> [--rate 200] [--seconds 30] [--cities 50]
 * Each "city" is a private sandbox, so the test never touches the live demo.
 */
import { performance } from 'node:perf_hooks';
const [base = 'http://127.0.0.1:8787', ...rest] = process.argv.slice(2);
const opt = (name, d) => { const i = rest.indexOf('--' + name); return i < 0 ? d : Number(rest[i + 1]); };
const rate = opt('rate', 200), seconds = opt('seconds', 30), cities = opt('cities', 50);
const run = Math.random().toString(36).slice(2, 8);
const times = {}, codes = {};
let n = 0, behind = 0, unexpected = 0;

async function call(op, box, method, path, body) {
  const t = performance.now();
  let status = 0;
  let data;
  try {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-warmroute-sandbox': box }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    status = r.status;
    data = await r.json();
  } catch { /* counted as status 0 */ }
  (times[op] ??= []).push(performance.now() - t);
  codes[status] = (codes[status] ?? 0) + 1;
  if (status !== 200 && status !== 409) unexpected++;
  return { status, data };
}
const worlds = Array.from({ length: cities }, (_, i) => ({ box: `load-${run}-${i}`, held: [] }));
for (let i = 0; i < worlds.length; i += 10) {
  await Promise.all(worlds.slice(i, i + 10).map(async w => { w.state = (await call('warm-up', w.box, 'GET', '/state')).data; }));
}
delete times['warm-up'];
const warm = { ...codes };
for (const k of Object.keys(codes)) delete codes[k];
if (!warm[200]) throw new Error('The API did not answer: ' + JSON.stringify(warm));

const pick = xs => xs[Math.floor(Math.random() * xs.length)];
async function one() {
  const w = pick(worlds), id = `${run}-${++n}`, x = Math.random();
  const who = pick(w.state.volunteers).id;
  if (x < 0.4) return call('GET /state', w.box, 'GET', '/state');
  if (x < 0.65 || (x < 0.95 && !w.held.length)) {
    const b = pick(w.state.bundles);
    const r = await call('claim', w.box, 'POST', `/bundles/${b.id}/claim`, { volunteerId: who, requestId: id });
    if (r.status === 200) w.held.push({ id: b.id, who });
    return;
  }
  if (x < 0.95) {
    const h = w.held.splice(Math.floor(Math.random() * w.held.length), 1)[0];
    return call('release', w.box, 'POST', `/bundles/${h.id}/release`, { volunteerId: h.who, requestId: id });
  }
  return call('donation', w.box, 'POST', `/shelters/${pick(w.state.shelters).id}/external-donation`, { item: 'blanket', quantity: 1, requestId: id });
}
// The local server meters its in-memory table by DynamoDB's billing rules. On AWS, use the Cost by city query.
const meter = async () => { try { const r = await fetch(base + '/_units'); return r.ok ? await r.json() : undefined; } catch { return undefined; } };
const unitsBefore = await meter();
const total = rate * seconds, start = performance.now(), open = [];
for (let i = 0; i < total; i++) {
  const due = start + (i * 1000) / rate, wait = due - performance.now();
  if (wait > 1) await new Promise(r => setTimeout(r, wait)); else if (wait < -100) behind++;
  open.push(one());
}
await Promise.all(open);
const took = (performance.now() - start) / 1000;
const unitsAfter = await meter();
const per1000 = k => (unitsBefore && unitsAfter ? Math.round(((unitsAfter[k] - unitsBefore[k]) / total) * 1000) : undefined);
const p = (xs, q) => Math.round(xs[Math.min(xs.length - 1, Math.floor(xs.length * q))] * 10) / 10;
const row = (name, xs) => { xs.sort((a, b) => a - b); return { operation: name, requests: xs.length, p50: p(xs, .5), p95: p(xs, .95), p99: p(xs, .99), max: p(xs, 1) }; };
const report = { target: base, rate, seconds, cities, achievedRps: Math.round(total / took), startedLate: behind, statusCodes: codes, unexpected, readUnitsPer1000: per1000('read'), writeUnitsPer1000: per1000('write'),
  rows: [...Object.entries(times).map(([k, v]) => row(k, v)), row('all', Object.values(times).flat())] };
console.table(report.rows);
console.log(JSON.stringify({ ...report, rows: undefined }));
if (unexpected) process.exitCode = 1;
