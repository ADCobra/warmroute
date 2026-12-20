import { useEffect, useState } from 'react';
import { WEBHOOK_EVENTS, type State, type WebhookEventType, type WebhookInfo, type WebhooksView } from '../../../../shared/contract';
import { apiBase, platformCall, usingMock } from '../../api';
import { friendly } from '../../errors';
import { useT } from '../../i18n';
import { HowItWorks, PageHead, hhmm, useLoad } from './common';

const EVENT: Record<WebhookEventType, string> = {
  'bundle.claimed': 'A volunteer took a bundle', 'bundle.delivered': 'A bundle arrived', 'bundle.released': 'A volunteer cancelled', 'stock.low': 'A shelter runs low',
  'plan.changed': 'Bundles were sent elsewhere', 'donation.recorded': 'Another group brought items', 'headcount.updated': 'A headcount changed', 'night_plan.approved': 'The night plan was approved',
};
const SDK = (base: string) => `import { WarmRoute } from '@warmroute/sdk';

const warmroute = new WarmRoute({ baseUrl: '${base}', token: getIdToken });

const state = await warmroute.getState();
await warmroute.recordDonation('sh-a', { item: 'blanket', quantity: 20 });`;
const VERIFY = `import { verifyWebhook } from '@warmroute/sdk';

// body: the raw text, before JSON.parse
const event = await verifyWebhook(process.env.WEBHOOK_SECRET, req.headers, body);
if (event.type === 'stock.low') await sendMoreBlankets(event.data);`;

function Code({ text, label }: { text: string; label: string }) {
  return <pre className="code" tabIndex={0} role="region" aria-label={label}>{text}</pre>;
}

