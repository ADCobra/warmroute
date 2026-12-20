import { useCallback, useState } from 'react';
import { ITEMS, perPersonFor, type CheckinProposal, type Item, type State } from '../../../shared/contract';
import { totalPeople } from '../../../shared/engine/allocate';
import { api, newRequestId } from '../api';
import { MapView } from '../components/MapView';
import { CoverageBar } from '../components/CoverageBar';
import { EventLog } from '../components/EventLog';
import { ImpactStrip } from '../components/ImpactStrip';
import { PlanChange } from '../components/PlanChange';
import { friendly } from '../errors';
import { timeAgo } from '../format';
import { useT } from '../i18n';
import { routeSource, useRoutes } from '../useRoutes';
import { GuidedSteps } from '../components/GuidedSteps';
import { InboxCard } from './platform/IntegrationsView';
import { NightPlanCard } from '../components/NightPlanCard';
import { useMode } from '../mode';
import type { ReactNode } from 'react';

/** In Simple view an advanced panel folds away behind a one-line heading; in Expert view it is open. */
function Fold({ title, count, children, simple }: { title: string; count?: number; children: ReactNode; simple: boolean }) {
  if (!simple) return <>{children}</>;
  return (
    <details className="disclose">
      <summary>
        {title}
        {count !== undefined && <span className="count">{count}</span>}
      </summary>
      {children}
    </details>
  );
}

export function Coordinator({ state }: { state: State }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { t } = useT();
  const routes = useRoutes(state);
  const simple = useMode() === 'simple';

  const run = useCallback(async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }, []);

  const temp = state.forecast.minTempC;
  const cold = temp < 5;

  return (
    <div className="coordinator">
      <h1 className="sr-only">{t('Plan the night')}</h1>
      <section className="map-wrap" aria-label={t('Map. The list of shelters says the same in words.')}>
        <MapView key={state.tenant?.id ?? "ranchi"} state={state} highlightShelterId={selected} onSelectShelter={setSelected} routes={routes} />
        <div className="legend">
          <span><i className="lg lg-alloc" />{t('Planned')}</span>
          <span><i className="lg lg-claimed" />{t('Claimed')}</span>
          <span><i className="lg lg-transit" />{t('On the way')}</span>
          <span><i className="lg lg-done" />{t('Delivered')}</span>
          <span className="muted">
            {routeSource(routes) === 'amazon-location'
              ? t('Road routes: Amazon Location Service')
              : t('Straight lines (road routes need AWS)')}
          </span>
        </div>
      </section>

      <aside className="panel">
        {simple ? <GuidedSteps state={state} /> : <Intro />}
        <InboxCard state={state} compact />
        <NightPlanCard state={state} />
        {!simple && <ImpactStrip state={state} />}
        <Alerts state={state} />
        <div className={`card tonight ${cold ? 'cold' : ''} ${simple ? '' : 'snowy'}`}>
          <div>
            <div className="eyebrow">{t('Tonight in {city}', { city: state.tenant?.city ?? 'Ranchi' })}</div>
            <div className="temp">{temp}°C</div>
            <div className="muted small">
              {perPersonFor(temp) === 2 ? t('Below 5°C: 2 of each item per person') : t('1 of each item per person')} ·{' '}
              {state.forecast.source === 'demo' ? t('demo forecast') : 'Open-Meteo'}
            </div>
          </div>
          <div className="stack">
            <button
              className="btn"
              disabled={busy !== null}
              onClick={() => run('temp', () => api.setForecast({ minTempC: cold ? 8 : 3 }))}
            >
              {cold ? t('Back to 8°C') : t('Cold snap: 3°C')}
            </button>
            {!simple && <button
              className="btn small ghost"
              disabled={busy !== null}
              title={t('Runs on its own at 4, 7 and 10 PM IST (Amazon EventBridge)')}
              onClick={() => run('check', () => api.forecastCheck())}
            >
              {t('⏰ Run evening forecast check')}
            </button>}
          </div>
        </div>

        <Totals state={state} />

        {error && <div className="alert" role="alert">{t(friendly(error))}</div>}

        {state.planPending && <div className="card plan-change replanning" role="status"><span className="live-dot" />{t('Saved. Re-planning the night…')}</div>}
        {simple ? (state.lastPlan ? <PlanChange state={state} /> : null) : <PlanChange state={state} />}

        <h2 className="section-title">{t('Shelters')}</h2>
        {state.shelters.map((s) => (
          <ShelterCard
            key={s.id}
            state={state}
            shelterId={s.id}
            selected={selected === s.id}
            onSelect={() => setSelected(s.id === selected ? null : s.id)}
            busy={busy !== null}
            onDonation={(item, qty) =>
              run(`don-${s.id}`, () => api.externalDonation(s.id, { item, quantity: qty, requestId: newRequestId() }))
            }
            onHeadcount={(p) =>
              run(`head-${s.id}`, () => api.updateHeadcount(s.id, { people: p.people, kind: p.kind, requestId: newRequestId() }))
            }
          />
        ))}

        {simple && (
          <Fold simple title={t("Tonight's impact")}>
            <ImpactStrip state={state} />
          </Fold>
        )}
        <Fold simple={simple} title={t('Live activity')} count={state.events.length}>
          {!simple && <h2 className="section-title">{t('Live activity')}</h2>}
          <EventLog events={state.events} />
        </Fold>

        <Fold simple={simple} title={t('Why each bundle goes where it goes')}>
          <PlanList state={state} />
        </Fold>

        <div className="reset-row">
          <button className="btn ghost" disabled={busy !== null} onClick={() => run('reset', () => { localStorage.removeItem('warmroute.tourStep'); return api.resetDemo(); })}>
            {t('Reset demo data')}
          </button>
        </div>
      </aside>
    </div>
  );
}

