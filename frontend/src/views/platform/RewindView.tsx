import { useEffect, useMemo, useState } from 'react';
import type { EventsView, State } from '../../../../shared/contract';
import { platformCall } from '../../api';
import { MapView } from '../../components/MapView';
import { useT } from '../../i18n';
import { HowItWorks, PageHead, Problem, hhmm, pct, useLoad } from './common';
import { shelterCoverage } from '../../format';

const ICON: Record<string, string> = {
  genesis: '🌱', snapshot: '📦', claim: '✋', pickup: '🎒', deliver: '✅', release: '↩️', donation: '🎁', 'external-donation': '🎁',
  forecast: '🌡️', 'forecast-check': '🌡️', tick: '⏱️', headcount: '👥', 'inbox-add': '💬', 'inbox-resolve': '📥', photo: '📷', reset: '🔄', plan: '🧭',
};

/** "Rewind the night": the append-only journal, replayed to any moment, plus read models built from it. */
export function RewindView({ state }: { state: State }) {
  const { t, te } = useT();
  const { data, error } = useLoad(() => platformCall<EventsView>('GET', '/events'), [state.updatedAt, state.journalSeq, state.planPending]);
  const [seq, setSeq] = useState<number | null>(null);
  const [past, setPast] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const entries = useMemo(() => [...(data?.entries ?? [])].reverse(), [data]);
  const first = entries[0]?.seq ?? 0;
  const seqNow = entries.at(-1)?.seq ?? state.journalSeq ?? 0;
  const at = seq ?? seqNow;
  const live = seq === null || seq >= seqNow;

  useEffect(() => {
    if (live) return setPast(null);
    let ok = true;
    setBusy(true);
    const timer = setTimeout(() => {
      platformCall<State>('POST', '/events/replay', { seq: at })
        .then((s) => ok && setPast(s))
        .catch(() => ok && setSeq(null))
        .finally(() => ok && setBusy(false));
    }, 120);
    return () => {
      ok = false;
      clearTimeout(timer);
    };
  }, [at, live]);

  const shown = past ?? state;
  const entry = entries.find((e) => e.seq === at);
  const delivered = shown.bundles.filter((b) => b.status === 'delivered').length;
  const worst = Math.min(...shown.shelters.map((s) => shelterCoverage(shown, s.id, 'blanket').ratio));
  const p = data?.projections;

  return (
    <div className="platform">
      <PageHead label="Event sourcing · CQRS" title="Rewind the night">
        {t('Every change is written to an append-only journal. Drag the slider to see the city exactly as it was at any moment; nothing live changes.')}
      </PageHead>
      <Problem error={error} />

      <section className="card snowy">
        <div className="timebar">
          <span className="pill">#{at}</span>
          <input type="range" min={first} max={seqNow} value={at} onChange={(e) => setSeq(Number(e.target.value))} aria-label={t('Moment of the night')} />
          <button className="btn ghost" onClick={() => setSeq(null)} disabled={live}>{t('Back to now')}</button>
        </div>
        <p className="muted" style={{ margin: '8px 0 0' }}>
          {live ? <><span className="live-dot" />{t('Live: the current state')}</> : <>{busy ? '…' : '⏪'} {entry ? `${hhmm(entry.at)} · ${ICON[entry.action] ?? '•'} ${te(entry.summary)}` : ''}</>}
        </p>
      </section>

      <div className="grid2">
        <section className="card rewind-map">
          <MapView state={shown} />
        </section>
        <section className="card">
          <h2>{t('At this moment')}</h2>
          <dl className="kv">
            <dt>{t('Temperature')}</dt><dd>{shown.forecast.minTempC} °C</dd>
            <dt>{t('Delivered')}</dt><dd>{delivered} / {shown.bundles.length} {t('bundles')}</dd>
            <dt>{t('Worst-covered shelter')}</dt><dd>{pct(worst)}</dd>
            <dt>{t('Journal entry')}</dt><dd>#{at} {t('of')} {seqNow}</dd>
          </dl>
          <h2 style={{ marginTop: 16 }}>{t('Journal')}</h2>
          <ol className="journal">
            {[...entries].reverse().slice(0, 40).map((e) => (
              <li key={e.seq} className={e.seq === at ? 'on' : ''}>
                <button onClick={() => setSeq(e.seq)}>
                  <span className="mono">#{e.seq}</span> {hhmm(e.at)} {ICON[e.action] ?? '•'} {te(e.summary)}
                  {e.actor && <span className="pill small">{e.actor}</span>}
                </button>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {p && (
        <details className="disclose card">
          <summary>{t('Read models built from the journal')}</summary>
          <div className="grid2 disclose-body">
            <table className="data">
              <thead><tr><th>{t('Volunteer')}</th><th>{t('Claims')}</th><th>{t('Delivered')}</th><th>{t('Cancels')}</th><th>{t('Items')}</th></tr></thead>
              <tbody>{p.volunteers.map((v) => <tr key={v.volunteerId}><td>{v.name}</td><td>{v.claims}</td><td>{v.deliveries}</td><td>{v.cancels}</td><td>{v.itemsDelivered}</td></tr>)}</tbody>
            </table>
            <table className="data">
              <thead><tr><th>{t('Shelter')}</th><th>{t('Delivered')}</th><th>{t('Donated')}</th><th>{t('Check-ins')}</th></tr></thead>
              <tbody>{p.shelters.map((s) => <tr key={s.shelterId}><td>{s.name}</td><td>{s.deliveredItems}</td><td>{s.donatedItems}</td><td>{s.checkins}</td></tr>)}</tbody>
            </table>
          </div>
        </details>
      )}

      <HowItWorks>
        <p>{t('Each change writes the one bundle or shelter it touches and its journal entry in a single DynamoDB transaction, so they can never disagree. A DynamoDB Stream sends each new entry to a projector Lambda, which files it in the S3 data lake as Parquet for Athena and pushes just the changed items to every connected phone.')}</p>
        <p>{t('Rewinding replays the journal from the start through the same engine code, with the recorded time and forecast, so the result is exact. Tests replay random nights and check that every bundle, shelter and alert comes out the same.')}</p>
      </HowItWorks>
    </div>
  );
}
