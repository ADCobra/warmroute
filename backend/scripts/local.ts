import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { CostDay, JournalEntry } from '../../shared/contract';
import { http } from '../src/handler';
import { sendOverHttps } from '../src/webhooks';
import { CORS_HEADERS } from '../../shared/engine/http';
import { service } from '../../shared/engine/service';
import { memoryCity } from './memory';
import { tableSide } from '../../shared/engine/side';
import { platform } from '../../shared/engine/platform';
import { DEFAULT_TENANT, TENANT_IDS } from '../../shared/engine/seed';
import { dayOf, usdFor } from '../../shared/engine/finops';
import { experimentFrom, sideFlags } from '../../shared/engine/flags';
import { eventsOf } from '../../shared/engine/webhooks';
import { savedReplies } from './replies';

// The production write path on this machine: one item per bundle, and an optimiser that runs a second later.
const { store, table } = memoryCity({
  windowMs: Number(process.env.PLAN_WINDOW_MS || 1000),
  experiment: (pk, at) => experimentFrom(flags)(pk, at),
  // Webhooks go out after the write, as the stream does on AWS.
  onRows: rows => {
    for (const r of rows) if (r.kind === 'journal') void run.announce(String(r.demo), eventsOf({ ...(r.entry as JournalEntry), id: r.sk })).catch(console.error);
  },
});
const side = tableSide(table);
const flags = sideFlags(side);
const port = Number(process.env.PORT || 8787);
// Delivery photos, as in S3: the app uploads to the address it is given, and the engine only keeps the key.
const photos = new Map<string, Buffer>();
const photoUrl = async (key: string) => `http://127.0.0.1:${port}/_photos/${key}`;
const MAX_PHOTO = 10_000_000;
const engine = service(store, { planning: 'async', photos: { uploadUrl: photoUrl, viewUrl: photoUrl } });
// What each city really used on this machine, priced like AWS.
const bill = new Map<string, CostDay>();
const run = platform(engine, store, {
  cell: { id: 'local', region: 'this computer', tenants: TENANT_IDS }, side, flags, sendHook: sendOverHttps(true), localHooks: true,
  ...(process.env.CLAUDE_REPLIES && savedReplies(process.env.CLAUDE_REPLIES)),
  metered: tenant => [...bill].filter(([k]) => k.startsWith(tenant + '|')).map(([, x]) => x),
});
createServer(async (req, res) => {
  if (req.url!.startsWith('/_photos/')) return servePhoto(req, res);
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) body += chunk;
  if (req.url === '/_units') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(table.units)); return; }
  const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const before = { ...table.units };
  const started = Date.now();
  const path = req.url!.split('?')[0];
  const result = await http({
    requestContext: { http: { method: req.method!, path } },
    queryStringParameters: Object.fromEntries(new URL(req.url!, 'http://local').searchParams),
    headers, body
  }, run, 'In-memory table');
  if (req.method !== 'OPTIONS') {
    const day = dayOf(new Date().toISOString());
    const key = `${headers['x-warmroute-tenant'] ?? DEFAULT_TENANT}|${day}`;
    const x = bill.get(key) ?? { day, requests: 0, deliveries: 0, readUnits: 0, writeUnits: 0, usd: 0 };
    const used = { requests: 1, readUnits: table.units.read - before.read, writeUnits: table.units.write - before.write };
    bill.set(key, { day, requests: x.requests + 1, readUnits: x.readUnits + used.readUnits, writeUnits: x.writeUnits + used.writeUnits,
      deliveries: x.deliveries + Number(path.endsWith('/deliver') && result.statusCode === 200), usd: x.usd + usdFor(used, Date.now() - started) });
  }
  res.writeHead(result.statusCode, result.headers);
  res.end(result.body);
}).listen(port, '127.0.0.1', () => console.log('In-memory API http://127.0.0.1:' + port));

async function servePhoto(req: IncomingMessage, res: ServerResponse) {
  const key = req.url!.slice('/_photos/'.length);
  const cors = { ...CORS_HEADERS, 'access-control-allow-methods': 'GET,PUT,OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
  if (req.method === 'PUT') {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of req) { size += part.length; if (size <= MAX_PHOTO) parts.push(part); }
    if (size <= MAX_PHOTO) photos.set(key, Buffer.concat(parts));
    res.writeHead(size <= MAX_PHOTO ? 200 : 413, cors); res.end();
    return;
  }
  const photo = photos.get(key);
  res.writeHead(photo ? 200 : 404, { ...cors, 'content-type': 'image/jpeg' });
  res.end(photo);
}
setInterval(() => { for (const tenant of TENANT_IDS) engine({ action: 'tick', tenant }).catch(console.error); }, 60000);
