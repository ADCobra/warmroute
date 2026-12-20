import type { State, TourPlan } from '../../../../shared/contract';
import { platformCall } from '../../api';
import { TourLine, TourStops } from '../../components/TourCard';
import { useT } from '../../i18n';
import { HowItWorks, PageHead, Problem, useLoad } from './common';

const COLOURS = ['#2457c5', '#b5430f', '#146c43', '#7a3fa0', '#8a5a00', '#0b6e7a'];

/** A small drawing of the routes: good enough to see who goes where, and nothing to download. */
function Sketch({ state, plan }: { state: State; plan: TourPlan }) {
  const { t } = useT();
  const places = [...state.points, ...state.shelters];
  const all = [...places, ...plan.tours.map((x) => x.start)];
  const [w, h, pad] = [640, 340, 46];
  const lats = all.map((p) => p.lat), lngs = all.map((p) => p.lng);
  const [s, n, west, east] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const xy = (p: { lat: number; lng: number }, dx = 0) =>
    [pad + ((p.lng - west) / (east - west || 1)) * (w - 2 * pad) + dx, h - pad - ((p.lat - s) / (n - s || 1)) * (h - 2 * pad) + dx].map(Math.round);
  return (
    <svg className="tour-map" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={t('Sketch of tonight’s routes. The same routes are listed below as text.')}>
      {plan.tours.map((x, i) => x.stops.length > 0 && (
        <polyline key={x.volunteerId} fill="none" stroke={COLOURS[i % COLOURS.length]} strokeWidth={3.5} strokeLinejoin="round" strokeDasharray={i % 2 ? '9 5' : undefined}
          points={[x.start, ...x.stops].map((p) => xy(p, (i - 1.5) * 3).join()).join(' ')} />
      ))}
      {plan.tours.map((x, i) => {
        const [cx, cy] = xy(x.start, (i - 1.5) * 3);
        return x.stops.length > 0 && <circle key={x.volunteerId} cx={cx} cy={cy} r={6} fill="#fff" stroke={COLOURS[i % COLOURS.length]} strokeWidth={3} />;
      })}
      {places.map((p) => {
        const [cx, cy] = xy(p);
        const shelter = state.shelters.some((y) => y.id === p.id);
        const left = cx > w * 0.6;
        // A place with a neighbour just below writes its name above itself.
        const above = places.some((q) => q !== p && Math.abs(xy(q)[1] - cy) < 18 && xy(q)[1] >= cy && Math.abs(xy(q)[0] - cx) < 180);
        return (
          <g key={p.id}>
            {shelter ? <path d={`M${cx - 9} ${cy + 8}V${cy - 3}L${cx} ${cy - 11}L${cx + 9} ${cy - 3}V${cy + 8}z`} fill="#0f1a33" /> : <rect x={cx - 8} y={cy - 8} width={16} height={16} rx={3} fill="#b5430f" />}
            <text x={cx + (left ? -14 : 14)} y={cy + (above ? -12 : shelter ? 4 : 20)} textAnchor={left ? 'end' : 'start'} className="tour-label">{p.name}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function RoutesView({ state }: { state: State }) {
  const { t } = useT();
  const { data, error } = useLoad(() => platformCall<TourPlan>('POST', '/tours', {}), [state.updatedAt]);
  const busy = data?.tours.filter((x) => x.stops.length) ?? [];
  return (
    <div className="platform">
      <PageHead label="Routes" title="Tonight’s routes">{t('One trip with several stops instead of many short ones. Each route fits what the vehicle can carry, when the volunteer is free and when each place is open.')}</PageHead>
      <Problem error={error} />
      {data && (
        <>
          <div className="grid3 stats">
            <div className="card stat"><b>{data.km} km</b><span className="muted small">{t('in total, starting at {time}', { time: data.startsAt })}</span></div>
            <div className="card stat"><b>{data.separateKm} km</b><span className="muted small">{t('if every bundle were its own trip')}</span></div>
            <div className="card stat"><b>{data.unserved.length}</b><span className="muted small">{t('bundles that don’t fit tonight')}</span></div>
          </div>
          {busy.length > 0 && <section className="card snowy"><Sketch state={state} plan={data} /></section>}
          {busy.length === 0 && <div className="card">{t('Nothing left to deliver.')}</div>}
          <div className="grid2">
            {busy.map((x) => (
              <section key={x.volunteerId} className="card">
                <h2><i className="tour-key" style={{ background: COLOURS[data.tours.indexOf(x) % COLOURS.length] }} />{x.name}</h2>
                <p className="muted small"><TourLine tour={x} /> · {t('free {from} to {to}', x.shift as unknown as Record<string, string>)}</p>
                <TourStops tour={x} state={state} />
              </section>
            ))}
          </div>
          {data.unserved.length > 0 && (
            <div className="alert">{t('Not on a route: {ids}. Ask for another driver, or a longer shift.', { ids: data.unserved.map((x) => x.bundleId).join(', ') })}</div>
          )}
          <p className="muted tiny">{data.source === 'amazon-location' ? t('Driving times: Amazon Location Service route matrix.') : t('Driving times are straight-line estimates at 25 km/h. On AWS they come from Amazon Location’s route matrix.')}</p>
        </>
      )}
      <HowItWorks>
        <ul>
          <li>{t('This is a vehicle routing problem: pick up before you deliver, never over capacity, always inside opening hours and shifts.')}</li>
          <li>{t('Routes never change which shelter gets a bundle. A volunteer who takes a route still claims each bundle, so nobody can double-book one.')}</li>
          <li>{t('The route matrix is kept for a day, because Amazon Location charges for every pair of places.')}</li>
        </ul>
      </HowItWorks>
    </div>
  );
}
