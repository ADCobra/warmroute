import type { State } from '../../../shared/contract';
import { timeAgo } from '../format';

/** Shows what the last re-plan changed, and that everything else stayed put. */
export function PlanChange({ state }: { state: State }) {
  const p = state.lastPlan;
  if (!p) return null;
  const name = (id?: string) => state.shelters.find((s) => s.id === id)?.name ?? 'spare';
  return (
    <div className={`card plan-change ${p.moved.length ? 'moved' : ''}`}>
      <div className="row between">
        <div className="eyebrow">Last re-plan · {timeAgo(p.at)}</div>
        <span className="chip">{p.moved.length ? `${p.moved.length} moved · ${p.kept} unchanged` : `nothing moved · ${p.kept} unchanged`}</span>
      </div>
      <div className="plan-trigger">{p.trigger || 'Plan refreshed'}</div>
      {p.moved.length > 0 ? (
        <ul className="moves">
          {p.moved.map((m) => (
            <li key={m.bundleId}>
              <b>{m.bundleId}</b> {name(m.from)} <span className="arrow">→</span> <b>{name(m.to)}</b>
            </li>
          ))}
        </ul>
      ) : (
        <div className="muted small">No volunteer got new directions: the plan was already fair.</div>
      )}
      <div className="muted small">WarmRoute only moves a bundle when a shelter no longer needs it or another is clearly further behind.</div>
    </div>
  );
}
