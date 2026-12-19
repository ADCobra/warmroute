import { useEffect, useState } from 'react';
import { backendLabel, getTraces, onTrace, usingMock } from '../api';
import { sandbox } from '../sandbox';

/** Shows what AWS did for each request: Lambda time, DynamoDB conditional writes, retries. */
export function UnderTheHood({ onClose }: { onClose: () => void }) {
  const [, bump] = useState(0);
  useEffect(() => onTrace(() => bump((n) => n + 1)), []);
  const traces = getTraces();
  return (
    <aside className="hood" aria-label="Under the hood">
      <div className="row between">
        <h2>Under the hood</h2>
        <button className="x" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="hood-chain">
        {usingMock ? (
          <>
            <span>Browser</span>→<span>Same engine as Lambda</span>→<span>localStorage</span>
          </>
        ) : (
          <>
            <span>Amplify</span>→<span>API Gateway</span>→<span>Lambda</span>→<span>DynamoDB</span>
            <span className="side">+ EventBridge sweep · Bedrock check-ins</span>
          </>
        )}
      </div>
      <div className="muted small">
        Backend: {backendLabel} · your private demo: <code>{sandbox}</code>
      </div>
      <p className="muted small">
        Every change is one DynamoDB transaction with a condition on the demo's revision and, for claims, on the bundle's
        version and expiry. If someone else wrote first, DynamoDB rejects the write and the Lambda re-reads and retries.
      </p>
      {traces.length === 0 && <div className="muted small">Do something (claim a bundle, record a donation) to see the calls.</div>}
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
              {t.ms} ms round trip{t.serverMs !== undefined ? ` · ${t.serverMs} ms in ${usingMock ? 'engine' : 'Lambda'}` : ''}
              {t.store ? ` · ${t.store}` : ''}
              {t.attempts ? ` · ${t.attempts} attempt${t.attempts === 1 ? '' : 's'}` : ''}
              {t.conflicts ? ` · ${t.conflicts} condition check${t.conflicts === 1 ? '' : 's'} failed` : ''}
            </div>
            {t.requestId && <div className="muted tiny">request {t.requestId}</div>}
          </li>
        ))}
      </ol>
    </aside>
  );
}
