import { randomUUID } from 'node:crypto';

const api = (process.argv[2] || process.env.API_URL || '').replace(/\/$/, '');
if (!api) throw new Error('Pass the API URL as an argument or set API_URL.');
const state = await fetch(api + '/state').then(r => r.json());
const bundle = state.bundles.find(b => b.status === 'available' && b.shelterId);
if (!bundle) throw new Error('No available assigned bundle. Race test will not reset live data.');
const url = api + '/bundles/' + encodeURIComponent(bundle.id);
const results = await Promise.all(Array.from({ length: 100 }, async (_, i) => {
  const volunteerId = state.volunteers[i % state.volunteers.length].id;
  const res = await fetch(url + '/claim', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ volunteerId, requestId: randomUUID() }), signal: AbortSignal.timeout(30000)
  });
  const body = await res.json();
  if (res.status === 200 && body.status === 'claimed' && body.id === bundle.id && body.volunteerId === volunteerId) return true;
  if (res.status === 409 && body.error === 'ALREADY_CLAIMED') return false;
  throw new Error('Unexpected claim response ' + res.status + ' ' + JSON.stringify(body));
}));
const wins = results.filter(Boolean).length;
console.log(`${wins} succeeded, ${results.length - wins} rejected`);
if (wins !== 1) process.exitCode = 1;