/** For partner NGOs: webhooks, the SDK and the OpenAPI file. */
export function DevelopersView({ state }: { state: State }) {
  const { t } = useT();
  const { data, error: loadError, setData } = useLoad(() => platformCall<WebhooksView>('GET', '/webhooks'), [state.journalSeq, state.updatedAt]);
  const [url, setUrl] = useState('https://example.org/warmroute');
  const [events, setEvents] = useState<WebhookEventType[]>(['stock.low', 'bundle.delivered']);
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState('');

  // Deliveries are logged a moment after the change that caused them.
  useEffect(() => {
    const timer = setInterval(() => void platformCall<WebhooksView>('GET', '/webhooks').then(setData).catch(() => {}), 4000);
    return () => clearInterval(timer);
  }, [setData]);

  const act = async (fn: () => Promise<void>) => {
    setError(null);
    setSaid('');
    try { await fn(); } catch (e) { setError(friendly(e)); }
  };
  const add = () => act(async () => {
    const made = await platformCall<WebhookInfo & { secret: string }>('POST', '/webhooks', { url, events });
    setSecret(made.secret);
    setData(await platformCall<WebhooksView>('GET', '/webhooks'));
  });
  const on = (id: string, what: 'test' | 'delete') => act(async () => {
    setData(await platformCall<WebhooksView>('POST', `/webhooks/${id}/${what}`, {}));
    setSaid(what === 'test' ? t('Test event sent.') : t('Webhook removed.'));
  });
  const download = async () => {
    const { default: yaml } = await import('../../../../docs/openapi.yaml?raw');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([yaml], { type: 'application/yaml' }));
    a.download = 'warmroute-openapi.yaml';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="platform">
      <PageHead label="For developers" title="Connect your own system">
        {t('Partner NGOs can get a message the moment a shelter runs low or a bundle arrives, and can use everything in WarmRoute from their own code.')}
      </PageHead>
      {loadError ? <div className="alert">{t(friendly(new Error(loadError)))}</div> : (
        <div className="grid2">
          <section className="card snowy">
            <h2>{t('Webhooks')}</h2>
            {!data?.webhooks.length && <p className="muted">{t('No webhooks yet.')}</p>}
            {data?.webhooks.map((h) => (
              <div key={h.id} className="hook">
                <code>{h.url}</code> <span className={`chip ${h.active ? 'st-ok' : 'st-bad'}`}>{h.active ? t('On') : t('Off after 10 failures')}</span>
                <p className="muted small">{h.events.map((e) => t(EVENT[e])).join(' · ')}</p>
                <div className="row gap">
                  <button className="btn small" onClick={() => on(h.id, 'test')}>{t('Send a test')}</button>
                  <button className="btn small ghost" onClick={() => on(h.id, 'delete')}>{t('Remove')}</button>
                </div>
              </div>
            ))}
            <div role="status">
              {said && <p className="small">{said}</p>}
              {secret && (
                <div className="notice good">
                  <b>{t('Copy the signing secret now. It is shown only once.')}</b>
                  <code className="secret">{secret}</code>
                  <div className="row gap">
                    <button className="btn small" onClick={() => void navigator.clipboard?.writeText(secret).then(() => setSaid(t('Copied.'))).catch(() => {})}>{t('Copy')}</button>
                    <button className="btn small ghost" onClick={() => setSecret(null)}>{t('Done')}</button>
                  </div>
                </div>
              )}
            </div>
            {error && <div className="alert small" role="alert">{t(error)}</div>}
            <form className="hook-form" onSubmit={(e) => { e.preventDefault(); void add(); }}>
              <label className="field">{t('Address to call')}<input type="url" required value={url} onChange={(e) => setUrl(e.target.value)} /></label>
              <fieldset>
                <legend>{t('When this happens')}</legend>
                {WEBHOOK_EVENTS.map((e) => (
                  <label key={e}><input type="checkbox" checked={events.includes(e)} onChange={() => setEvents(events.includes(e) ? events.filter((x) => x !== e) : [...events, e])} /> {t(EVENT[e])}</label>
                ))}
              </fieldset>
              <button className="btn">{t('Add webhook')}</button>
            </form>
          </section>
          <section className="card">
            <h2>{t('Latest deliveries')}</h2>
            {usingMock && <p className="notice-line">{t('In this browser demo sending is simulated, and nothing leaves your computer. The local server and AWS really send.')}</p>}
            {!data?.deliveries.length ? <p className="muted">{t('Nothing sent yet. Send a test, or claim a bundle.')}</p> : (
              <table className="data">
                <thead><tr><th scope="col">{t('Time')}</th><th scope="col">{t('Event')}</th><th scope="col">{t('Answer')}</th></tr></thead>
                <tbody>
                  {data.deliveries.slice(0, 12).map((d) => (
                    <tr key={d.at + d.messageId + d.webhookId}><td className="mono">{hhmm(d.at)}</td><td className="mono small">{d.type}</td><td>{d.ok ? '✓' : '✗'} {d.status || d.note}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
      <section className="card">
        <h2>{t('TypeScript SDK')}</h2>
        <p>{t('A typed client generated from the same OpenAPI file the server is tested against. It retries safely, so a lost answer never counts a donation twice.')}</p>
        <Code text={SDK(apiBase)} label={t('TypeScript SDK')} />
        <h3>{t('Check that a webhook is really from us')}</h3>
        <Code text={VERIFY} label={t('Check that a webhook is really from us')} />
        <p className="muted small">{t('The SDK is in the sdk folder of the project. It is not on npm yet.')}</p>
        <button className="btn ghost" onClick={download}>⬇ {t('OpenAPI file')}</button>
      </section>
      <HowItWorks>
        <ul>
          <li>{t('Webhooks follow the open Standard Webhooks format: each is signed with HMAC-SHA256 over its id, time and body, so it cannot be forged or replayed later.')}</li>
          <li>{t('A change is written first. DynamoDB Streams then puts its events in an Amazon SQS queue, and a separate Lambda function sends them, so a slow partner never slows a claim.')}</li>
          <li>{t('A failed call is tried five times over about ten minutes. After ten failures in a row the webhook switches off.')}</li>
          <li>{t('Events carry ids and quantities, never names. Addresses inside private networks are refused.')}</li>
        </ul>
      </HowItWorks>
    </div>
  );
}
