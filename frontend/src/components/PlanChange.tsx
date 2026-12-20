import type { State } from '../../../shared/contract';
import { timeAgo } from '../format';
import { useT } from '../i18n';

/** Shows what the last re-plan changed, and that everything else stayed put. */
export function PlanChange({ state }: { state: State }) {
  const p = state.lastPlan;
  const { t, te } = useT();
  if (!p) {
    if (!state.planner) return null;
    return (
      <div className="card plan-change">
        <div className="eyebrow">{t("Tonight's plan")}</div>
        <PlannerChips state={state} />
        <div className="muted small">{te(state.planner.summary)}</div>
      </div>
    );
  }
  const name = (id?: string) => state.shelters.find((s) => s.id === id)?.name ?? 'spare';
  return (
    <div className={`card plan-change ${p.moved.length ? 'moved' : ''}`}>
      <div className="row between">
        <div className="eyebrow">{t('Last re-plan · {ago}', { ago: timeAgo(p.at) })}</div>
        <span className="chip">{p.moved.length
            ? t('{moved} moved · {kept} unchanged', { moved: p.moved.length, kept: p.kept })
            : t('nothing moved · {kept} unchanged', { kept: p.kept })}</span>
      </div>
      <div className="plan-trigger">{p.trigger ? te(p.trigger) : t('Plan refreshed')}</div>
      <PlannerChips state={state} />
      {p.moved.length > 0 ? (
        <ul className="moves">
          {p.moved.map((m) => (
            <li key={m.bundleId}>
              <b>{m.bundleId}</b> {name(m.from)} <span className="arrow">→</span> <b>{name(m.to)}</b>
            </li>
          ))}
        </ul>
      ) : (
        <div className="muted small">{t('No volunteer got new directions: the plan was already fair.')}</div>
      )}
      <div className="muted small">
        {t('WarmRoute only moves a bundle when a shelter no longer needs it or another is clearly further behind.')}
      </div>
    </div>
  );
}

/** Which planner produced tonight's plan, and what the optimiser bought over the greedy rules. */
function PlannerChips({ state }: { state: State }) {
  const { t, te } = useT();
  const pl = state.planner;
  if (!pl) return null;
  return (
    <div className={`planner ${pl.method}`} title={te(pl.summary)}>
      <span className="chip">{pl.method === 'min-cost-flow' ? t('Planned by min-cost-flow') : t('Greedy rules (already optimal)')}</span>
      {pl.kmSaved > 0.05 && <span className="chip">{t('{km} km less driving', { km: pl.kmSaved.toFixed(1) })}</span>}
      <span className="chip">{t('lowest coverage {pct}%', { pct: Math.round(pl.minCoverage * 100) })}</span>
    </div>
  );
}
