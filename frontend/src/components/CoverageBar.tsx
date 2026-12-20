import type { Item, State } from '../../../shared/contract';
import { coverageColor, shelterCoverage } from '../format';
import { useT } from '../i18n';

export function CoverageBar({ state, shelterId, item }: { state: State; shelterId: string; item: Item }) {
  const c = shelterCoverage(state, shelterId, item);
  const { t } = useT();
  const deliveredPct = c.need ? Math.min(100, (c.delivered / c.need) * 100) : 100;
  const coveredPct = c.ratio * 100;
  return (
    <div className="cov">
      <div className="row between small">
        <span className="cov-label">{t(item + 's')}</span>
        <span>
          <b>{Math.min(c.covered, c.need)}</b>
          <span className="muted"> / {c.need}</span>
          {c.remaining > 0 && <span className="short"> · {t('{short} short', { short: c.remaining })}</span>}
        </span>
      </div>
      <div className="bar" role="img" aria-label={`${item}s ${Math.round(coveredPct)}% covered`}>
        <div className="bar-fill" style={{ width: `${coveredPct}%`, background: coverageColor(c.ratio) }} />
        <div className="bar-delivered" style={{ width: `${deliveredPct}%` }} />
      </div>
    </div>
  );
}
