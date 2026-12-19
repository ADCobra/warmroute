import { useEffect, useRef, useState } from 'react';
import { ClaimConflictError, type Bundle, type State } from '../../../shared/contract';
import { api, newRequestId } from '../api';
import { distanceKm, formatKm } from '../geo';

export interface PhoneNotice {
  tone: 'good' | 'bad' | 'info';
  text: string;
  alternativeBundleId?: string;
}

interface Props {
  state: State;
  volunteerId: string;
  /** Shown on top of the phone, e.g. the outcome of a race-demo claim. */
  notice?: PhoneNotice | null;
  onNotice?: (n: PhoneNotice | null) => void;
  framed?: boolean;
}

/** The volunteer's phone screen: their deliveries and nearby pickups. */
export function VolunteerPhone({ state, volunteerId, notice: external, onNotice, framed = true }: Props) {
  const v = state.volunteers.find((x) => x.id === volunteerId);
  const [localNotice, setLocalNotice] = useState<PhoneNotice | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const notice = external !== undefined ? external : localNotice;
  const setNotice = onNotice ?? setLocalNotice;

  // Tell the volunteer when the system redirects their claimed bundle.
  const lastDest = useRef(new Map<string, string | undefined>());
  const [redirected, setRedirected] = useState<Set<string>>(new Set());
  useEffect(() => {
    const next = new Set(redirected);
    let changed = false;
    for (const b of state.bundles) {
      if (b.volunteerId !== volunteerId || b.status !== 'claimed') continue;
      const prev = lastDest.current.get(b.id);
      if (prev && prev !== b.shelterId && !next.has(b.id)) {
        next.add(b.id);
        changed = true;
      }
      lastDest.current.set(b.id, b.shelterId);
    }
    if (changed) setRedirected(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, volunteerId]);

  if (!v) return <div className="phone">Unknown volunteer</div>;

  const points = new Map(state.points.map((p) => [p.id, p]));
  const shelters = new Map(state.shelters.map((s) => [s.id, s]));
  const reason = (id: string) => state.allocations.find((a) => a.bundleId === id)?.reason;

  const mine = state.bundles.filter(
    (b) => b.volunteerId === volunteerId && (b.status === 'claimed' || b.status === 'in_transit'),
  );
  const done = state.bundles.filter((b) => b.volunteerId === volunteerId && b.status === 'delivered');
  const open = state.bundles
    .filter((b) => b.status === 'available' && b.shelterId)
    .map((b) => ({ b, km: distanceKm(v, points.get(b.pointId)!) }))
    .sort((x, y) => x.km - y.km);

  async function act(key: string, fn: () => Promise<unknown>, success?: string) {
    setBusy(key);
    try {
      await fn();
      if (success) setNotice({ tone: 'good', text: success });
    } catch (e) {
      if (e instanceof ClaimConflictError) {
        setNotice({
          tone: 'bad',
          text: 'Someone else claimed this bundle a moment before you.',
          alternativeBundleId: e.conflict.alternativeBundleId,
        });
      } else {
        setNotice({ tone: 'bad', text: e instanceof Error ? e.message : String(e) });
      }
    } finally {
      setBusy(null);
    }
  }

  const claim = (b: Bundle) =>
    act(
      `claim-${b.id}`,
      () => api.claim(b.id, { volunteerId, requestId: newRequestId() }),
      `You claimed ${b.id}. Pick it up within 15 minutes.`,
    );

  const body = (
    <div className="phone-screen">
      <div className="phone-head">
        <div>
          <div className="eyebrow">Volunteer</div>
          <div className="phone-name">Hi {v.name}</div>
        </div>
        <div className="phone-stat">
          <b>{done.reduce((n, b) => n + b.quantity, 0)}</b>
          <span>delivered</span>
        </div>
      </div>

      {notice && (
        <div className={`notice ${notice.tone}`}>
          <div>{notice.text}</div>
          {notice.alternativeBundleId && (
            <button
              className="btn small"
              disabled={busy !== null}
              onClick={() => {
                const alt = state.bundles.find((x) => x.id === notice.alternativeBundleId);
                if (alt) claim(alt);
              }}
            >
              Claim {notice.alternativeBundleId} instead
            </button>
          )}
          <button className="x" aria-label="Dismiss" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}

      <div className="phone-section">Your deliveries</div>
      {mine.length === 0 && <div className="muted small pad">Nothing claimed yet. Pick a bundle below.</div>}
      {mine.map((b) => {
        const p = points.get(b.pointId)!;
        const s = b.shelterId ? shelters.get(b.shelterId) : undefined;
        return (
          <div key={b.id} className={`task ${b.status}`}>
            {redirected.has(b.id) && b.status === 'claimed' && (
              <div className="redirect">New destination: the plan changed after another update.</div>
            )}
            <div className="row between">
              <b>
                {b.id} · {b.quantity} {b.item}s
              </b>
              <span className={`chip st-${b.status}`}>{b.status === 'claimed' ? 'claimed' : 'on the way'}</span>
            </div>
            <div className="route">
              <span>{p.name}</span>
              <span className="arrow">→</span>
              <span className="to">{s?.name ?? 'Waiting for a shelter'}</span>
            </div>
            {reason(b.id) && <div className="muted small">{reason(b.id)}</div>}
            <div className="row gap">
              {b.status === 'claimed' ? (
                <button
                  className="btn"
                  disabled={busy !== null}
                  onClick={() => act(`pick-${b.id}`, () => api.pickup(b.id, { volunteerId }), `Picked up ${b.id}. Drive safe.`)}
                >
                  I've picked it up
                </button>
              ) : (
                <button
                  className="btn good"
                  disabled={busy !== null}
                  onClick={() =>
                    act(
                      `del-${b.id}`,
                      () => api.deliver(b.id, { volunteerId, requestId: newRequestId() }),
                      `Delivered ${b.quantity} ${b.item}s to ${s?.name}. Thank you!`,
                    )
                  }
                >
                  Delivered
                </button>
              )}
              <button
                className="btn ghost"
                disabled={busy !== null}
                onClick={() => act(`rel-${b.id}`, () => api.release(b.id, { volunteerId }), `Cancelled. ${b.id} is open for others.`)}
              >
                Can't make it
              </button>
            </div>
          </div>
        );
      })}

      <div className="phone-section">Pickups near you</div>
      {open.length === 0 && <div className="muted small pad">No open pickups right now.</div>}
      {open.slice(0, 6).map(({ b, km }) => (
        <div key={b.id} className="pickup">
          <div>
            <b>
              {b.quantity} {b.item}s
            </b>{' '}
            <span className="muted small">· {b.id}</span>
            <div className="muted small">
              {points.get(b.pointId)?.name} ({formatKm(km)}) → {shelters.get(b.shelterId!)?.name}
            </div>
          </div>
          <button className="btn small" disabled={busy !== null} onClick={() => claim(b)}>
            {busy === `claim-${b.id}` ? '…' : 'Claim'}
          </button>
        </div>
      ))}
    </div>
  );

  if (!framed) return body;
  return (
    <div className="phone">
      <div className="phone-notch" />
      {body}
    </div>
  );
}
