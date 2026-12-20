import { monthlyCost } from '../../../../shared/engine/cost';
import { MEASURED } from '../../../../shared/engine/usage';
import type { CostsView, State } from '../../../../shared/contract';
import { platformCall } from '../../api';
import { friendly } from '../../errors';
import { useT } from '../../i18n';
import { HowItWorks, PageHead, useLoad } from './common';

const SCALES = [1_000, 100_000, 1_000_000];
const usd = (n: number) => (n >= 100 ? '$' + Math.round(n).toLocaleString('en-US') : '$' + n.toFixed(2));
const each = (n: number) => (n >= 0.01 ? '$' + n.toFixed(3) : (n * 100).toFixed(3) + '¢');

const small = (n: number) => (n === 0 ? '$0' : n < 0.01 ? '$' + n.toPrecision(2) : usd(n));
const SOURCE: Record<CostsView['source'], string> = {
  logs: 'Added up each night from this city’s own requests on AWS.',
  metered: 'Counted from the requests this computer served, at AWS prices.',
  estimate: 'Estimated from tonight’s activity in this demo, at AWS prices.',
};

/** What this city has cost: its own requests, priced, plus its share of the fixed lines. */
function CityCosts({ state }: { state: State }) {
  const { t } = useT();
  const { data: c, error } = useLoad(() => platformCall<CostsView>('GET', '/costs'), [state.journalSeq, state.updatedAt]);
  if (error) return <div className="alert">{t(friendly(new Error(error)))}</div>;
  if (!c) return null;
  const days = c.days.slice(-14);
  const top = Math.max(...days.map((d) => d.usd), 1e-9);
  return (
    <section className="card snowy">
      <h2>{t('{city} this month', { city: state.tenant?.city ?? 'Ranchi' })}</h2>
      <dl className="log-counts">
        <div><dt>{t('So far')}</dt><dd>{small(c.monthToDate)}</dd></div>
        <div><dt>{t('By the end of the month')}</dt><dd>{small(c.monthForecast)}</dd></div>
        <div><dt>{t('Per delivery')}</dt><dd>{c.perDelivery === undefined ? '–' : small(c.perDelivery)}</dd></div>
        <div><dt>{t('Share of the fixed costs')}</dt><dd>{small(c.fixedShare)}</dd></div>
      </dl>
      {c.anomaly && <div className="alert">{t('{day} cost {usd}, when a usual day is {usual}. Look at the request logs.', { day: c.anomaly.day, usd: small(c.anomaly.usd), usual: small(c.anomaly.usual) })}</div>}
      {days.length > 0 && (
        <table className="data cost-days">
          <thead><tr><th scope="col">{t('Day')}</th><th scope="col">{t('Requests')}</th><th scope="col">{t('Deliveries')}</th><th scope="col">{t('Cost')}</th><th aria-hidden /></tr></thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day}><th scope="row" className="mono">{d.day.slice(5)}</th><td>{d.requests.toLocaleString('en-IN')}</td><td>{d.deliveries}</td><td>{small(d.usd)}</td>
                <td className="cost-bar" aria-hidden><i style={{ width: `${(d.usd / top) * 100}%` }} /></td></tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted small">{t(SOURCE[c.source])} {t('It covers API Gateway, Lambda and DynamoDB.')}</p>
      <p className="notice-line">{c.season === 'winter' ? t('Winter setting: timed jobs run every minute.') : t('Off-season setting: timed jobs run once an hour.')} {t('From March to October they slow down by themselves.')}</p>
    </section>
  );
}

/** One-page cost model, calculated from AWS's Mumbai prices and the usage measured per delivery. */
export function CostView({ state }: { state: State }) {
  const { t } = useT();
  const all = SCALES.map((n) => monthlyCost(n, MEASURED, { cities: 2 }));
  const idle = (cities: number, season: 'winter' | 'off-season') => usd(monthlyCost(1, MEASURED, { cities, season }).total);
  return (
    <div className="platform">
      <PageHead label="Cost model" title="What it costs to run">
        {t('An estimate of the monthly AWS bill in Mumbai, from list prices and the usage measured for one delivery.')}
      </PageHead>
      <CityCosts state={state} />
      <section className="card snowy">
        <table className="data">
          <thead>
            <tr><th scope="col">{t('Deliveries a month')}</th>{SCALES.map((n) => <th scope="col" key={n}>{n.toLocaleString('en-IN')}</th>)}</tr>
          </thead>
          <tbody>
            {all[0].lines.map((l, i) => (
              <tr key={l.name}>
                <td>{t(l.name)} <span className="muted tiny">{t(l.note)}</span></td>
                {all.map((c, n) => <td key={n}>{usd(c.lines[i].usd)}</td>)}
              </tr>
            ))}
            <tr><td><b>{t('Total')}</b></td>{all.map((c, n) => <td key={n}><b>{usd(c.total)}</b></td>)}</tr>
            <tr><td><b>{t('Per delivery')}</b></td>{all.map((c, n) => <td key={n}><b>{each(c.perDelivery)}</b></td>)}</tr>
          </tbody>
        </table>
        <p className="muted tiny">{t('US dollars before tax, after the always-free allowances. Map tiles, Claude check-ins, SMS and WhatsApp fees are not included. Nothing here has been billed yet: the stack has not run on AWS.')}</p>
      </section>
      <section className="card">
        <h2>{t('A month when nobody uses it')}</h2>
        <table className="data">
          <thead><tr><th scope="col">{t('Cities')}</th><th scope="col">{t('Winter setting')}</th><th scope="col">{t('Off-season setting')}</th></tr></thead>
          <tbody>{[2, 100].map((n) => <tr key={n}><th scope="row">{n}</th><td>{idle(n, 'winter')}</td><td>{idle(n, 'off-season')}</td></tr>)}</tbody>
        </table>
        <p className="muted small">{t('Almost everything is paid per use, so an idle summer is cheap anyway. Slowing the timed jobs matters once there are many cities. The firewall, the alarms and the encryption key cost the same all year.')}</p>
      </section>
      <HowItWorks>
        <ul>
          <li>{t('Read and write units come from a metered copy of the database that follows DynamoDB’s billing rules, not from a guess.')}</li>
          <li>{t('Every request’s log line carries its city and its cost, so a saved query shows the real cost per city and per delivery.')}</li>
          <li>{t('AWS Budgets emails the operators at 50%, 80% and 100% of the monthly limit.')}</li>
        </ul>
      </HowItWorks>
    </div>
  );
}
