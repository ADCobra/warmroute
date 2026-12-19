import { useCallback, useState } from 'react';
import { ITEMS, perPersonFor, type Item, type State } from '../../../shared/contract';
import { api, newRequestId } from '../api';
import { ReliefMap } from '../components/ReliefMap';
import { CoverageBar } from '../components/CoverageBar';
import { EventLog } from '../components/EventLog';
import { totalPeople } from '../mock/allocate';
import { plural } from '../format';

export function Coordinator({ state }: { state: State }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      <section className="map-wrap">
        <ReliefMap state={state} highlightShelterId={selected} onSelectShelter={setSelected} />
        <div className="legend">
          <span><i className="lg lg-alloc" />Planned</span>
          <span><i className="lg lg-claimed" />Claimed</span>
          <span><i className="lg lg-transit" />On the way</span>
          <span><i className="lg lg-done" />Delivered</span>
        </div>
      </section>

      <aside className="panel">
        <div className={`card tonight ${cold ? 'cold' : ''}`}>
          <div>
            <div className="eyebrow">Tonight in Ranchi</div>
            <div className="temp">{temp}°C</div>
            <div className="muted small">
              {perPersonFor(temp) === 2 ? 'Below 5°C: 2 of each item per person' : '1 of each item per person'} ·{' '}
              {state.forecast.source === 'demo' ? 'demo forecast' : 'Open-Meteo'}
            </div>
          </div>
          <div className="stack">
            <button
              className="btn"
              disabled={busy !== null}
              onClick={() => run('temp', () => api.setForecast({ minTempC: cold ? 8 : 3 }))}
            >
              {cold ? 'Back to 8°C' : 'Cold snap: 3°C'}
            </button>
          </div>
        </div>

        <Totals state={state} />

        {error && <div className="alert">{error}</div>}

        <h2 className="section-title">Shelters</h2>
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
          />
        ))}

        <h2 className="section-title">Live activity</h2>
        <EventLog events={state.events} />

        <PlanList state={state} />

        <div className="reset-row">
          <button className="btn ghost" disabled={busy !== null} onClick={() => run('reset', () => api.resetDemo())}>
            Reset demo data
          </button>
        </div>
      </aside>
    </div>
  );
}

function Totals({ state }: { state: State }) {
  return (
    <div className="totals">
      {ITEMS.map((item) => {
        const need = state.statuses.filter((x) => x.item === item).reduce((n, x) => n + x.need, 0);
        const covered = state.statuses.filter((x) => x.item === item).reduce((n, x) => n + Math.min(x.covered, x.need), 0);
        const donated = state.bundles.filter((b) => b.item === item).reduce((n, b) => n + b.quantity, 0);
        const short = Math.max(0, need - covered);
        return (
          <div className="total" key={item}>
            <div className="eyebrow">{item}s</div>
            <div className="big">
              {covered}
              <span className="muted"> / {need}</span>
            </div>
            <div className="muted small">
              {donated} donated · {short > 0 ? <span className="short">{short} short</span> : 'all covered'}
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
}: {
  state: State;
  shelterId: string;
  selected: boolean;
  onSelect: () => void;
  busy: boolean;
  onDonation: (item: Item, qty: number) => void;
}) {
  const s = state.shelters.find((x) => x.id === shelterId)!;
  const [open, setOpen] = useState(false);
  const [item, setItem] = useState<Item>('blanket');
  const [qty, setQty] = useState(20);
  const external = s.receivedExternal.blanket + s.receivedExternal.jacket;

  return (
    <div className={`card shelter ${selected ? 'selected' : ''}`} onClick={onSelect}>
      <div className="row between">
        <div>
          <div className="shelter-name">{s.name}</div>
          <div className="muted small">
            {plural(totalPeople(s), 'person').replace('persons', 'people')} · {s.people.children} children · {s.people.elderly} elderly
          </div>
        </div>
        <span className={`tag ${s.kind}`}>{s.kind === 'outdoor' ? 'Sleeping outdoors' : 'Indoor'}</span>
      </div>
      {ITEMS.map((it) => (
        <CoverageBar key={it} state={state} shelterId={s.id} item={it} />
      ))}
      {external > 0 && (
        <div className="muted small">
          From other groups: {s.receivedExternal.blanket} blankets, {s.receivedExternal.jacket} jackets
        </div>
      )}
      <div onClick={(e) => e.stopPropagation()}>
        {!open ? (
          <button className="btn small ghost" onClick={() => setOpen(true)}>
            + Record donation from another group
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
              aria-label="Quantity"
            />
            <select value={item} onChange={(e) => setItem(e.target.value as Item)} aria-label="Item">
              <option value="blanket">blankets</option>
              <option value="jacket">jackets</option>
            </select>
            <button className="btn small" disabled={busy}>
              Save
            </button>
            <button type="button" className="btn small ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

function PlanList({ state }: { state: State }) {
  const [open, setOpen] = useState(false);
  const shelters = new Map(state.shelters.map((s) => [s.id, s]));
  const bundles = new Map(state.bundles.map((b) => [b.id, b]));
  const spare = state.bundles.filter((b) => !b.shelterId);
  return (
    <div className="plan">
      <button className="section-title as-button" onClick={() => setOpen(!open)}>
        Why each bundle goes where it goes {open ? '▾' : '▸'}
      </button>
      {open && (
        <ul className="plan-list">
          {state.allocations.map((a) => {
            const b = bundles.get(a.bundleId)!;
            return (
              <li key={a.bundleId}>
                <div className="row between">
                  <b>
                    {b.id} · {b.quantity} {b.item}s → {shelters.get(a.shelterId)?.name}
                  </b>
                  <span className={`chip st-${b.status}`}>{b.status.replace('_', ' ')}</span>
                </div>
                <div className="muted small">{a.reason}</div>
              </li>
            );
          })}
          {spare.map((b) => (
            <li key={b.id}>
              <b>
                {b.id} · {b.quantity} {b.item}s
              </b>{' '}
              <span className="chip">spare</span>
              <div className="muted small">Every shelter's {b.item} need is covered.</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
