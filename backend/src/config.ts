import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';

/*
 * Secrets stay in AWS Systems Manager Parameter Store as encrypted values. The function gets only the
 * parameter's name, reads it on first use and refreshes it every 5 minutes, so a rotated secret is
 * picked up without a deploy.
 */
const REFRESH_MS = 5 * 60_000;
const cache = new Map<string, { value: string; at: number }>();
let ssm: SSMClient | undefined;

export async function secret(name: string | undefined): Promise<string | undefined> {
  if (!name) return undefined;
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < REFRESH_MS) return hit.value;
  ssm ??= new SSMClient({});
  // If this fails the request fails too: an unreadable secret must never mean "accept unsigned".
  const out = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
  const value = out.Parameter?.Value;
  if (!value) throw new Error(`Parameter ${name} is empty`);
  cache.set(name, { value, at: Date.now() });
  return value;
}

export function cell() {
  const env = process.env;
  if (!env.CELL_ID || !env.CELL_TENANTS) return undefined;
  return { id: env.CELL_ID, region: env.AWS_REGION ?? 'ap-south-1', tenants: env.CELL_TENANTS.split(',').map(x => x.trim()).filter(Boolean) };
}
