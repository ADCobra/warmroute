import { NIGHT_COLD_HOURS, type PlanMetrics, type State } from '../../../shared/contract';
import { planMetrics } from '../../../shared/engine/metrics';
import { CoverageBar } from '../components/CoverageBar';
import { timeAgo } from '../format';
import { useT } from '../i18n';
import { impact } from '../impact';

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** What tonight's plan means for people, and what the last re-plan changed. */
export function ImpactView({ state }: { state: State }) {
  const { t, te } = useT();
  const now = planMetrics(state.shelters, state.statuses);
  const i = impact(state);
  const plan = state.lastMove ?? state.lastPlan;
  const delta = plan?.impact;

  return (
    <div className="page impact-page">
      <div className="eyebrow">{t('Impact tonight')} · {t(state.tenant?.city ?? 'Ranchi')} · {state.forecast.minTempC}°C</div>
      <h1>{t('{warm} of {people} people kept warm tonight', { warm: now.peopleWarm, people: now.people })}</h1>

      <div className="impact-grid">
        <Stat big={`${now.peopleWarm}`} label={t('people with a blanket delivered, on the way or planned')} tone="good" />
        <Stat big={`${i.warmNow}`} label={t('already have theirs (delivered)')} />
        <Stat
          big={now.coldHoursAvoided.toLocaleString('en-IN')}
          label={t('cold hours avoided (estimate: people kept warm × {h} night hours)', { h: NIGHT_COLD_HOURS })}
          tone="warm"
        />
        <Stat big={`${i.childrenPlanned}/${i.children}`} label={t('children covered')} />
        <Stat big={pct(now.minCoverage)} label={t('coverage at the worst-off shelter (higher is fairer)')} tone={now.minCoverage < 0.5 ? 'bad' : undefined} />
        <Stat big={`${Math.round(now.spread * 100)} pts`} label={t('gap between best- and worst-covered shelter (lower is fairer)')} />
      </div>

      <h2 className="section-title">{t('What the last re-plan changed')}</h2>
      {plan && delta ? (
        <div className="card">
          <div className="row between">
            <b>{plan.trigger ? te(plan.trigger) : t('Plan refreshed')}</b>
            <span className="muted small">{timeAgo(plan.at)}</span>
          </div>
          <table className="before-after">
            <thead>
              <tr>
                <th />
                <th>{t('Without re-planning')}</th>
                <th>{t('After WarmRoute re-planned')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <Row label={t('People kept warm')} m={delta} get={(m) => m.peopleWarm} fmt={String} />
              <Row label={t('Worst-off shelter covered')} m={delta} get={(m) => m.minCoverage} fmt={pct} />
              <Row label={t('Gap between shelters')} m={delta} get={(m) => m.spread} fmt={(x) => `${Math.round(x * 100)} pts`} lowerIsBetter />
              <Row label={t('Cold hours avoided')} m={delta} get={(m) => m.coldHoursAvoided} fmt={(x) => x.toLocaleString('en-IN')} />
            </tbody>
          </table>
          <div className="muted small">
            {t('{moved} bundles moved, {kept} kept their destination.', { moved: plan.moved.length, kept: plan.kept })}{' '}
            {t('"Without re-planning" keeps every bundle where it was headed, after the change that triggered the re-plan.')}
          </div>
        </div>
      ) : (
        <div className="muted small">{t('Trigger a change (cold snap, donation, check-in) to see a before and after.')}</div>
      )}

      <h2 className="section-title">{t('Shelters')}</h2>
      <div className="impact-shelters">
        {state.shelters.map((s) => (
          <div key={s.id} className="card">
            <div className="shelter-name">{s.name}</div>
            <CoverageBar state={state} shelterId={s.id} item="blanket" />
            <CoverageBar state={state} shelterId={s.id} item="jacket" />
          </div>
        ))}
      </div>
    </div>
  );
}

function Stat({ big, label, tone }: { big: string; label: string; tone?: 'good' | 'bad' | 'warm' }) {
  return (
    <div className={`card stat ${tone ?? ''}`}>
      <div className="stat-big">{big}</div>
      <div className="muted small">{label}</div>
    </div>
  );
}

function Row({
  label,
  m,
  get,
  fmt,
  lowerIsBetter = false,
}: {
  label: string;
  m: { before: PlanMetrics; after: PlanMetrics };
  get: (x: PlanMetrics) => number;
  fmt: (x: number) => string;
  lowerIsBetter?: boolean;
}) {
  const b = get(m.before);
  const a = get(m.after);
  const better = lowerIsBetter ? a < b : a > b;
  const worse = lowerIsBetter ? a > b : a < b;
  return (
    <tr>
      <td>{label}</td>
      <td>{fmt(b)}</td>
      <td>
        <b>{fmt(a)}</b>
      </td>
      <td className={better ? 'up' : worse ? 'down' : 'muted'}>{better ? '▲' : worse ? '▼' : '='}</td>
    </tr>
  );
}
