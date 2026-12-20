import { AppConfigDataClient, GetLatestConfigurationCommand, StartConfigurationSessionCommand } from '@aws-sdk/client-appconfigdata';
import { DEFAULT_FLAGS, readFlags, type FlagSource } from '../../shared/engine/flags';
import type { Flags } from '../../shared/contract';
import { log } from './obs';

/*
 * Feature flags from AWS AppConfig. Each warm function asks for changes once a minute. When AppConfig cannot
 * be reached the last known flags stay in force, or the defaults, which keep every experiment off.
 */
type Send = (command: StartConfigurationSessionCommand | GetLatestConfigurationCommand) => Promise<Record<string, unknown>>;
const POLL_MS = 60_000;

export function pollFlags(send: Send, now: () => number = Date.now): () => Promise<Flags> {
  let flags = DEFAULT_FLAGS;
  let token: string | undefined;
  let next = 0;
  let asking: Promise<void> | undefined;
  async function ask() {
    const env = process.env;
    try {
      token ??= (await send(new StartConfigurationSessionCommand({ ApplicationIdentifier: env.APPCONFIG_APP, EnvironmentIdentifier: env.APPCONFIG_ENV,
        ConfigurationProfileIdentifier: env.APPCONFIG_PROFILE, RequiredMinimumPollIntervalInSeconds: 60 }))).InitialConfigurationToken as string;
      const out = await send(new GetLatestConfigurationCommand({ ConfigurationToken: token }));
      token = out.NextPollConfigurationToken as string;
      const body = out.Configuration as Uint8Array | undefined;
      // An empty answer means nothing has changed.
      if (body?.length) flags = readFlags(JSON.parse(new TextDecoder().decode(body)));
    } catch (e) {
      token = undefined; // tokens can be used once and expire after a day
      log('WARN', 'AppConfig unavailable; keeping the flags we have', { error: e instanceof Error ? e.message : String(e) });
    }
    next = now() + POLL_MS;
  }
  return async () => {
    if (now() >= next) await (asking ??= ask().finally(() => { asking = undefined; }));
    return flags;
  };
}

let shared: (() => Promise<Flags>) | undefined;
export function appConfigFlags(): FlagSource {
  if (!process.env.APPCONFIG_APP) return { source: 'appconfig', get: async () => DEFAULT_FLAGS };
  const client = new AppConfigDataClient({ requestHandler: { requestTimeout: 2000 } });
  shared ??= pollFlags(c => client.send(c as never) as unknown as Promise<Record<string, unknown>>);
  return { source: 'appconfig', get: shared };
}
