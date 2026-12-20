import { useState } from 'react';
import type { NightPlan, State } from '../../../shared/contract';
import { basisOf } from '../../../shared/engine/nightplan';
import { api, newRequestId, platformCall, showState } from '../api';
import { friendly } from '../errors';
import { useT, type Lang } from '../i18n';
import { useIdentity } from '../identity';

function PlanText({ plan, lang }: { plan: NightPlan; lang: Lang }) {
  const text = plan[lang];
  return (
    <div lang={lang} className="plan-text">
      <p className="plan-headline">{text.headline}</p>
      <ol>{text.steps.map((s) => <li key={s}>{s}</li>)}</ol>
    </div>
  );
}

/** Tonight's plan in words: AI drafts it, a coordinator approves or rejects it. Nothing moves until then. */
export function NightPlanCard({ state, full }: { state: State; full?: boolean }) {
  const { t, lang } = useT();
  const me = useIdentity();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [both, setBoth] = useState(!!full);
  const plan = state.nightPlan;
  const decides = me.role === 'coordinator';
  if (!decides && plan?.status !== 'approved') return full ? <p className="card muted">{t('No approved plan yet tonight.')}</p> : null;

  const act = async (path: string, body: object = {}) => {
    setBusy(true);
    setError(null);
    try {
      showState(await platformCall<State>('POST', path, body));
    } catch (e) {
      setError(friendly(e));
      if (e instanceof Error && e.message === 'PLAN_OUT_OF_DATE') showState(await api.getState());
    } finally {
      setBusy(false);
    }
  };
  const drafting = plan?.status === 'drafting';
  const stale = plan?.status === 'draft' && plan.basis !== basisOf(state);
  const shown = plan && !drafting ? plan : undefined;
  const status = { approved: 'Approved', rejected: 'Rejected', draft: 'Waiting for you', drafting: 'Being written' };

  return (
    <section className={`card night-plan ${shown?.status ?? ''}`} aria-labelledby="night-plan-title">
      <div className="row between">
        <h2 id="night-plan-title"><span aria-hidden>🌙</span> {t('Plan for tonight')}</h2>
        {plan && <span className={`chip ${plan.status === 'approved' ? 'st-ok' : ''}`}>{t(status[plan.status])}</span>}
      </div>
      {!plan && <p className="muted small">{t('Get tonight in a few short steps, in English and Hindi. You decide if it is right.')}</p>}
      <div role="status">{(busy && !shown) || drafting ? <p className="small"><span className="live-dot" />{t('Writing the plan…')}</p> : null}</div>
      {shown && (
        <>
          <PlanText plan={shown} lang={lang} />
          {both && <PlanText plan={shown} lang={lang === 'hi' ? 'en' : 'hi'} />}
          <p className="muted small">
            {shown.source === 'bedrock' ? t('Written by Claude on Amazon Bedrock.') : t('Written by the built-in rules, without AI.')}{' '}
            {t('Every number comes from the plan itself.')}{' '}
            {!full && <a className="link" href="#/nightplan">{t('See the AI log')}</a>}
          </p>
          {shown.note && full && <p className="muted tiny">{t('Why the AI draft was not used')}: {shown.note}</p>}
          <button className="btn small ghost" onClick={() => setBoth(!both)}>{both ? t('Show one language') : lang === 'hi' ? t('Show English too') : t('Show Hindi too')}</button>
        </>
      )}
      {stale && <p className="notice-line">{t('The weather or a headcount changed after this plan was written. Draft a new one.')}</p>}
      {error && <div className="alert small" role="alert">{t(error)}</div>}
      {decides && !drafting && (
        <div className="row gap plan-actions">
          {shown?.status === 'draft' && !stale && (
            <>
              <button className="btn good" disabled={busy} onClick={() => act(`/briefing/${shown.id}/confirm`, { requestId: newRequestId() })}>{t('Approve')}</button>
              <button className="btn ghost" disabled={busy} onClick={() => act(`/briefing/${shown.id}/dismiss`, { requestId: newRequestId() })}>{t('Reject')}</button>
            </>
          )}
          {(!shown || shown.status !== 'draft' || stale) && (
            <button className={`btn ${shown && !stale ? 'ghost' : ''}`} disabled={busy} onClick={() => act('/briefing/draft')}>{plan ? t('Draft a new plan') : t('Draft tonight’s plan')}</button>
          )}
        </div>
      )}
    </section>
  );
}
