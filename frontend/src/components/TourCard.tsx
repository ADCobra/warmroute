import { useState } from 'react';
import { ClaimConflictError, type State, type Tour, type TourPlan } from '../../../shared/contract';
import { api, newRequestId, platformCall } from '../api';
import { friendly } from '../errors';
import { useT } from '../i18n';
import { useLoad } from '../views/platform/common';

const VEHICLE = { bicycle: '🚲', scooter: '🛵', car: '🚗' } as const;
const at = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** The stops of one route, in order, with times and what is on board. */
export function TourStops({ tour, state }: { tour: Tour; state: State }) {
  const { t } = useT();
  return (
    <ol className="tour-stops">
      {tour.stops.map((s, i) => (
        <li key={`${s.placeId}-${i}`} className={s.kind === 'pickup' ? 'up' : 'down'}>
          <span className="tour-time">{s.arrive}</span>
          <span>
            <b>{s.kind === 'pickup' ? t('Pick up at {place}', { place: s.name }) : t('Deliver to {place}', { place: s.name })}</b>
            <span className="muted small">
              {t('{n} items', { n: s.items })} ({s.bundleIds.map((id) => state.bundles.find((b) => b.id === id)?.id ?? id).join(', ')}) ·{' '}
              {t('{load} of {capacity} on board after', { load: s.load, capacity: tour.capacity })}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

export function TourLine({ tour }: { tour: Tour }) {
  const { t } = useT();
  return (
    <span>
      <span aria-hidden>{VEHICLE[tour.vehicle]}</span>{' '}
      {t('{stops} stops, {km} km, done by {time}', { stops: tour.stops.length, km: tour.km, time: tour.finish })}
    </span>
  );
}

/** On the volunteer's phone: one route with several stops, taken with one tap. */
export function TourCard({ state, volunteerId, offline, onDone }: { state: State; volunteerId: string; offline: boolean; onDone: (n: { tone: 'good' | 'bad'; text: string }) => void }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const { data } = useLoad(() => platformCall<TourPlan>('POST', '/tours', { volunteerId }), [state.updatedAt, volunteerId]);
  const tour = data?.tours[0];
  if (!tour?.stops.length) return null;
  const status = new Map(state.bundles.map((b) => [b.id, b.status]));
  const free = tour.stops.filter((s) => s.kind === 'pickup').flatMap((s) => s.bundleIds.filter((id) => status.get(id) === 'available').map((id) => ({ id, stop: s })));

  async function take() {
    setBusy(true);
    let got = 0;
    const lost: string[] = [];
    try {
      for (const { id, stop } of free) {
        // Held until we should be there, plus the usual 15 minutes.
        const holdMinutes = Math.max(15, Math.min(120, at(stop.arrive) - at(tour!.start.at) + 15));
        try {
          await api.claim(id, { volunteerId, requestId: newRequestId(), holdMinutes });
          got++;
        } catch (e) {
          if (!(e instanceof ClaimConflictError)) throw e;
          lost.push(id);
        }
      }
      onDone(lost.length
        ? { tone: 'bad', text: t('You have {n} bundles. Someone else took {ids} first.', { n: got, ids: lost.join(', ') }) }
        : { tone: 'good', text: t('The route is yours: {n} bundles.', { n: got }) });
    } catch (e) {
      onDone({ tone: 'bad', text: t(friendly(e)) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="task tour" open={free.length > 0}>
      <summary><b>{t('Your route tonight')}</b> <span className="muted small"><TourLine tour={tour} /></span></summary>
      <TourStops tour={tour} state={state} />
      {free.length > 0 && (
        <button className="btn" disabled={busy || offline} onClick={take}>{busy ? '…' : t('Take this route ({n} bundles)', { n: free.length })}</button>
      )}
    </details>
  );
}
