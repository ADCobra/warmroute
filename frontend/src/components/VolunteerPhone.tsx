import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ClaimConflictError, type Bundle, type State } from '../../../shared/contract';
import { api, localServer, uploadDeliveryPhoto, usingMock, volunteerAction } from '../api';
import { friendly } from '../errors';
import { distanceKm, formatKm } from '../geo';
import { useT } from '../i18n';
import { useLowData } from '../lowData';
import {
  getLastFlush,
  isOffline,
  isSimulatedOffline,
  onOfflineChange,
  queued,
  setSimulatedOffline,
  type QueuedAction,
  type QueuedKind,
} from '../offline';
import { TourCard } from './TourCard';
import { legKey, useRoutes } from '../useRoutes';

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
  /** Offer tonight's route (not in the race demo, which is about one bundle). */
  tour?: boolean;
}

/** Re-renders when connectivity or the offline queue changes. */
function useOffline() {
  const snapshot = useRef('');
  return useSyncExternalStore(onOfflineChange, () => {
    const next = JSON.stringify([isOffline(), isSimulatedOffline(), queued(), getLastFlush()?.at]);
    if (next !== snapshot.current) snapshot.current = next;
    return snapshot.current;
  });
}

const QUEUED_LABEL: Record<QueuedKind, string> = {
  claim: 'Claim',
  pickup: "I've picked it up",
  deliver: 'Delivered',
  release: "Can't make it",
};

