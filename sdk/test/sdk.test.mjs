import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { verifyWebhook, WarmRoute, WarmRouteError } from '../dist/index.js';

test('the generated client against the real local API, webhooks included', async t => {
  const port = 8911;
  const api = spawn(process.execPath, ['../backend/dist/backend/scripts/local.js'], { env: { ...process.env, PORT: String(port), PLAN_WINDOW_MS: '50' }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => api.kill());
  await once(api.stdout, 'data');
  const baseUrl = `http://127.0.0.1:${port}`;
  const wr = new WarmRoute({ baseUrl, retries: 1 });

  let secret = '';
  const got = [];
  let arrived;
  const waiting = new Promise(r => { arrived = r; });
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    got.push(await verifyWebhook(secret, req.headers, body));
    res.writeHead(204).end();
    arrived();
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());

  const hook = await wr.addWebhook({ url: `http://127.0.0.1:${server.address().port}`, events: ['bundle.claimed'] });
  secret = hook.secret;
  const bundle = await wr.claimBundle('B1', { volunteerId: 'vol-riya' });
  assert.equal(bundle.status, 'claimed');
  await waiting;
  assert.deepEqual([got[0].type, got[0].data], ['bundle.claimed', { bundleId: 'B1' }]);

  await assert.rejects(wr.claimBundle('B1', { volunteerId: 'vol-aman' }), e => e instanceof WarmRouteError && e.code === 'ALREADY_CLAIMED' && !!e.details.alternativeBundleId);
  assert.match(await wr.getNeedsCsv(), /^shelter_id,/);
  assert.equal((await wr.getCosts()).source, 'metered');
  const viewer = new WarmRoute({ baseUrl, demo: { role: 'viewer' } });
  await assert.rejects(viewer.listWebhooks(), e => e.status === 403);
});

test('a retry sends the same requestId, so it cannot apply twice', async () => {
  const ids = [];
  const wr = new WarmRoute({ baseUrl: 'https://example.org', fetch: async (_, o) => {
    ids.push(JSON.parse(o.body).requestId);
    if (ids.length < 3) throw new Error('lost');
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  } });
  await wr.recordDonation('sh-a', { item: 'blanket', quantity: 5 });
  assert.equal(new Set(ids).size, 1);
  assert.equal(ids.length, 3);
});

test('verifyWebhook: the published Standard Webhooks example, a changed body and an old message', async () => {
  const secret = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
  const headers = { 'webhook-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek', 'webhook-timestamp': '1614265330', 'webhook-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=' };
  const body = '{"test": 2432232314}';
  assert.equal((await verifyWebhook(secret, headers, body, Infinity)).id, headers['webhook-id']);
  await assert.rejects(verifyWebhook(secret, headers, body + ' ', Infinity), /does not match/);
  await assert.rejects(verifyWebhook(secret, headers, body), /too old/);
});
