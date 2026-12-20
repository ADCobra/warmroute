import { useSyncExternalStore } from 'react';
import type { Role } from '../../shared/contract';

/*
 * Who this browser acts as: which NGO network (tenant) and which role. In AWS with AuthMode=cognito
 * these come from the signed-in user's Cognito token (custom:tenant and the user's group) and the
 * headers below are ignored; in the demo they are picked on the Platform page.
 */

export interface Identity { tenant: string; role: Role; userId?: string }
const KEY = 'warmroute.identity';
const DEFAULT: Identity = { tenant: 'ranchi', role: 'coordinator' };
const listeners = new Set<() => void>();

let current: Identity = (() => {
  try {
    return { ...DEFAULT, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Identity>) };
  } catch {
    return DEFAULT;
  }
})();

export const identity = () => current;

export function setIdentity(next: Identity) {
  current = next;
  localStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach((fn) => fn());
}

export function useIdentity() {
  return useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, () => current);
}

/** No headers at all for the default (Ranchi coordinator), so the API behaves exactly as before. */
export function identityHeaders(): Record<string, string> {
  if (current.tenant === DEFAULT.tenant && current.role === DEFAULT.role) return {};
  return {
    'x-warmroute-tenant': current.tenant,
    'x-warmroute-role': current.role,
    ...(current.userId ? { 'x-warmroute-user': current.userId } : {}),
  };
}
