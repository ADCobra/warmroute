import { useEffect, useState } from 'react';
import { backendLabel, getTraces, localServer, onTrace, usingMock } from '../api';
import { useT } from '../i18n';
import { sandbox } from '../sandbox';

/** Shows what AWS did for each request: Lambda time, DynamoDB conditional writes, retries. */
export function UnderTheHood({ onClose }: { onClose: () => void }) {
  const { t: tr } = useT();
  const where = usingMock ? tr('engine') : localServer ? tr('local server') : 'Lambda';
  const [, bump] = useState(0);
  useEffect(() => onTrace(() => bump((n) => n + 1)), []);
  const traces = getTraces();
  return (
    <aside className="hood" aria-label={tr('Under the hood')}>
      <div className="row between">
        <h2>{tr('Under the hood')}</h2>
        <button className="x" aria-label={tr('Close')} onClick={onClose}>
          ×
        </button>
      </div>
      <div className="hood-chain">
        {usingMock ? (
          <>
            <span>{tr('Browser')}</span>→<span>{tr('Same engine as Lambda')}</span>→<span>localStorage</span>
          </>
        ) : localServer ? (
          <>
            <span>{tr('Browser')}</span>→<span>{tr('Local server, same code as Lambda')}</span>→<span>{tr('In-memory table')}</span>
          </>
        ) : (
          <>
            <span>Amplify</span>→<span>API Gateway</span>→<span>Lambda</span>→<span>DynamoDB</span>
            <span className="side">+ EventBridge sweep · Bedrock check-ins</span>
          </>
        )}
      </div>
      <div className="muted small">
        {tr('Backend')}: {tr(backendLabel)} · {tr('your private demo')}: <code>{sandbox}</code>
      </div>
      <p className="muted small">
        {tr('Each change is written only if nobody else wrote first. If they did, the write is refused, the data is read again and the change is retried. On AWS that check is a DynamoDB conditional transaction.')}
      </p>
      {traces.length === 0 && <div className="muted small">{tr('Do something (claim a bundle, record a donation) to see the calls.')}</div>}
      <ol className="traces">
        {traces.map((t, i) => (
          <li key={t.at + '-' + i} className={t.status >= 400 ? 'err' : ''}>
            <div className="row between">
              <code>
                {t.method} {t.path}
              </code>
              <span className={`chip ${t.status >= 400 ? 'st-bad' : 'st-ok'}`}>{t.status}</span>
            </div>
            <div className="small">{t.outcome}</div>
            <div className="muted small">
              {tr('{n} ms round trip', { n: t.ms })}{t.serverMs !== undefined ? ` · ${tr('{n} ms in {where}', { n: t.serverMs, where })}` : ''}
              {t.store ? ` · ${t.store}` : ''}
              {t.attempts ? ` · ${tr('attempts: {n}', { n: t.attempts })}` : ''}
              {t.conflicts ? ` · ${tr('refused writes: {n}', { n: t.conflicts })}` : ''}
            </div>
            {t.requestId && <div className="muted tiny">{tr('request')} {t.requestId}</div>}
          </li>
        ))}
      </ol>
    </aside>
  );
}
