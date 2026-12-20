import { useEffect, useState } from 'react';
import type { State, WhatIfRequest, WhatIfResult } from '../../../../shared/contract';
import { platformCall } from '../../api';
import { useT } from '../../i18n';
import { Bar, HowItWorks, PageHead, Problem, pct } from './common';

const START: Required<Omit<WhatIfRequest, 'scenarios'>> = { minTempC: 8, headcountPct: 0, extraBlankets: 0, extraJackets: 0, noShowRate: 0 };

/** Stochastic planning: try a change on a copy of tonight and see the risk across hundreds of possible nights. */
export function WhatIfView({ state }: { state: State }) {
  const { t, te } = useT();
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState({ ...START, minTempC: state.forecast.minTempC });
  const [r, setR] = useState<WhatIfResult | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let ok = true;
    setBusy(true);
    const timer = setTimeout(() => {
      platformCall<WhatIfResult>('POST', '/whatif', { ...q, scenarios: 400 }).then((x) => ok && (setR(x), setError(null))).catch((e: Error) => ok && setError(e.message)).finally(() => ok && setBusy(false));
    }, 250);
    return () => {
      ok = false;
      clearTimeout(timer);
    };
  }, [q, state.journalSeq, state.updatedAt]);

  const slider = (key: keyof typeof q, label: string, min: number, max: number, step: number, fmt: (v: number) => string) => (
    <label className="slider-row">
      <span>{t(label)}</span>
      <input type="range" min={min} max={max} step={step} value={q[key]} onChange={(e) => setQ({ ...q, [key]: Number(e.target.value) })} />
      <b className="mono">{fmt(q[key])}</b>
    </label>
  );

  return (
    <div className="platform">
      <PageHead label="Stochastic optimisation" title="What if tonight is different?">
        {t('Move a slider. WarmRoute re-plans a copy of tonight and tests it against 400 possible nights (headcounts and temperature vary). The live plan never changes here.')}
      </PageHead>
      <div className="grid2">
        <section className="card snowy">
          <h2>{t('Change tonight')}</h2>
          {slider('minTempC', 'Lowest temperature', -5, 15, 0.5, (v) => `${v} °C`)}
          {slider('headcountPct', 'More or fewer people', -50, 100, 5, (v) => `${v > 0 ? '+' : ''}${v}%`)}
          {slider('extraBlankets', 'Extra blankets donated', 0, 150, 5, (v) => `+${v}`)}
          {slider('extraJackets', 'Extra jackets donated', 0, 150, 5, (v) => `+${v}`)}
          {slider('noShowRate', "Volunteers who don't turn up", 0, 0.9, 0.05, (v) => pct(v))}
          <button className="btn ghost small" onClick={() => setQ({ ...START, minTempC: state.forecast.minTempC })}>{t('Reset to tonight')}</button>
        </section>
        <section className="card">
          <h2>{t('Risk tonight')} {busy && <span className="muted">…</span>}</h2>
          <Problem error={error} />
          {r && (
            <>
              <div className="grid3 stat-row">
                <div><div className="big-num">{r.risk.expectedShort}</div><div className="muted">{t('items short on an average night')}</div></div>
                <div><div className="big-num">{r.risk.p90Short}</div><div className="muted">{t('items short on a bad night (1 in 10)')}</div></div>
                <div><div className="big-num">{r.whatIf.peopleWarm}/{r.whatIf.people}</div><div className="muted">{t('people warm with this plan')}</div></div>
              </div>
              <h3>{t('Chance each shelter runs low')}</h3>
              {r.risk.shelters.map((s) => (
                <div key={s.shelterId} className="risk-row">
                  <span>{s.name}</span>
                  <Bar value={s.pLow} tone={s.pLow > 0.5 ? 'bad' : s.pLow > 0.2 ? 'warn' : 'good'} />
                  <b className="mono">{pct(s.pLow)}</b>
                </div>
              ))}
              <p className="notice-line">🛡️ {te(r.robust.summary)}</p>
            </>
          )}
        </section>
      </div>
      <HowItWorks>
        <p>{t('Headcounts are drawn from a lognormal spread (12% indoors, 22% outdoors) and the temperature from a normal error of 1.8 °C around the forecast, fitted on past nights in the data lake. Each scenario is scored by the items still missing.')}</p>
        <p>{t('The robust plan is made for the 80th-percentile night (more people, colder) and is only suggested if it lowers the bad-night shortfall. The scenarios use a fixed seed, so the same question always gives the same answer. POST /whatif is read-only.')}</p>
      </HowItWorks>
    </div>
  );
}
