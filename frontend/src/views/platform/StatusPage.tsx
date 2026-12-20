import { useEffect, useState } from 'react';
import type { State, StatusView } from '../../../../shared/contract';
import { platformCall } from '../../api';
import { useT } from '../../i18n';
import { HowItWorks, PageHead, hhmm, useLoad } from './common';

const WORDS = { ok: 'Everything is working', degraded: 'Working, with a problem', down: 'Claims are not working' } as const;

/** The public status page. It reads the same open endpoint anyone can call, and shows no shelter details. */
export function StatusPage({ state }: { state: State }) {
  const { t, te } = useT();
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTurn((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  const { data, error } = useLoad(() => platformCall<StatusView>('GET', '/open/v1/status'), [turn, state.updatedAt, state.planPending]);
  const overall = error ? 'down' : data?.overall;
  return (
    <div className="platform">
      <PageHead label="Service status" title={overall ? WORDS[overall] : 'Checking…'}>
        {t('Checked again every 30 seconds.')} {data && t('Last checked at {time}.', { time: hhmm(data.at) })}
      </PageHead>
      {error && <div className="alert">{t("Can't reach the backend: {error}", { error })}</div>}
      <div className="grid2">
        {data?.cities.map((c) => (
          <section className="card" key={c.id}>
            <h2>{t(c.name)}</h2>
            <table className="data">
              <tbody>
                {c.checks.map((x) => (
                  <tr key={x.name}>
                    <td>{x.ok ? '✅' : '⚠️'} {t(x.name)}</td>
                    <td className="muted">{te(x.detail)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
      <HowItWorks>
        <p>{t('GET /open/v1/status needs no sign-in. Each cell answers for its own cities, CloudFront keeps the answer for 15 seconds, and Route 53 uses the same address as its health check to decide when to fail over to Hyderabad.')}</p>
      </HowItWorks>
    </div>
  );
}
