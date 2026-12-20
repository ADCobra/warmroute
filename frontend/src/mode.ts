import { useSyncExternalStore } from 'react';

/**
 * Simple or Expert view. Newcomers start in Simple: a guided first view with the advanced panels
 * folded away. Expert shows everything at once, as before.
 */
export type ViewMode = 'simple' | 'expert';
const KEY = 'warmroute.viewMode';
let mode: ViewMode = (localStorage.getItem(KEY) as ViewMode) === 'expert' ? 'expert' : 'simple';
const listeners = new Set<() => void>();

export function setMode(next: ViewMode) {
  mode = next;
  localStorage.setItem(KEY, next);
  listeners.forEach((f) => f());
}
export function useMode(): ViewMode {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => mode,
  );
}

const SNOW_KEY = 'warmroute.snow';
let snow = localStorage.getItem(SNOW_KEY) !== 'off';
const snowListeners = new Set<() => void>();
export function setSnow(on: boolean) {
  snow = on;
  localStorage.setItem(SNOW_KEY, on ? 'on' : 'off');
  snowListeners.forEach((f) => f());
}
export function useSnow() {
  return useSyncExternalStore(
    (f) => {
      snowListeners.add(f);
      return () => snowListeners.delete(f);
    },
    () => snow,
  );
}
