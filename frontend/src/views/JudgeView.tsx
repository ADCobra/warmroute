import type { State } from '../../../shared/contract';
import { planMetrics } from '../../../shared/engine/metrics';
import { backendLabel, usingMock } from '../api';
import { useT } from '../i18n';

/** One-screen introduction for judges, with a button that plays the whole story by itself. */
export function JudgeView({ state, onStartDemo }: { state: State; onStartDemo: () => void }) {
  const { t } = useT();
  const city = state.tenant?.city ?? 'Ranchi';
  const m = planMetrics(state.shelters, state.statuses);
  const blankets = state.bundles.filter((b) => b.item === 'blanket').reduce((n, b) => n + b.quantity, 0);

  return (
    <div className="page judge">
      <div className="judge-hero">
        <div className="pills">
          <span className="pill">Winter Hacks 2026 · {t('{city}, Jharkhand', { city: t(city) })}</span>
          <span className="pill">❄ {t('Tonight')} <b>{state.forecast.minTempC}°C</b></span>
          <span className="pill">{t('People in shelters')} <b>{m.people}</b></span>
        </div>
        <div className="display-title" aria-label="WarmRoute">
          <span className="snow-title">WARM</span>
          <span className="snow-title">ROUTE</span>
        </div>
        <div className="rule-label mono-label">{t('Fair winter relief, planned in seconds')}</div>
        <h1>{t('When winter relief is scarce, every blanket counts.')}</h1>
        <p className="lead">
          {t(
            'Every cold night, volunteer groups in {city} collect blankets and jackets for night shelters. There are never enough, two volunteers often drive to the same pick-up, and nobody knows which shelter is furthest behind. WarmRoute decides where each bundle goes, fairly, and re-plans in seconds when anything changes.',
            { city: t(city) },
          )}
        </p>
        <div className="judge-cta">
          <button className="btn big" onClick={onStartDemo}>
            ▶ {t('Start the 60-second demo')}
          </button>
          <a className="btn big ghost" href="#/coordinator">
            {t('Try it step by step')} →
          </a>
        </div>
        <div className="muted small">
          {t('The demo plays the whole cold night by itself. The step-by-step tour lets you do it yourself, one thing at a time.')}
        </div>
      </div>

      <div className="judge-numbers card snowy">
        <div>
          <b>{m.people}</b>
          <span>{t('people in {n} shelters tonight', { n: state.shelters.length })}</span>
        </div>
        <div>
          <b>{blankets}</b>
          <span>{t('blankets donated, not enough for everyone')}</span>
        </div>
        <div>
          <b>{state.forecast.minTempC}°C</b>
          <span>{t("tonight's minimum (Open-Meteo)")}</span>
        </div>
        <div>
          <b>1 / 100</b>
          <span>{t('simultaneous claims that succeed. No double pick-ups.')}</span>
        </div>
      </div>

      <h2 className="section-title">{t('Or explore on your own')}</h2>
      <div className="judge-links">
        <a className="card" href="#/coordinator">
          <b>🗺️ {t('Coordinator')}</b>
          <span className="muted small">{t('Map, fair allocation with reasons, cold snap button, Hinglish check-ins.')}</span>
        </a>
        <a className="card" href="#/volunteer">
          <b>📱 {t('Volunteer')}</b>
          <span className="muted small">{t('Claim, pick up, deliver, add a photo. Works offline.')}</span>
        </a>
        <a className="card" href="#/race">
          <b>⚡ {t('Race demo')}</b>
          <span className="muted small">{t('Two volunteers tap at once, then 100. Exactly one wins.')}</span>
        </a>
        <a className="card" href="#/impact">
          <b>📊 {t('Impact')}</b>
          <span className="muted small">{t('People kept warm, cold hours avoided, fairness before and after a re-plan.')}</span>
        </a>
      </div>

      <h2 className="section-title">{t('Built on AWS')}</h2>
      <div className="aws-badges">
        {[
          'API Gateway',
          'Lambda',
          'DynamoDB (conditional writes, TTL)',
          'EventBridge (claim expiry, evening forecast check)',
          'Bedrock (Claude reads Hinglish check-ins)',
          'SNS (low-stock alerts)',
          'Location Service (road routes)',
          'S3 (delivery photos)',
          'Amplify',
          'CloudWatch',
        ].map((x) => (
          <span key={x} className="chip aws">
            {t(x)}
          </span>
        ))}
      </div>
      <p className="muted small">
        {t('This page is running on')}: <b>{t(backendLabel)}</b>
        {usingMock && ` · ${t('the same engine code as the Lambda, with browser storage in place of DynamoDB.')}`}
      </p>
    </div>
  );
}
