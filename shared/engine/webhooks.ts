import { WEBHOOK_EVENTS, type ExperimentResult, type JournalEntry, type StockAlert, type WebhookDelivery, type WebhookEventType, type WebhookInfo } from '../contract';
import { fromBase64, sealContext, toBase64, type FieldCipher } from './privacy';
import type { SideStore } from './side';

/*
 * Webhooks for partner NGOs, in the Standard Webhooks format (standardwebhooks.com), so any of its
 * libraries can check a signature. Each event carries ids and quantities, never a person's name. The
 * signing secret is sealed like any other private field and shown once, when the webhook is added.
 */
export const MAX_WEBHOOKS = 5;
export const MAX_FAILURES = 10;
const LOG_HOURS = 72;

/** What is stored: the secret only in sealed form. */
export interface StoredWebhook extends WebhookInfo { secret: string }
export interface WebhookEvent { id: string; type: WebhookEventType | 'webhook.test'; timestamp: string; data: Record<string, unknown> }
export type SendHook = (url: string, headers: Record<string, string>, body: string) => Promise<{ status: number }>;
/** One event for one webhook (or for all of a city's webhooks) on its way through the queue. */
export interface WebhookJob { pk: string; event: WebhookEvent; hookId?: string }

export const publicHook = ({ secret: _s, ...x }: StoredWebhook): WebhookInfo => x;
const sealFor = (pk: string) => sealContext(pk, 'webhook-secret');

export function newSecret() { return 'whsec_' + toBase64(globalThis.crypto.getRandomValues(new Uint8Array(24))); }

