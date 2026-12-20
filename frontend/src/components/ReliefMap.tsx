import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { RouteInfo, State } from '../../../shared/contract';
import { legKey } from '../useRoutes';
import { coverageColor, shelterCoverage } from '../format';

interface Props {
  state: State;
  highlightShelterId?: string | null;
  onSelectShelter?: (id: string) => void;
  /** Road routes by leg (Amazon Location Service). Missing legs are drawn as straight lines. */
  routes?: Map<string, RouteInfo>;
}

const STATUS_STYLE: Record<string, L.PolylineOptions> = {
  available: { color: '#3d6fd6', weight: 2.5, dashArray: '4 6', opacity: 0.85 },
  claimed: { color: '#f08c2e', weight: 3, dashArray: '8 6', opacity: 0.95 },
  in_transit: { color: '#e2622b', weight: 4, opacity: 1 },
  delivered: { color: '#1d8f5a', weight: 2.5, opacity: 0.6 },
};

/** Leaflet map of shelters, collection points, volunteers and every bundle's route. */
export function ReliefMap({ state, highlightShelterId, onSelectShelter, routes }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const fitted = useRef(false);

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([23.37, 85.36], 12);
    // OpenStreetMap tiles, tinted icy blue with CSS (.leaflet-tile-pane). Road routes come from Amazon Location Service.
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => {
      map.current?.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g) return;
    g.clearLayers();

    const points = new Map(state.points.map((p) => [p.id, p]));
    const shelters = new Map(state.shelters.map((s) => [s.id, s]));

    // Group bundles by route + status so lines don't stack on top of each other.
    const lines = new Map<string, { path: L.LatLngExpression[]; status: string; qty: number; ids: string[]; road?: RouteInfo }>();
    for (const b of state.bundles) {
      if (!b.shelterId) continue;
      const p = points.get(b.pointId);
      const s = shelters.get(b.shelterId);
      if (!p || !s) continue;
      const key = `${p.id}-${s.id}-${b.status}`;
      const road = routes?.get(legKey(p.id, s.id));
      const path: L.LatLngExpression[] = road?.source === 'amazon-location' ? road.path : [[p.lat, p.lng], [s.lat, s.lng]];
      const r = lines.get(key) ?? { path, status: b.status, qty: 0, ids: [], road };
      r.qty += b.quantity;
      r.ids.push(b.id);
      lines.set(key, r);
    }
    for (const r of lines.values()) {
      const eta = r.road ? ` · ${r.road.distanceKm} km, ~${r.road.durationMin} min${r.road.source === 'amazon-location' ? ' by road' : ''}` : '';
      L.polyline(r.path, STATUS_STYLE[r.status])
        .bindTooltip(`${r.ids.join(', ')} · ${r.qty} items · ${r.status.replace('_', ' ')}${eta}`, { sticky: true })
        .addTo(g);
    }

    for (const p of state.points) {
      const waiting = state.bundles.filter((b) => b.pointId === p.id && (b.status === 'available' || b.status === 'claimed'));
      const qty = waiting.reduce((n, b) => n + b.quantity, 0);
      L.marker([p.lat, p.lng], {
        icon: L.divIcon({
          className: '',
          html: `<div class="pin pin-point"><span>${qty}</span></div>`,
          iconSize: [30, 30],
          iconAnchor: [15, 15],
        }),
      })
        .bindTooltip(`<b>${p.name}</b><br/>${qty} items waiting for pickup`)
        .addTo(g);
    }

    for (const v of state.volunteers) {
      const busy = state.bundles.some((b) => b.volunteerId === v.id && (b.status === 'claimed' || b.status === 'in_transit'));
      L.marker([v.lat, v.lng], {
        icon: L.divIcon({
          className: '',
          html: `<div class="pin pin-vol ${busy ? 'busy' : ''}">${v.name[0]}</div>`,
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        }),
      })
        .bindTooltip(`${v.name}${busy ? ' · on a delivery' : ' · free'}`)
        .addTo(g);
    }

    for (const s of state.shelters) {
      const cov = shelterCoverage(state, s.id, 'blanket');
      const color = coverageColor(cov.ratio);
      const hl = s.id === highlightShelterId;
      L.marker([s.lat, s.lng], {
        icon: L.divIcon({
          className: '',
          html: `<div class="pin pin-shelter ${hl ? 'hl' : ''}" style="--c:${color}"><span>${Math.round(cov.ratio * 100)}%</span></div>`,
          iconSize: [46, 46],
          iconAnchor: [23, 23],
        }),
      })
        .bindTooltip(`<b>${s.name}</b><br/>Blankets: ${cov.covered} of ${cov.need} covered`)
        .on('click', () => onSelectShelter?.(s.id))
        .addTo(g);
    }

    if (!fitted.current) {
      const all: L.LatLngExpression[] = [
        ...state.shelters.map((s) => [s.lat, s.lng] as L.LatLngTuple),
        ...state.points.map((p) => [p.lat, p.lng] as L.LatLngTuple),
      ];
      m.fitBounds(L.latLngBounds(all), { padding: [40, 40], animate: false });
      fitted.current = true;
    }
  }, [state, highlightShelterId, onSelectShelter, routes]);

  return <div ref={el} className="map" />;
}
