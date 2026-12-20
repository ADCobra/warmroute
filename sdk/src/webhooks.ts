/*
 * Checks a webhook in the Standard Webhooks format (https://www.standardwebhooks.com). Uses Web Crypto, so it
 * works in Node 20+, Deno, Bun, Cloudflare Workers and AWS Lambda.
 */
export type WebhookHeaders = Headers | Record<string, string | string[] | undefined>;

const decode = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

/**
 * Returns the event when the signature is right and the message is recent; throws otherwise.
 * `body` must be the raw text exactly as it arrived, before any JSON parsing.
 */
export async function verifyWebhook(secret: string, headers: WebhookHeaders, body: string, toleranceSeconds = 300): Promise<{ id: string; type: string; timestamp: string; data: Record<string, unknown> }> {
  const get = (k: string) => {
    const v = headers instanceof Headers ? headers.get(k) : headers[k];
    return (Array.isArray(v) ? v[0] : v) ?? '';
  };
  const id = get('webhook-id'), sent = get('webhook-timestamp');
  if (!id || !/^\d+$/.test(sent)) throw new Error('Missing webhook headers');
  if (Math.abs(Date.now() / 1000 - Number(sent)) > toleranceSeconds) throw new Error('Webhook is too old or from the future');
  const key = await crypto.subtle.importKey('raw', decode(secret.replace(/^whsec_/, '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const signed = new TextEncoder().encode(`${id}.${sent}.${body}`);
  for (const part of get('webhook-signature').split(' ')) {
    const [version, signature] = part.split(',');
    if (version !== 'v1' || !signature) continue;
    let bytes: Uint8Array<ArrayBuffer>;
    try { bytes = decode(signature); } catch { continue; }
    // subtle.verify compares in constant time.
    if (await crypto.subtle.verify('HMAC', key, bytes, signed)) return { id, ...(JSON.parse(body) as { type: string; timestamp: string; data: Record<string, unknown> }) };
  }
  throw new Error('Webhook signature does not match');
}
