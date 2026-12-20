import { useEffect, useMemo, useState } from 'react';
import type { RouteInfo, State } from '../../shared/contract';
import { api } from './api';

/*
 * Road routes for every pick-up point → shelter leg in the plan, from Amazon Location
 * Service through the API (a straight-line estimate in the browser demo). Legs are fetched
 * once and shared by the map and the volunteer phones.
 */

const cache = new Map<string, RouteInfo>();
const pending = new Set<string>();
export const legKey = (pointId: string, shelterId: string) => `${pointId}|${shelterId}`;

export function useRoutes(state: State | null) {
  const [version, setVersion] = useState(0);
  const legs = new Set<string>();
  for (const b of state?.bundles ?? []) if (b.shelterId) legs.add(legKey(b.pointId, b.shelterId));
  const wanted = [...legs].sort().join(',');

  useEffect(() => {
    for (const key of wanted ? wanted.split(',') : []) {
      if (cache.has(key) || pending.has(key)) continue;
      pending.add(key);
      const [pointId, shelterId] = key.split('|');
      api
        .route({ pointId, shelterId })
        .then((r) => {
          cache.set(key, r);
          setVersion((v) => v + 1);
        })
        .catch(() => {}) // offline or older backend: the map keeps straight lines
        .finally(() => pending.delete(key));
    }
  }, [wanted]);

  // A new Map only when a leg arrives, so the map redraws then and not on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => new Map(cache), [version, wanted]);
}

/** 'amazon-location' when at least one leg came back as a road route. */
export function routeSource(routes: Map<string, RouteInfo>) {
  return [...routes.values()].some((r) => r.source === 'amazon-location') ? 'amazon-location' : 'straight-line';
}
