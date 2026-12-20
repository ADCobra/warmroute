import type { AiLogEntry, AiLogView, State } from '../../../../shared/contract';
import { platformCall } from '../../api';
import { NightPlanCard } from '../../components/NightPlanCard';
import { useT } from '../../i18n';
import { HowItWorks, PageHead, Problem, hhmm, useLoad } from './common';

const KIND: Record<AiLogEntry['kind'], [string, string]> = {
  'plan-drafted': ['📝', 'Plan drafted'], 'plan-approved': ['✅', 'Plan approved'], 'plan-rejected': ['✖️', 'Plan rejected'],
  'checkin-read': ['💬', 'Check-in read'], 'checkin-confirmed': ['✅', 'Check-in confirmed'], 'checkin-dismissed': ['✖️', 'Check-in dismissed'],
};

/** The night plan in full, and a record of everything AI wrote and what a person decided about it. */
export function NightPlanView({ state }: { state: State }) {
  const { t, te } = useT();
  const { data, error } = useLoad(() => platformCall<AiLogView>('GET', '/ai-log'), [state.journalSeq, state.updatedAt]);
  return (
    <div className="platform">
      <PageHead label="AI with a person in charge" title="AI drafts, you decide">
        {t('Each evening AI can write the night’s plan in plain English and Hindi. A coordinator reads it and approves it, and both the draft and the decision are kept.')}
      </PageHead>
      <NightPlanCard state={state} full />
      <section className="card">
        <h2>{t('AI log')}</h2>
        <Problem error={error} />
        {data && (
          <dl className="log-counts">
            <div><dt>{t('Written or read by AI')}</dt><dd>{data.byModel}</dd></div>
            <div><dt>{t('By the built-in rules')}</dt><dd>{data.byRules}</dd></div>
            <div><dt>{t('Decided by a person')}</dt><dd>{data.decidedByPeople}</dd></div>
          </dl>
        )}
        {data && !data.entries.length && <p className="muted">{t('Nothing yet. Draft a plan above, or send a WhatsApp check-in.')}</p>}
        {!!data?.entries.length && (
          <div className="scroll-x" tabIndex={0} role="region" aria-label={t('AI log')}>
            <table className="data">
              <thead><tr><th scope="col">{t('Time')}</th><th scope="col">{t('What happened')}</th><th scope="col">{t('Who')}</th><th scope="col">{t('Details')}</th></tr></thead>
              <tbody>
                {data.entries.map((e) => (
                  <tr key={`${e.seq}-${e.kind}`}>
                    <td className="mono">{hhmm(e.at)}</td>
                    <td><span aria-hidden>{KIND[e.kind][0]}</span> {t(KIND[e.kind][1])}</td>
                    <td>{e.source ? (e.source === 'bedrock' ? t('AI') : t('Rules')) : t('Coordinator')}</td>
                    <td>
                      {te(e.summary)}
                      {(e.model || e.tools?.length || e.tokens) && (
                        <div className="muted tiny">
                          {[e.model, e.tools?.length && t('looked up {tools}', { tools: e.tools.join(', ') }), e.tokens && t('{n} tokens', { n: e.tokens.input + e.tokens.output })].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <HowItWorks>
        <ul>
          <li>{t('Claude on Amazon Bedrock can only look things up: tonight’s needs, the routes, the demand forecast and a what-if. It has no tool that changes anything.')}</li>
          <li>{t('Its draft is checked before anyone sees it. If it names a number that none of its look-ups gave, it must fix it, and after that the built-in rules write the plan instead.')}</li>
          <li>{t('Approving changes one thing: the shelters the plan names first are served first on tonight’s routes. Which shelter gets a bundle is never decided by AI.')}</li>
          <li>{t('The log is part of the same append-only journal as every claim and delivery, so it cannot be edited afterwards.')}</li>
          <li>{t('In this browser demo there is no Bedrock, so the built-in rules write the draft.')}</li>
        </ul>
      </HowItWorks>
    </div>
  );
}