/** The volunteer's phone screen: their deliveries and nearby pickups. */
export function VolunteerPhone({ state, volunteerId, notice: external, onNotice, framed = true, tour = false }: Props) {
  const v = state.volunteers.find((x) => x.id === volunteerId);
  const [localNotice, setLocalNotice] = useState<PhoneNotice | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const notice = external !== undefined ? external : localNotice;
  const setNotice = onNotice ?? setLocalNotice;
  const { t, te } = useT();
  const routes = useRoutes(state);
  useOffline();
  const offline = isOffline();
  const simulated = isSimulatedOffline();
  const waiting = queued().filter((a) => a.volunteerId === volunteerId);

  // Tell the volunteer what happened to the actions they made offline.
  const seenFlush = useRef(getLastFlush()?.at);
  const flushed = getLastFlush();
  useEffect(() => {
    if (!flushed || flushed.at === seenFlush.current) return;
    seenFlush.current = flushed.at;
    const failed = flushed.failed.filter((f) => f.action.volunteerId === volunteerId);
    if (failed.length) {
      const f = failed[0];
      setNotice({ tone: 'bad', text: t("Couldn't send: {what} ({error}).", { what: `${t(QUEUED_LABEL[f.action.kind])} ${f.action.bundleId}`, error: t(friendly(new Error(f.error))) }) });
    } else if (flushed.sent) {
      setNotice({ tone: 'good', text: t('Sent {n} saved actions.', { n: flushed.sent }) });
    }
  }, [flushed, volunteerId, setNotice, t]);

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

  if (!v) return <div className="phone">{t('Unknown volunteer')}</div>;

  const points = new Map(state.points.map((p) => [p.id, p]));
  const shelters = new Map(state.shelters.map((s) => [s.id, s]));
  const reason = (id: string) => state.allocations.find((a) => a.bundleId === id)?.reason;
  const pending = (id: string) => waiting.find((a) => a.bundleId === id);

  const mine = state.bundles.filter(
    (b) => b.volunteerId === volunteerId && (b.status === 'claimed' || b.status === 'in_transit'),
  );
  const done = state.bundles.filter((b) => b.volunteerId === volunteerId && b.status === 'delivered');
  const open = state.bundles
    .filter((b) => b.status === 'available' && b.shelterId)
    .map((b) => ({ b, km: distanceKm(v, points.get(b.pointId)!) }))
    .sort((x, y) => x.km - y.km);

  const eta = (b: Bundle) => {
    const r = b.shelterId ? routes.get(legKey(b.pointId, b.shelterId)) : undefined;
    if (!r) return null;
    return r.source === 'amazon-location'
      ? t('{km} km · ~{min} min by road', { km: r.distanceKm, min: r.durationMin })
      : t('{km} km · ~{min} min (straight line)', { km: r.distanceKm, min: r.durationMin });
  };

  async function act(key: string, kind: QueuedKind, b: Bundle, success: string) {
    setBusy(key);
    try {
      const result = await volunteerAction(kind, b.id, volunteerId);
      setNotice({ tone: result === 'queued' ? 'info' : 'good', text: result === 'queued' ? t('Saved offline. It will be sent when you are back online.') : success });
    } catch (e) {
      if (e instanceof ClaimConflictError) {
        setNotice({
          tone: 'bad',
          text: t('Someone else claimed this bundle a moment before you.'),
          alternativeBundleId: e.conflict.alternativeBundleId,
        });
      } else {
        setNotice({ tone: 'bad', text: t(friendly(e)) });
      }
    } finally {
      setBusy(null);
    }
  }

  const claim = (b: Bundle) => act(`claim-${b.id}`, 'claim', b, t('You claimed {id}. Pick it up within 15 minutes.', { id: b.id }));

  const queuedChip = (a?: QueuedAction) =>
    a && (
      <span className="chip queued" title={t('Saved offline. It will be sent when you are back online.')}>
        ⏳ {t('queued')}: {t(QUEUED_LABEL[a.kind])}
      </span>
    );

  const body = (
    <div className="phone-screen">
      <div className="phone-head">
        <div>
          <div className="eyebrow">{t('Volunteer')}</div>
          <div className="phone-name">{t('Hi {name}', { name: v.name })}</div>
        </div>
        <div className="phone-stat">
          <b>{done.reduce((n, b) => n + b.quantity, 0)}</b>
          <span>{t('delivered')}</span>
        </div>
      </div>

      <div className={`net-row ${offline ? 'off' : 'on'}`}>
        <span>
          {offline ? '📵' : '📶'} {offline ? (simulated ? t('Offline (simulated)') : t('No signal')) : t('Online')}
        </span>
        <label className="switch small">
          <input type="checkbox" checked={simulated} onChange={(e) => setSimulatedOffline(e.target.checked)} />
          {t('Offline (simulated)')}
        </label>
      </div>

      {notice && (
        <div className={`notice ${notice.tone}`} role={notice.tone === 'bad' ? 'alert' : 'status'}>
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
              {t('Claim {id} instead', { id: notice.alternativeBundleId })}
            </button>
          )}
          <button className="x" aria-label={t('Dismiss')} onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}

      {waiting.length > 0 && (
        <>
          <div className="phone-section">{t('Waiting to send ({n})', { n: waiting.length })}</div>
          <ul className="queue-list small">
            {waiting.map((a) => (
              <li key={a.id}>
                ⏳ {t(QUEUED_LABEL[a.kind])} · <b>{a.bundleId}</b>
              </li>
            ))}
          </ul>
        </>
      )}

      {tour && <TourCard state={state} volunteerId={volunteerId} offline={offline} onDone={setNotice} />}

      <div className="phone-section">{t('Your deliveries')}</div>
      {mine.length === 0 && <div className="muted small pad">{t('Nothing claimed yet. Pick a bundle below.')}</div>}
      {mine.map((b) => {
        const p = points.get(b.pointId)!;
        const s = b.shelterId ? shelters.get(b.shelterId) : undefined;
        const q = pending(b.id);
        return (
          <div key={b.id} className={`task ${b.status}`}>
            {redirected.has(b.id) && b.status === 'claimed' && (
              <div className="redirect">{t('New destination: the plan changed after another update.')}</div>
            )}
            <div className="row between">
              <b>
                {b.id} · {b.quantity} {t(b.item + 's')}
              </b>
              <span className={`chip st-${b.status}`}>{b.status === 'claimed' ? t('claimed') : t('on the way')}</span>
            </div>
            <div className="route">
              <span>{p.name}</span>
              <span className="arrow">→</span>
              <span className="to">{s?.name ?? t('Waiting for a shelter')}</span>
            </div>
            {eta(b) && <div className="eta small">🛣️ {eta(b)}</div>}
            {reason(b.id) && <div className="muted small">{te(reason(b.id)!)}</div>}
            {q ? (
              queuedChip(q)
            ) : (
              <div className="row gap">
                {b.status === 'claimed' ? (
                  <button
                    className="btn"
                    disabled={busy !== null}
                    onClick={() => act(`pick-${b.id}`, 'pickup', b, t('Picked up {id}. Drive safe.', { id: b.id }))}
                  >
                    {t("I've picked it up")}
                  </button>
                ) : (
                  <button
                    className="btn good"
                    disabled={busy !== null}
                    onClick={() =>
                      act(
                        `del-${b.id}`,
                        'deliver',
                        b,
                        t('Delivered {qty} {item} to {shelter}. Thank you!', { qty: b.quantity, item: t(b.item + 's'), shelter: s?.name ?? '' }),
                      )
                    }
                  >
                    {t('Delivered')}
                  </button>
                )}
                <button
                  className="btn ghost"
                  disabled={busy !== null}
                  onClick={() => act(`rel-${b.id}`, 'release', b, t('Cancelled. {id} is open for others.', { id: b.id }))}
                >
                  {t("Can't make it")}
                </button>
              </div>
            )}
          </div>
        );
      })}

      {done.length > 0 && (
        <>
          <div className="phone-section">{t('Delivered today')}</div>
          {done.map((b) => (
            <DeliveredItem key={b.id} bundle={b} volunteerId={volunteerId} shelter={shelters.get(b.shelterId ?? '')?.name} offline={offline} />
          ))}
        </>
      )}

      <div className="phone-section">{t('Pickups near you')}</div>
      {open.length === 0 && <div className="muted small pad">{t('No open pickups right now.')}</div>}
      {open.slice(0, 6).map(({ b, km }) => (
        <div key={b.id} className="pickup">
          <div>
            <b>
              {b.quantity} {t(b.item + 's')}
            </b>{' '}
            <span className="muted small">· {b.id}</span>
            <div className="muted small">
              {points.get(b.pointId)?.name} ({formatKm(km)}) → {shelters.get(b.shelterId!)?.name}
            </div>
          </div>
          {pending(b.id) ? (
            queuedChip(pending(b.id))
          ) : (
            <button className="btn small" disabled={busy !== null} onClick={() => claim(b)}>
              {busy === `claim-${b.id}` ? '…' : t('Claim')}
            </button>
          )}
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

/** A delivered bundle, with its delivery photo (Amazon S3) or a button to add one. */
function DeliveredItem({ bundle: b, volunteerId, shelter, offline }: { bundle: Bundle; volunteerId: string; shelter?: string; offline: boolean }) {
  const { t } = useT();
  const [uploading, setUploading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [wanted, setWanted] = useState(!useLowData());
  const url = usePhotoUrl(b, wanted);
  return (
    <div className="task delivered">
      <div className="row between">
        <b>
          {b.id} · {b.quantity} {t(b.item + 's')}
        </b>
        <span className="chip st-delivered">{t('delivered')}</span>
      </div>
      <div className="muted small">→ {shelter}</div>
      {b.photo && !wanted ? (
        <button className="btn small ghost" onClick={() => setWanted(true)}>{t('Show photo')}</button>
      ) : url ? (
        <img className="delivery-photo" src={url} alt={t('Delivery photo')} />
      ) : (
        <label className={`btn small ghost photo-btn ${offline || uploading ? 'disabled' : ''}`}>
          {uploading ? t('Uploading…') : t('📷 Add delivery photo')}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            disabled={offline || uploading}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              setUploading(true);
              setMsg(null);
              try {
                await uploadDeliveryPhoto(b.id, volunteerId, file);
                setMsg(usingMock ? t('Photo saved (demo: kept in this browser).') : localServer ? t('Photo saved on the local server.') : t('Photo saved to Amazon S3.'));
              } catch (err) {
                setMsg(t(friendly(err)));
              } finally {
                setUploading(false);
              }
            }}
          />
        </label>
      )}
      {offline && !url && <div className="muted tiny">{t('Photos need a connection.')}</div>}
      {msg && <div className="muted small">{msg}</div>}
    </div>
  );
}

/** Short-lived URL for a bundle's delivery photo (presigned S3 GET), refreshed when the photo changes. */
export function usePhotoUrl(b: Bundle, wanted = true) {
  const [url, setUrl] = useState<string | null>(null);
  const key = b.photo?.key;
  useEffect(() => {
    setUrl(null);
    if (!key || !wanted) return;
    let live = true;
    api
      .photoView(b.id)
      .then((v) => live && setUrl(v.url))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [b.id, key, wanted]);
  return url;
}
