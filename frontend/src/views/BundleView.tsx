import { useState } from 'react';
import { ClaimConflictError, type State } from '../../../shared/contract';
import { api, newRequestId } from '../api';
import { Qr } from '../components/Qr';
import { linkTo } from '../sandbox';

const STATUS_TEXT: Record<string, string> = {
  available: 'Waiting at the pick-up point',
  claimed: 'A volunteer is on the way to pick it up',
  in_transit: 'On the way to the shelter',
  delivered: 'Delivered',
  redirected: 'Sent to a shelter that needs it more',
};

/**
 * What a QR label on a bundle opens. Donors see where their blankets went;
 * a volunteer can claim, pick up and deliver from the same page.
 */
export function BundleView({ state, bundleId }: { state: State; bundleId?: string }) {
  const b = state.bundles.find((x) => x.id === bundleId);
  const [volunteer, setVolunteer] = useState<string>(b?.volunteerId ?? state.volunteers[0]?.id ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!b) {
    return (
      <div className="page">
        <h1>Bundle not found</h1>
        <p className="muted">
          No bundle called {bundleId} in this demo. <a href="#/labels">See all labels</a>.
        </p>
      </div>
    );
  }
  const point = state.points.find((p) => p.id === b.pointId);
  const shelter = (id?: string) => state.shelters.find((s) => s.id === id)?.name;
  const who = (id?: string) => state.volunteers.find((v) => v.id === id)?.name;
  const reason = state.allocations.find((a) => a.bundleId === b.id)?.reason;
  const owner = b.volunteerId ?? volunteer;

  async function act(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
    } catch (e) {
      setMsg(e instanceof ClaimConflictError ? 'Someone else claimed it a moment earlier.' : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page bundle-page">
      <div className="card bundle-hero">
        <div>
          <div className="eyebrow">Bundle {b.id}</div>
          <h1>
            {b.quantity} {b.item}s
          </h1>
          <div className={`status-line st-${b.status}`}>{STATUS_TEXT[b.status]}</div>
          <div className="route">
            <span>{point?.name}</span>
            <span className="arrow">→</span>
            <span className="to">{shelter(b.shelterId) ?? 'Spare: every shelter is covered'}</span>
          </div>
          {reason && <p className="muted small">{reason}</p>}
        </div>
        <div className="center">
          <Qr value={linkTo('/b/' + b.id)} />
          <div className="muted tiny">Scan to follow this bundle</div>
        </div>
      </div>

      <h2 className="section-title">Journey</h2>
      <ol className="timeline">
        {(b.history ?? []).map((h, i) => (
          <li key={i}>
            <span className="tl-time">{new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            <span>
              <b>{STATUS_TEXT[h.status]}</b>
              {h.shelterId && <> · for {shelter(h.shelterId)}</>}
              {h.volunteerId && h.status !== 'available' && <> · {who(h.volunteerId)}</>}
            </span>
          </li>
        ))}
      </ol>

      {b.status !== 'delivered' && (
        <div className="card">
          <div className="eyebrow">Volunteer? (no login in the demo)</div>
          {b.status === 'available' && (
            <div className="row gap">
              <select value={volunteer} onChange={(e) => setVolunteer(e.target.value)} aria-label="Volunteer">
                {state.volunteers.map((v) => (
                  <option key={v.id} value={v.id}>
                    I'm {v.name}
                  </option>
                ))}
              </select>
              <button className="btn" disabled={busy || !b.shelterId}
                onClick={() => act(() => api.claim(b.id, { volunteerId: volunteer, requestId: newRequestId() }), `Claimed. Pick it up within 15 minutes.`)}>
                Claim this bundle
              </button>
            </div>
          )}
          {b.status === 'claimed' && (
            <button className="btn" disabled={busy} onClick={() => act(() => api.pickup(b.id, { volunteerId: owner }), 'Picked up. Drive safe.')}>
              {who(owner)}: I've picked it up
            </button>
          )}
          {b.status === 'in_transit' && (
            <button className="btn good" disabled={busy}
              onClick={() => act(() => api.deliver(b.id, { volunteerId: owner, requestId: newRequestId() }), 'Delivered. Thank you!')}>
              {who(owner)}: Delivered
            </button>
          )}
          {msg && <div className="notice info">{msg}</div>}
        </div>
      )}
    </div>
  );
}
