import { lookup } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
import { tableSide } from '../../shared/engine/side';
import { deliver, privateAddress, wants, type SendHook, type StoredWebhook, type WebhookJob } from '../../shared/engine/webhooks';
import { kmsCipher, sqsHooks } from './aws';
import { appConfigFlags } from './flags';
import { log, metrics } from './obs';
import { tenantOf } from './stream';
import { tenantTable } from './tenantAccess';

/*
 * The webhook sender, behind its own Amazon SQS queue. A partner's slow or broken server can only hold up
 * this function, never a claim. A message without a webhook id is first split into one per webhook, so
 * each is retried alone.
 */
const TIMEOUT_MS = 5000;

/** Checks the address the name really resolves to, at the moment of connecting, so a name cannot point inside our network. */
const publicOnly = ((host, options, done) => lookup(host, { ...options, all: true }, (err, found) => {
  if (err) return done(err, '', 4);
  const bad = found.find(x => privateAddress(x.address));
  if (bad || !found.length) return done(new Error('PRIVATE_ADDRESS'), '', 4);
  if ((options as { all?: boolean }).all) return (done as unknown as (e: null, a: typeof found) => void)(null, found);
  done(null, found[0].address, found[0].family);
})) as LookupFunction;

/** Never follows a redirect and never reads more than the status. `allowLocal` is for the local server. */
export function sendOverHttps(allowLocal = false): SendHook {
  return (url, headers, body) => new Promise((resolve, reject) => {
    const local = allowLocal && /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url);
    const req = (local ? httpRequest : httpsRequest)(url, { method: 'POST', headers: { ...headers, 'content-length': Buffer.byteLength(body) }, timeout: TIMEOUT_MS, ...(!local && { lookup: publicOnly }) }, res => {
      res.destroy();
      resolve({ status: res.statusCode ?? 0 });
    });
    const limit = setTimeout(() => req.destroy(new Error('TIMEOUT')), TIMEOUT_MS);
    req.on('close', () => clearTimeout(limit));
    req.on('timeout', () => req.destroy(new Error('TIMEOUT')));
    req.on('error', reject);
    req.end(body);
  });
}

export async function handler(event: { Records: { messageId: string; body: string }[] }) {
  const flags = appConfigFlags();
  const enqueue = sqsHooks(process.env.HOOK_QUEUE_URL!);
  const send = sendOverHttps();
  let sent = 0;
  const failures: { itemIdentifier: string }[] = [];
  await Promise.all(event.Records.map(async r => {
    try {
      const job = JSON.parse(r.body) as WebhookJob;
      const tenant = tenantOf(job.pk);
      const side = tableSide(tenantTable(tenant));
      // Switching the flag off drops events instead of piling them up.
      if (!(await flags.get(job.pk)).webhooks.enabled) return;
      if (!job.hookId) {
        const hooks = (await side.list<StoredWebhook>(job.pk, 'HOOK')).filter(h => wants(h, job.event));
        await Promise.all(hooks.map(h => enqueue({ ...job, hookId: h.id })));
        return;
      }
      const hook = await side.get<StoredWebhook>(job.pk, 'HOOK', job.hookId);
      if (!hook || (!hook.active && job.event.type !== 'webhook.test')) return;
      if (!await deliver(hook, job.event, job.pk, { side, cipher: kmsCipher(process.env.FIELD_KEY_ARN!, tenant), send })) throw new Error('not accepted');
      sent++;
    } catch (e) {
      log('WARN', 'webhook not delivered', { messageId: r.messageId, error: e instanceof Error ? e.message : String(e) });
      failures.push({ itemIdentifier: r.messageId });
    }
  }));
  metrics('webhooks', { WebhooksSent: { value: sent, unit: 'Count' }, WebhookFailures: { value: failures.length, unit: 'Count' } });
  return { batchItemFailures: failures };
}
