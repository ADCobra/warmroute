import { useState } from 'react';
import type { State } from '../../../shared/contract';
import { api, newRequestId } from '../api';
import { useT } from '../i18n';
import { setMode } from '../mode';
import { Problem, useAct } from '../views/platform/common';

/**
 * The beginner's path through the coordinator screen: one small step at a time, each with a
 * single button. Steps tick themselves off from the live state, so doing it another way counts too.
 */
const KEY = 'warmroute.tourStep';

export function GuidedSteps({ state }: { state: State }) {
  const { t } = useT();
  const [step, setStep] = useState(() => Number(localStorage.getItem(KEY) ?? 0));
  const { act: run, busy, error } = useAct();
  const go = (n: number) => {
    localStorage.setItem(KEY, String(n));
    setStep(n);
  };
  const shortest = [...state.statuses].filter((s) => s.item === 'blanket').sort((a, b) => a.covered / a.need - b.covered / b.need)[0];
  const shortName = state.shelters.find((s) => s.id === shortest?.shelterId)?.name ?? '';
  const done = [
    true,
    state.forecast.minTempC < 5 || (state.lastPlan?.trigger ?? '').startsWith('Forecast'),
    state.shelters.some((s) => s.receivedExternal.blanket + s.receivedExternal.jacket > 0),
    state.bundles.some((b) => b.status !== 'available'),
    false,
  ];
  const act = (fn: () => Promise<unknown>, next: number) => run(async () => {
    await fn();
    go(next);
  });
  const steps = [
    {
      title: t('Read the map'),
      text: t('Each tall column is a night shelter. Its height is how many blankets it needs tonight; the coloured part is how many are on their way. Blue blocks are donations waiting to be picked up.'),
      cta: <button className="btn" onClick={() => go(1)}>{t('Got it')}</button>,
    },
    {
      title: t('Make tonight colder'),
      text: t('Below 5 °C everyone needs two of each item. Watch WarmRoute re-plan, and see what moved in the "Last re-plan" card.'),
      cta: (
        <button className="btn" disabled={busy} onClick={() => act(() => api.setForecast({ minTempC: 3 }), 2)}>
          ❄ {t('Cold snap: 3°C')}
        </button>
      ),
    },
    {
      title: t('Record help from another group'),
      text: t('Another group dropped blankets at {shelter}. WarmRoute moves only the bundles that have to move.', { shelter: shortName }),
      cta: (
        <button
          className="btn"
          disabled={busy || !shortest}
          onClick={() => act(() => api.externalDonation(shortest.shelterId, { item: 'blanket', quantity: 20, requestId: newRequestId() }), 3)}
        >
          + {t('20 blankets to {shelter}', { shelter: shortName })}
        </button>
      ),
    },
    {
      title: t('Be a volunteer'),
      text: t("Open the volunteer phone, claim a bundle and deliver it. This map updates as you go."),
      cta: (
        <a className="btn" href="#/volunteer" target="_blank" rel="noreferrer" onClick={() => go(4)}>
          📱 {t('Open the volunteer phone')}
        </a>
      ),
    },
    {
      title: t('See the difference'),
      text: t('The impact page shows people kept warm and how fair the plan is, before and after each change.'),
      cta: (
        <div className="row gap">
          <a className="btn" href="#/impact" onClick={() => go(5)}>📊 {t('See the impact')}</a>
          <button className="btn ghost" onClick={() => go(5)}>{t('Finish')}</button>
        </div>
      ),
    },
  ];
  if (step >= steps.length) {
    return (
      <div className="card next-step snowy">
        <div className="step-num">{t('Tour complete')}</div>
        <h2>{t("You've seen the whole loop.")}</h2>
        <div className="muted small">{t('Switch to Expert view for every panel, or replay the tour.')}</div>
        <div className="row gap" style={{ marginTop: 10 }}>
          <button className="btn small" onClick={() => setMode('expert')}>{t('Expert view')}</button>
          <button className="btn small ghost" onClick={() => go(0)}>{t('Replay the tour')}</button>
        </div>
      </div>
    );
  }
  const s = steps[step];
  return (
    <div className="card next-step snowy">
      <div className="row between">
        <span className="step-num">{t('Step {n} of {total}', { n: step + 1, total: steps.length })}</span>
        <button className="linkish small" onClick={() => go(steps.length)}>{t('Skip tour')}</button>
      </div>
      <h2>{s.title}</h2>
      <div className="small" style={{ marginBottom: 10 }}>{s.text}</div>
      {done[step] && step > 0 ? (
        <div className="row gap">
          <span className="chip st-ok">✓ {t('Done')}</span>
          <button className="btn small" onClick={() => go(step + 1)}>{t('Next')} →</button>
        </div>
      ) : (
        s.cta
      )}
      <Problem error={error} />
      <div className="steps-dots">
        {steps.map((_, i) => (
          <span key={i} className={i === step ? 'on' : i < step ? 'done' : ''} />
        ))}
      </div>
    </div>
  );
}
