import type { Item, State } from '../../shared/contract';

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
  if (ratio >= 0.999) return '#4cc38a';
  if (ratio >= 0.6) return '#ffb454';
  return '#ff5d5d';
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