/** `v1,<base64 HMAC-SHA256 of "id.timestamp.body">`, as Standard Webhooks defines it. */
export async function signHook(secret: string, id: string, seconds: number, body: string) {
  const key = await globalThis.crypto.subtle.importKey('raw', fromBase64(secret.replace(/^whsec_/, '')) as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return 'v1,' + toBase64(new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${seconds}.${body}`))));
}

/** Why an address is refused, or undefined when it is fine. The sender checks the resolved address as well. */
export function badUrl(raw: unknown, allowLocal = false): string | undefined {
  let u: URL;
  try { u = new URL(String(raw)); } catch { return 'INVALID_URL'; }
  if (String(raw).length > 300 || u.username || u.password) return 'INVALID_URL';
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const local = host === 'localhost' || host === '127.0.0.1';
  if (local && allowLocal) return undefined;
  if (u.protocol !== 'https:' || (u.port && u.port !== '443')) return 'HTTPS_ONLY';
  if (local || !host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[') || /\.(local|internal|localhost|home|lan)$/.test(host)) return 'PRIVATE_ADDRESS';
  return undefined;
}
/** Addresses inside a private network, the machine itself or a cloud's metadata service. */
export function privateAddress(ip: string): boolean {
  const v4 = ip.replace(/^::ffff:/i, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) {
    const [a, b] = v4.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
  }
  // Only ordinary public IPv6 (2000::/3) is allowed, and not the ranges that wrap an IPv4 address.
  return !/^[23]/.test(ip) || /^(2002:|2001:0?:|2001::)/i.test(ip);
}

/** The public events behind one journal entry. */
export function eventsOf(entry: JournalEntry, stockAlerts: Pick<StockAlert, 'shelterId' | 'item' | 'covered' | 'need'>[] = []): WebhookEvent[] {
  const d = entry.data as { target?: string; item?: string; quantity?: number; people?: Record<string, number>; decision?: string; moves?: { bundleId: string; to?: string }[]; experiment?: ExperimentResult; alerts?: typeof stockAlerts };
  const id = (type: string, n = 0) => `msg_${(entry.id ?? `${entry.at}-${entry.seq}`).replace(/[^\w]/g, '')}_${type.replace(/\W/g, '')}${n || ''}`;
  const one = (type: WebhookEventType, data: Record<string, unknown>, n = 0): WebhookEvent => ({ id: id(type, n), type, timestamp: entry.at, data });
  const out: WebhookEvent[] = [];
  if (entry.action === 'claim') out.push(one('bundle.claimed', { bundleId: d.target }));
  if (entry.action === 'deliver') out.push(one('bundle.delivered', { bundleId: d.target }));
  if (entry.action === 'release') out.push(one('bundle.released', { bundleId: d.target }));
  if (entry.action === 'donation') out.push(one('donation.recorded', { shelterId: d.target, item: d.item, quantity: d.quantity }));
  if (entry.action === 'headcount') out.push(one('headcount.updated', { shelterId: d.target, people: Object.values(d.people ?? {}).reduce((a, b) => a + b, 0) }));
  if (entry.action === 'briefing-resolve' && d.decision === 'confirm') out.push(one('night_plan.approved', { planId: d.target }));
  if (entry.action === 'plan' && d.moves?.length) out.push(one('plan.changed', { moves: d.moves.map(m => ({ bundleId: m.bundleId, shelterId: m.to ?? null })) }));
  for (const [i, a] of (d.alerts ?? stockAlerts).entries()) out.push(one('stock.low', { shelterId: a.shelterId, item: a.item, covered: a.covered, need: a.need }, i + 1));
  return out;
}

export interface HookTools { side: SideStore; cipher: FieldCipher; send: SendHook; clock?: () => string }

export const wants = (h: WebhookInfo, e: WebhookEvent, only?: string) => (only ? h.id === only : h.active && h.events.includes(e.type as WebhookEventType));

/** Sends one event to one webhook and records how it went. Returns false when it should be tried again. */
export async function deliver(hook: StoredWebhook, event: WebhookEvent, pk: string, t: HookTools): Promise<boolean> {
  const at = (t.clock ?? (() => new Date().toISOString()))();
  const seconds = Math.floor(Date.parse(at) / 1000);
  const body = JSON.stringify({ type: event.type, timestamp: event.timestamp, data: event.data });
  const started = Date.now();
  let status = 0, note: string | undefined;
  try {
    const secret = await t.cipher.open(hook.secret, sealFor(pk));
    ({ status } = await t.send(hook.url, { 'content-type': 'application/json', 'user-agent': 'WarmRoute-Webhooks/1',
      'webhook-id': event.id, 'webhook-timestamp': String(seconds), 'webhook-signature': await signHook(secret, event.id, seconds, body) }, body));
  } catch (e) {
    note = (e instanceof Error ? e.message : String(e)).slice(0, 120);
  }
  const ok = status >= 200 && status < 300;
  const log: WebhookDelivery = { at, webhookId: hook.id, type: event.type, messageId: event.id, ok, status, ms: Date.now() - started, ...(note && { note }) };
  await t.side.put(pk, 'HOOKLOG', `${at}#${globalThis.crypto.randomUUID().slice(0, 6)}`, log, LOG_HOURS);
  // Read again: it may have been removed while we were sending.
  const now = await t.side.get<StoredWebhook>(pk, 'HOOK', hook.id);
  const failures = ok ? 0 : (now?.failures ?? 0) + 1;
  if (now && failures !== now.failures) await t.side.put(pk, 'HOOK', hook.id, { ...now, failures, active: now.active && failures < MAX_FAILURES });
  // 410 means "stop sending". Other failures are worth another try.
  return ok || status === 410 || !now;
}

/** Without a queue (the demo and the local server): send now, once. */
export async function dispatch(jobs: WebhookJob[], t: HookTools) {
  for (const { pk, event, hookId } of jobs) {
    for (const h of (await t.side.list<StoredWebhook>(pk, 'HOOK')).filter(x => wants(x, event, hookId))) await deliver(h, event, pk, t);
  }
}

export const sealSecret = (cipher: FieldCipher, pk: string, secret: string) => cipher.seal(secret, sealFor(pk));
export const validEvents = (x: unknown): x is WebhookEventType[] => Array.isArray(x) && x.length > 0 && x.length <= WEBHOOK_EVENTS.length && x.every(e => WEBHOOK_EVENTS.includes(e));