function Totals({ state }: { state: State }) {
  const { t } = useT();
  return (
    <div className="totals">
      {ITEMS.map((item) => {
        const need = state.statuses.filter((x) => x.item === item).reduce((n, x) => n + x.need, 0);
        const covered = state.statuses.filter((x) => x.item === item).reduce((n, x) => n + Math.min(x.covered, x.need), 0);
        const donated = state.bundles.filter((b) => b.item === item).reduce((n, b) => n + b.quantity, 0);
        const short = Math.max(0, need - covered);
        return (
          <div className="total" key={item}>
            <div className="eyebrow">{t(item + 's')}</div>
            <div className="big">
              {covered}
              <span className="muted"> / {need}</span>
            </div>
            <div className="muted small">
              {t('{donated} donated', { donated })} ·{' '}
              {short > 0 ? <span className="short">{t('{short} short', { short })}</span> : t('all covered')}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ShelterCard({
  state,
  shelterId,
  selected,
  onSelect,
  busy,
  onDonation,
  onHeadcount,
}: {
  state: State;
  shelterId: string;
  selected: boolean;
  onSelect: () => void;
  busy: boolean;
  onDonation: (item: Item, qty: number) => void;
  onHeadcount: (p: CheckinProposal) => void;
}) {
  const s = state.shelters.find((x) => x.id === shelterId)!;
  const [open, setOpen] = useState(false);
  const [item, setItem] = useState<Item>('blanket');
  const [qty, setQty] = useState(20);
  const external = s.receivedExternal.blanket + s.receivedExternal.jacket;
  const { t } = useT();

  return (
    <div className={`card shelter ${selected ? 'selected' : ''}`} onClick={onSelect}>
      <div className="row between">
        <div>
          {/* Clicking anywhere on the card works too; this button is for the keyboard and screen readers. */}
          <button className="shelter-name as-button" aria-expanded={selected} onClick={(e) => { e.stopPropagation(); onSelect(); }}>{s.name}</button>
          <div className="muted small">
            {t('{people} people · {children} children · {elderly} elderly', {
              people: totalPeople(s),
              children: s.people.children,
              elderly: s.people.elderly,
            })}
          </div>
        </div>
        <span className={`tag ${s.kind}`}>{s.kind === 'outdoor' ? t('Sleeping outdoors') : t('Indoor')}</span>
      </div>
      {ITEMS.map((it) => (
        <CoverageBar key={it} state={state} shelterId={s.id} item={it} />
      ))}
      {external > 0 && (
        <div className="muted small">
          {t('From other groups: {blanket} blankets, {jacket} jackets', s.receivedExternal)}
        </div>
      )}
      {useMode() === 'simple' && !selected ? (
        <div className="muted tiny" style={{ marginTop: 6 }}>{t('Tap for check-in and donations')}</div>
      ) : (
      <div onClick={(e) => e.stopPropagation()}>
        <Checkin shelterId={s.id} busy={busy} onConfirm={onHeadcount} />
        {!open ? (
          <button className="btn small ghost" onClick={() => setOpen(true)}>
            {t('+ Record donation from another group')}
          </button>
        ) : (
          <form
            className="donation-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (qty > 0) onDonation(item, qty);
              setOpen(false);
            }}
          >
            <input
              type="number"
              min={1}
              max={500}
              value={qty}
              onChange={(e) => setQty(Number(e.target.value))}
              aria-label={t('Quantity')}
            />
            <select value={item} onChange={(e) => setItem(e.target.value as Item)} aria-label={t('Item')}>
              <option value="blanket">{t('blankets')}</option>
              <option value="jacket">{t('jackets')}</option>
            </select>
            <button className="btn small" disabled={busy}>
              {t('Save')}
            </button>
            <button type="button" className="btn small ghost" onClick={() => setOpen(false)}>
              {t('Cancel')}
            </button>
          </form>
        )}
      </div>
      )}
    </div>
  );
}

function PlanList({ state }: { state: State }) {
  const [open, setOpen] = useState(false);
  const shelters = new Map(state.shelters.map((s) => [s.id, s]));
  const bundles = new Map(state.bundles.map((b) => [b.id, b]));
  const spare = state.bundles.filter((b) => !b.shelterId);
  const { t, te } = useT();
  return (
    <div className="plan">
      <button className="section-title as-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('Why each bundle goes where it goes')} {open ? '▾' : '▸'}
      </button>
      {open && (
        <ul className="plan-list">
          {state.allocations.map((a) => {
            const b = bundles.get(a.bundleId)!;
            return (
              <li key={a.bundleId}>
                <div className="row between">
                  <b>
                    {b.id} · {b.quantity} {t(b.item + 's')} → {shelters.get(a.shelterId)?.name}
                  </b>
                  <span className={`chip st-${b.status}`}>{t(b.status.replace('_', ' '))}</span>
                </div>
                <div className="muted small">{te(a.reason)}</div>
              </li>
            );
          })}
          {spare.map((b) => (
            <li key={b.id}>
              <b>
                {b.id} · {b.quantity} {t(b.item + 's')}
              </b>{' '}
              <span className="chip">{t('spare')}</span>
              <div className="muted small">{t("Every shelter's {item} need is covered.", { item: t(b.item) })}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Intro() {
  const [hidden, setHidden] = useState(() => localStorage.getItem('warmroute.intro') === 'hidden');
  const { t } = useT();
  if (hidden) return null;
  return (
    <div className="card intro">
      <div className="row between">
        <b>{t('What am I looking at?')}</b>
        <button
          className="x"
          aria-label={t('Hide')}
          onClick={() => {
            localStorage.setItem('warmroute.intro', 'hidden');
            setHidden(true);
          }}
        >
          ×
        </button>
      </div>
      <ol className="small">
        <li>
          <b>{t('The map')}</b> {t('shows donated bundles (collection points) and the night shelters they are planned for.')}
        </li>
        <li>
          <b>{t('Coverage bars')}</b>{' '}
          {t("show how much of each shelter's need tonight is covered. Below 5 °C everyone needs two of each item.")}
        </li>
        <li>
          {t('Try')} <b>{t('▶ Story mode').replace('▶ ', '')}</b> {t('in the top bar, or open the')} <b>{t('Volunteer')}</b>{' '}
          {t('phone in a second tab. This is your own private copy of the demo, so experiment freely.')}
        </li>
      </ol>
    </div>
  );
}

/** Caretaker check-in: free text in English, Hinglish or Hindi, read by Bedrock, confirmed by a human. */
function Checkin({ shelterId, busy, onConfirm }: { shelterId: string; busy: boolean; onConfirm: (p: CheckinProposal) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [reading, setReading] = useState(false);
  const [proposal, setProposal] = useState<CheckinProposal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { t, te } = useT();
  if (!open) {
    return (
      <button className="btn small ghost" onClick={() => setOpen(true)}>
        {t('💬 Shelter check-in (Hinglish OK)')}
      </button>
    );
  }
  async function read() {
    setReading(true);
    setError(null);
    try {
      setProposal(await api.parseCheckin(shelterId, { text }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(false);
    }
  }
  const close = () => {
    setOpen(false);
    setProposal(null);
    setText('');
  };
  return (
    <div className="checkin">
      <textarea
        rows={2}
        value={text}
        placeholder="e.g. aaj raat 30 log hain, 6 bacche, 4 buzurg, sab bahar so rahe"
        onChange={(e) => {
          setText(e.target.value);
          setProposal(null);
        }}
        aria-label={t('Check-in message')}
      />
      {!proposal ? (
        <div className="row gap">
          <button className="btn small" disabled={reading || !text.trim()} onClick={read}>
            {reading ? t('Reading…') : t('Read it')}
          </button>
          <button className="btn small ghost" onClick={close}>
            {t('Cancel')}
          </button>
        </div>
      ) : (
        <div className="proposal">
          <div className="small">
            <span className="chip">{proposal.source === 'bedrock' ? t('Read by Claude on Amazon Bedrock') : t('Read by built-in parser')}</span>
          </div>
          <div>{te(proposal.summary)}</div>
          <div className="row gap">
            <button
              className="btn small good"
              disabled={busy}
              onClick={() => {
                onConfirm(proposal);
                close();
              }}
            >
              {t('Confirm and re-plan')}
            </button>
            <button className="btn small ghost" onClick={() => setProposal(null)}>
              {t('Edit')}
            </button>
          </div>
        </div>
      )}
      {error && <div className="alert small" role="alert">{t(friendly(error))}</div>}
    </div>
  );
}

/** Low-stock alerts the engine raised (published to Amazon SNS when deployed). */
function Alerts({ state }: { state: State }) {
  const { t } = useT();
  const alerts = state.alerts ?? [];
  if (alerts.length === 0) return null;
  const name = (id: string) => state.shelters.find((s) => s.id === id)?.name ?? id;
  const sns = alerts[0].channel === 'sns';
  return (
    <div className="card alerts">
      <div className="row between">
        <div className="eyebrow">📣 {t('Low-stock alerts')}</div>
        <span className={`chip ${sns ? 'aws' : ''}`}>
          {sns ? t('Sent through Amazon SNS') : t('Demo: shown here only (Amazon SNS when deployed)')}
        </span>
      </div>
      <ul className="alert-list">
        {alerts.slice(0, 3).map((a) => (
          <li key={`${a.at}-${a.shelterId}-${a.item}`}>
            <span>
              {t('{shelter}: {covered} of {need} {item} covered', {
                shelter: name(a.shelterId),
                covered: a.covered,
                need: a.need,
                item: t(a.item + 's'),
              })}
            </span>
            <span className="muted small">{timeAgo(a.at)}</span>
          </li>
        ))}
      </ul>
      <div className="muted small">{t("Alerts go out when a shelter drops below half of tonight's need.")}</div>
    </div>
  );
}
