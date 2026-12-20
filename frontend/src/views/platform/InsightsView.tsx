import type { InsightsView as Insights, State } from '../../../../shared/contract';
import { platformCall } from '../../api';
import { useT } from '../../i18n';
import { HowItWorks, PageHead, Problem, useLoad } from './common';

/** Data lake and demand forecast: past nights, the fitted model and tonight's P10 / P50 / P90 per shelter. */
export function InsightsView({ state }: { state: State }) {
  const { t } = useT();
  const { data, error } = useLoad(() => platformCall<Insights>('GET', '/insights'), [state.forecast.minTempC, state.journalSeq, state.updatedAt]);
  if (!data) return <div className="platform"><PageHead label="Data lake · forecast" title="Demand forecast" /><Problem error={error} /></div>;
  const h = data.history;
  const W = 560, H = 160, P = 24;
  const maxP = Math.max(...h.map((x) => x.people)) * 1.1;
  const minT = Math.min(...h.map((x) => x.minTempC)) - 1, maxT = Math.max(...h.map((x) => x.minTempC)) + 1;
  const x = (i: number) => P + (i / (h.length - 1)) * (W - 2 * P);
  const yP = (v: number) => H - P - (v / maxP) * (H - 2 * P);
  const yT = (v: number) => H - P - ((v - minT) / (maxT - minT)) * (H - 2 * P);
  const line = (f: (d: (typeof h)[number]) => number) => h.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${f(d).toFixed(1)}`).join(' ');
  const maxF = Math.max(...data.forecast.map((f) => Math.max(f.p90, f.tonight))) || 1;

  return (
    <div className="platform">
      <PageHead label="Data lake · Athena · forecast" title="How many people tonight?">
        {t('Past nights from the data lake teach a simple model: colder nights bring more people. It predicts a likely range for each shelter, so coordinators can plan for the cold before the check-ins arrive.')}
      </PageHead>
      <div className="grid2">
        <section className="card snowy">
          <h2>{t('Tonight at {t} °C', { t: state.forecast.minTempC })}</h2>
          <table className="data">
            <thead><tr><th>{t('Shelter')}</th><th>{t('Likely range')}</th><th>{t('Checked in')}</th></tr></thead>
            <tbody>
              {data.forecast.map((f) => (
                <tr key={f.shelterId}>
                  <td>{f.name}</td>
                  <td>
                    <div className="range-bar" title={`P10 ${f.p10} · P50 ${f.p50} · P90 ${f.p90}`}>
                      <div className="range" style={{ left: `${(f.p10 / maxF) * 100}%`, width: `${((f.p90 - f.p10) / maxF) * 100}%` }} />
                      <div className="mid" style={{ left: `${(f.p50 / maxF) * 100}%` }} />
                      <div className="now" style={{ left: `${(f.tonight / maxF) * 100}%` }} />
                    </div>
                    <span className="mono tiny">{f.p10}–{f.p90} ({t('most likely')} {f.p50})</span>
                  </td>
                  <td>{f.tonight}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted tiny">{t('Bar: the likely range (P10 to P90). Navy tick: most likely. Orange tick: who has checked in tonight.')}</p>
        </section>
        <section className="card">
          <h2>{t('Last {n} nights', { n: data.nights })} <span className="pill small">{t('sample data')}</span></h2>
          <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={t('People per night and the lowest temperature')}>
            <path d={line((d) => yP(d.people))} className="series-people" />
            <path d={line((d) => yT(d.minTempC))} className="series-temp" />
            <text x={P} y={14} className="chart-label people">{t('people')}</text>
            <text x={W - P} y={14} textAnchor="end" className="chart-label temp">{t('lowest °C')}</text>
          </svg>
          <dl className="kv">
            <dt>{t('Model')}</dt><dd>{t('people')} = {data.model.intercept} + {data.model.perDegreeBelow10} × ({t('degrees below 10 °C')})</dd>
            <dt>R²</dt><dd>{data.model.r2}</dd>
          </dl>
        </section>
      </div>
      <details className="disclose card">
        <summary>{t('Saved Athena queries')}</summary>
        <div className="disclose-body">
          {data.queries.map((q) => (
            <div key={q.name}>
              <h3>{q.name}</h3>
              <pre className="code">{q.sql}</pre>
            </div>
          ))}
        </div>
      </details>
      <HowItWorks>
        <p>{t('The projector sends every journal entry through Amazon Data Firehose to S3 as Parquet, partitioned by tenant and day, so a query reads only the columns and days it needs. A Glue table with partition projection lets Athena query it with no crawler, and the saved queries above ship in the template.')}</p>
        <p>{t('The forecast is ordinary least squares, fitted in the Lambda in milliseconds. The same history can train an Amazon SageMaker model, or Claude on Amazon Bedrock can explain the forecast in plain words; neither is needed for the demo.')}</p>
      </HowItWorks>
    </div>
  );
}
