const api = (process.argv[2] || process.env.API_URL || '').replace(/\/$/, '');
if (!api) throw new Error('Pass the API URL as an argument or set API_URL.');
const reset = process.argv.includes('--reset');
const res = await fetch(api + (reset ? '/demo/reset' : '/state'), { method: reset ? 'POST' : 'GET' });
if (!res.ok) throw new Error(await res.text());
const s = await res.json();
console.log(s.shelters.length, 'shelters,', s.points.length, 'points,', s.volunteers.length, 'volunteers');
for (const item of ['blanket', 'jacket']) {
  console.log(item, s.bundles.filter(b => b.item === item).reduce((n, b) => n + b.quantity, 0));
}
