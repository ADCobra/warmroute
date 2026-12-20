// k6 load test for the WarmRoute API. Each virtual user gets a private sandbox, so the shared demo
// is untouched. It checks the SLOs from docs/slo.md as k6 thresholds: the run fails if they are missed.
//
//   k6 run -e API=https://<id>.execute-api.ap-south-1.amazonaws.com scripts/load.k6.js
//   k6 run -e API=http://127.0.0.1:8787 -e PROFILE=smoke scripts/load.k6.js
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const API = __ENV.API || 'http://127.0.0.1:8787';
const PROFILE = __ENV.PROFILE || 'night';
const doubleClaims = new Counter('double_claims');

const profiles = {
  smoke: { vus: 2, duration: '20s' },
  // A cold evening: volunteers ramp up after 7 PM, then a burst when an alert goes out.
  night: { stages: [{ duration: '1m', target: 20 }, { duration: '3m', target: 60 }, { duration: '30s', target: 150 }, { duration: '1m', target: 0 }] },
};

export const options = {
  ...profiles[PROFILE],
  thresholds: {
    // SLO: 99.5% of requests succeed (4xx from lost races are expected and counted as success here).
    'http_req_failed{expected:no}': ['rate<0.005'],
    // SLO: p95 under 800 ms for reads, 1.5 s for claims.
    'http_req_duration{kind:state}': ['p(95)<800'],
    'http_req_duration{kind:claim}': ['p(95)<1500'],
    double_claims: ['count==0'],
  },
};

const vols = ['vol-riya', 'vol-aman', 'vol-sana', 'vol-kabir'];

export default function () {
  const sandbox = `k6-${__VU}`;
  const headers = { 'content-type': 'application/json', 'x-warmroute-sandbox': sandbox };
  const state = http.get(`${API}/state`, { headers, tags: { kind: 'state', expected: 'no' } });
  check(state, { 'state 200': r => r.status === 200 });
  const s = state.json();
  const open = (s.bundles || []).filter(b => b.status === 'available' && b.shelterId);
  if (!open.length) {
    http.post(`${API}/demo/reset`, '{}', { headers, tags: { kind: 'reset', expected: 'no' } });
    return;
  }
  const b = open[Math.floor(Math.random() * open.length)];
  // Two volunteers race for the same bundle: exactly one may win.
  const reqs = vols.slice(0, 2).map((v, i) => ['POST', `${API}/bundles/${b.id}/claim`,
    JSON.stringify({ volunteerId: v, requestId: `${__VU}-${__ITER}-${i}` }), { headers, tags: { kind: 'claim' }, responseCallback: http.expectedStatuses(200, 409) }]);
  const res = http.batch(reqs);
  const wins = res.filter(r => r.status === 200).length;
  if (wins > 1) doubleClaims.add(1);
  check(res, { 'one winner': () => wins === 1 });
  sleep(0.5 + Math.random());
}
