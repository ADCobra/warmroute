import { useState } from 'react';
import type { ExperimentView, Flags, FlagsView, State } from '../../../../shared/contract';
import { backtest } from '../../../../shared/engine/flags';
import { platformCall } from '../../api';
import { friendly } from '../../errors';
import { useT } from '../../i18n';
import { HowItWorks, PageHead, useLoad } from './common';

const VERDICT: Record<ExperimentView['verdict'], string> = {
  off: 'The experiment is off. Everyone gets version 1.',
  collecting: 'Too early to say. It needs at least 20 plans.',
  better: 'Version 2 drives less. Where it was less fair, version 1 was used.',
  'no-difference': 'No clear difference yet.',
  worse: 'Version 2 drives more. Turn it off.',
};
const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(2);

/** Feature flags, and the optimiser experiment with its result. */
export function ExperimentsView({ state }: { state: State }) {
  const { t } = useT();
  const deps = [state.journalSeq, state.updatedAt];
  const flags = useLoad(() => platformCall<FlagsView>('GET', '/flags'), deps);
  const exp = useLoad(() => platformCall<ExperimentView>('GET', '/experiments'), deps);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<'running' | ReturnType<typeof backtest> | null>(null);
  const f = flags.data?.flags;
  const locked = !flags.data?.editable;

  const save = async (next: Partial<Flags>) => {
    setError(null);
    try {
      flags.setData(await platformCall<FlagsView>('POST', '/flags', next));
      exp.setData(await platformCall<ExperimentView>('GET', '/experiments'));
    } catch (e) {
      setError(friendly(e));
    }
  };
  const rehearse = () => {
    setTest('running');
    setTimeout(() => setTest(backtest(state, 200)), 30); // let "Running" show first
  };
  // A plain function, not a component: a component made here would be new on each render and lose the keyboard's place.
  const flag = ({ id, title, text }: { id: keyof Flags; title: string; text: string }) => (
    <label className="flag" key={id}>
      <input type="checkbox" role="switch" checked={f![id].enabled} disabled={locked} onChange={(e) => save({ [id]: { ...f![id], enabled: e.target.checked } } as Partial<Flags>)} />
      <span><b>{t(title)}</b><span className="muted small">{t(text)}</span></span>
    </label>
  );
  const e = exp.data;

  return (
    <div className="platform">
      <PageHead label="Feature flags and experiments" title="Try new ideas safely">
        {t('New features can be switched off without a release. A new planner is first rehearsed, then tried for some hours, and kept only if it is at least as fair.')}
      </PageHead>
      {(flags.error || error) && <div className="alert" role="alert">{t(friendly(new Error(error ?? flags.error!)))}</div>}
      <div className="grid2">
        <section className="card snowy">
          <h2>{t('Switches')}</h2>
          {f && (
            <>
              {flag({ id: 'ai_night_plan', title: 'AI writes the night plan', text: 'Off: the built-in rules write it.' })}
              {flag({ id: 'webhooks', title: 'Send webhooks', text: 'Off: partners get nothing until it is on again.' })}
              {flag({ id: 'optimiser_v2', title: 'Try planner version 2', text: 'It cares more about short drives, once everyone’s share is fair.' })}
              <label className="slider-row">
                <span>{t('Hours on version 2')}</span>
                <input type="range" min={0} max={100} step={10} value={f.optimiser_v2.share} disabled={locked || !f.optimiser_v2.enabled}
                  onChange={(x) => save({ optimiser_v2: { ...f.optimiser_v2, share: Number(x.target.value) } })} />
                <span>{f.optimiser_v2.share}%</span>
              </label>
            </>
          )}
          {flags.data?.source === 'appconfig' && <p className="muted small">{t('Flags are changed in AWS AppConfig, where a bad change rolls back by itself.')}</p>}
        </section>
        <section className="card">
          <h2>{t('Planner 1 against planner 2')}</h2>
          {e && (
            <>
              <p className="notice-line" role="status">{t(VERDICT[e.verdict])}</p>
              <dl className="log-counts">
                <div><dt>{t('This hour')}</dt><dd>{t('Version {n}', { n: e.now.slice(1) })}</dd></div>
                <div><dt>{t('Plans compared')}</dt><dd>{e.plans}</dd></div>
                <div><dt>{t('Less fair, so not used')}</dt><dd>{e.fallbacks}</dd></div>
              </dl>
              {e.kmDiff && <p>{t('Against version 1, version 2 changes the driving by {mean} km per plan (95% range {low} to {high}).', { mean: signed(e.kmDiff.mean), low: signed(e.kmDiff.low), high: signed(e.kmDiff.high) })}</p>}
            </>
          )}
          <h3>{t('Rehearse on made-up nights first')}</h3>
          <button className="btn" disabled={test === 'running'} onClick={rehearse}>{test === 'running' ? t('Running…') : t('Play 200 nights through both')}</button>
          <div role="status">
            {test && test !== 'running' && (
              <p>{t('Over {n} nights version 2 changed the driving by {mean} km per plan ({low} to {high}). On {k} nights it was less fair, so version 1 was used.', { n: test.nights, mean: signed(test.kmDiff.mean), low: signed(test.kmDiff.low), high: signed(test.kmDiff.high), k: test.lessFair })}</p>
            )}
          </div>
        </section>
      </div>
      <HowItWorks>
        <ul>
          <li>{t('The flags live in AWS AppConfig. A change reaches everyone over twenty minutes, and rolls back by itself if an alarm goes off.')}</li>
          <li>{t('The experiment switches a whole city for a whole hour, so the plan never flips back and forth on people.')}</li>
          <li>{t('Both versions plan every change, which gives a direct comparison each time. Version 2 is dropped on the spot whenever it would be less fair.')}</li>
        </ul>
      </HowItWorks>
    </div>
  );
}
