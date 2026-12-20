import type { Matrix, RouteMatrix, RoutePlanner } from './types';
import type { SideStore } from './side';
import { sha256 } from './integrations';
import { distanceKm } from './allocate';

/** Average city driving speed used for straight-line estimates. */
const CITY_KMH = 25;

/** Fallback when Amazon Location Service is not available (and in the browser demo). */
export const straightLine: RoutePlanner = async (from, to) => {
  const km = distanceKm(from, to);
  return {
    path: [[from.lat, from.lng], [to.lat, to.lng]],
    distanceKm: Math.round(km * 10) / 10,
    durationMin: Math.max(1, Math.round((km / CITY_KMH) * 60)),
    source: 'straight-line',
  };
};

export const straightLineMatrix: RouteMatrix = async (from, to) => {
  const km = from.map(a => to.map(b => distanceKm(a, b)));
  return { km, minutes: km.map(row => row.map(x => (x / CITY_KMH) * 60)), source: 'straight-line' };
};

/** Keeps each matrix for a day: places rarely move, and Amazon Location bills every pair. */
export function savedMatrix(side: SideStore, pk: string, ask: RouteMatrix): RouteMatrix {
  return async (from, to) => {
    const at = (xs: { lat: number; lng: number }[]) => xs.map(x => [x.lat, x.lng]);
    const id = (await sha256(JSON.stringify([at(from), at(to)]))).slice(0, 32);
    const hit = await side.get<Matrix>(pk, 'M', id);
    if (hit) return hit;
    const m = await ask(from, to);
    if (m.source === 'amazon-location') await side.put(pk, 'M', id, m, 24).catch(() => {});
    return m;
  };
}
