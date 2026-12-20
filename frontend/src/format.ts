import type { Item, State } from '../../shared/contract';
import { translate as t } from './i18n';

export function shelterCoverage(state: State, shelterId: string, item: Item) {
  const st = state.statuses.find((x) => x.shelterId === shelterId && x.item === item);
  const need = st?.need ?? 0;
  const covered = st?.covered ?? 0;
  return {
    need,
    covered,
    delivered: st?.delivered ?? 0,
    ratio: need === 0 ? 1 : Math.min(1, covered / need),
    remaining: Math.max(0, need - covered),
  };
}

/** Red when badly short, amber when partly covered, green when covered. */
export function coverageColor(ratio: number): string {
  if (ratio >= 0.999) return '#1d8f5a';
  if (ratio >= 0.6) return '#d98a12';
  return '#d23b36';
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 10) return t('just now');
  if (s < 60) return t('{n}s ago', { n: s });
  const m = Math.round(s / 60);
  if (m < 60) return t('{n} min ago', { n: m });
  return t('{n} h ago', { n: Math.round(m / 60) });
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
