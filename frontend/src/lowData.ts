import { useSyncExternalStore } from 'react';

/*
 * Low-data mode for slow connections: no map, snow, web fonts or photos. It turns on by itself when the
 * phone reports 2G or "data saver" (Chrome and Android do; Safari and Firefox do not say), and anyone can
 * switch it by hand. The class on <html> keeps the web fonts from ever being requested (styles.css).
 */
type Choice = 'auto' | 'on' | 'off';
interface Connection extends EventTarget { saveData?: boolean; effectiveType?: string }
const KEY = 'warmroute.lowData';
const connection = (navigator as Navigator & { connection?: Connection }).connection;
const listeners = new Set<() => void>();
let choice = (localStorage.getItem(KEY) as Choice | null) ?? 'auto';

const slow = () => !!connection && (!!connection.saveData || /2g$/.test(connection.effectiveType ?? ''));
export const isLowData = () => (choice === 'auto' ? slow() : choice === 'on');
const apply = () => {
  document.documentElement.classList.toggle('low-data', isLowData());
  listeners.forEach((f) => f());
};
connection?.addEventListener?.('change', apply);
apply();

export function setLowData(on: boolean) {
  choice = on === slow() ? 'auto' : on ? 'on' : 'off';
  localStorage.setItem(KEY, choice);
  apply();
}
export const useLowData = () => useSyncExternalStore((f) => { listeners.add(f); return () => void listeners.delete(f); }, isLowData);
