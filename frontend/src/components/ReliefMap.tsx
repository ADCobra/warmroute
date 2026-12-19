import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { State } from '../../../shared/contract';
import { coverageColor, shelterCoverage } from '../format';

interface Props {
  state: State;
  highlightShelterId?: string | null;
  onSelectShelter?: (id: string) => void;
}

const STATUS_STYLE: Record<string, L.PolylineOptions> = {
  available: { color: '#7aa2d6', weight: 2, dashArray: '4 6', opacity: 0.8 },
  claimed: { color: '#ffb454', weight: 3, dashArray: '8 6', opacity: 0.95 },
  in_transit: { color: '#ff8a3d', weight: 4, opacity: 1 },
  delivered: { color: '#4cc38a', weight: 2, opacity: 0.45 },
};

/** Leaflet map of shelters, collection points, volunteers and every bundle's route. */
export function ReliefMap({ state, highlightShelterId, onSelectShelter }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const fitted = useRef(false);

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([23.37, 85.36], 12);
    // OpenStreetMap tiles, darkened with CSS (.leaflet-tile-pane). Swap for Amazon Location Service later.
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
    const routes = new Map<string, { from: L.LatLngExpression; to: L.LatLngExpression; status: string; qty: number; ids: string[] }>();
    for (const b of state.bundles) {
      if (!b.shelterId) continue;
      const p = points.get(b.pointId);
      const s = shelters.get(b.shelterId);
      if (!p || !s) continue;
      const key = `${p.id}-${s.id}-${b.status}`;
      const r = routes.get(key) ?? { from: [p.lat, p.lng], to: [s.lat, s.lng], status: b.status, qty: 0, ids: [] };
      r.qty += b.quantity;
      r.ids.push(b.id);
      routes.set(key, r);
    }
    for (const r of routes.values()) {
      L.polyline([r.from, r.to], STATUS_STYLE[r.status])
        .bindTooltip(`${r.ids.join(', ')} · ${r.qty} items · ${r.status.replace('_', ' ')}`, { sticky: true })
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
      m.fitBounds(L.latLngBounds(all), { padding: [40, 40] });
      fitted.current = true;
    }
  }, [state, highlightShelterId, onSelectShelter]);

  return <div ref={el} className="map" />;
}
