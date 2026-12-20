import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, MapLayerMouseEvent, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// Bundle MapLibre's worker ourselves; its default URL breaks under Vite's dependency bundling.
import { awsMapsAvailable, LOCATION_KEY, webglSupported, type Basemap } from './mapSupport';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
maplibregl.setWorkerUrl(workerUrl);
import type { RouteInfo, State } from '../../../shared/contract';
import { useT } from '../i18n';
import { legKey } from '../useRoutes';
import { coverageColor, shelterCoverage } from '../format';

/*
 * 3D map (MapLibre GL): a tilted icy basemap on real terrain, with extruded buildings, each shelter drawn as a
 * column whose height is tonight's need and whose filled part is what is covered, collection
 * points as blue blocks sized by what is waiting, and every bundle's route on the ground.
 * If WebGL is missing it reports failure so the caller shows the 2D Leaflet map. If the basemap
 * can't load (no network), the columns and routes still draw on a plain snowy background.
 */


interface Props {
  state: State;
  highlightShelterId?: string | null;
  onSelectShelter?: (id: string) => void;
  routes?: Map<string, RouteInfo>;
  onFail?: () => void;
  /** 'map': OpenFreeMap vector tiles; 'satellite': Sentinel-2 imagery; 'aws': Amazon Location Service (needs a key). */
  basemap?: Basemap;
  /** Real elevation (AWS Terrain Tiles) with hillshading. */
  terrain?: boolean;
}

const OPENFREEMAP = 'https://tiles.openfreemap.org/styles/positron';

/** Amazon Location Service (Maps API v2): set VITE_LOCATION_API_KEY and VITE_AWS_REGION to enable. */
const LOCATION_REGION = (import.meta.env.VITE_AWS_REGION as string | undefined) ?? 'ap-south-1';
const awsStyle = () =>
  `https://maps.geo.${LOCATION_REGION}.amazonaws.com/v2/styles/Standard/descriptor?` +
  new URLSearchParams({ key: LOCATION_KEY, 'color-scheme': 'Light', buildings: 'Buildings3D', terrain: 'Terrain3D', 'political-view': 'IND' });

/*
 * Free, keyless sources (both send CORS headers):
 * - Elevation: AWS Terrain Tiles on the Registry of Open Data (Terrarium PNG, zoom 0 to 15).
 * - Imagery: Sentinel-2 cloudless by EOX, free for non-commercial use with attribution (10 m pixels,
 *   so it softens when zoomed in close).
 */
const DEM = {
  type: 'raster-dem' as const,
  tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
  encoding: 'terrarium' as const,
  tileSize: 256,
  maxzoom: 14,
  attribution: 'Terrain: <a href="https://registry.opendata.aws/terrain-tiles/">AWS Terrain Tiles</a> (Mapzen; SRTM, GMTED, ETOPO1)',
};
const SATELLITE: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    eox: {
      type: 'raster',
      tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg'],
      tileSize: 256,
      maxzoom: 14,
      attribution: '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024)',
    },
    openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#dfe9f3' } },
    // A cool, slightly washed tint keeps the data readable on top of the imagery.
    { id: 'imagery', type: 'raster', source: 'eox', paint: { 'raster-saturation': -0.35, 'raster-brightness-max': 0.92, 'raster-contrast': 0.05, 'raster-hue-rotate': 8 } },
    { id: 'roads', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]],
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.55, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 15, 2.5] } },
    { id: 'place-labels', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'suburb', 'neighbourhood', 'village']]],
      layout: { 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']], 'text-font': ['Noto Sans Regular'], 'text-size': ['match', ['get', 'class'], 'city', 15, 'town', 13, 11] },
      paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(15,26,51,0.75)', 'text-halo-width': 1.4 } },
  ],
};
const PLAIN: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e3eef9' } }],
};
const STATUS_COLOR: Record<string, string> = { available: '#3d6fd6', claimed: '#f08c2e', in_transit: '#e2622b', delivered: '#1d8f5a' };


/** A circle (or square, with n = 4) around a point, in degrees, for extrusions. */
function ring(lat: number, lng: number, metres: number, n = 20, rot = 0): [number, number][] {
  const dLat = metres / 111_320;
  const dLng = metres / (111_320 * Math.cos((lat * Math.PI) / 180));
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    pts.push([lng + Math.cos(a) * dLng, lat + Math.sin(a) * dLat]);
  }
  return pts;
}

function geo(state: State, routes?: Map<string, RouteInfo>) {
  const points = new Map(state.points.map((p) => [p.id, p]));
  const shelters = new Map(state.shelters.map((s) => [s.id, s]));
  const lines = new Map<string, GeoJSON.Feature>();
  for (const b of state.bundles) {
    if (!b.shelterId) continue;
    const p = points.get(b.pointId);
    const s = shelters.get(b.shelterId);
    if (!p || !s) continue;
    const key = `${p.id}-${s.id}-${b.status}`;
    const road = routes?.get(legKey(p.id, s.id));
    const coords = road?.source === 'amazon-location' ? road.path.map(([la, ln]) => [ln, la]) : [[p.lng, p.lat], [s.lng, s.lat]];
    const prev = lines.get(key);
    const qty = ((prev?.properties?.qty as number) ?? 0) + b.quantity;
    lines.set(key, {
      type: 'Feature',
      properties: { status: b.status, color: STATUS_COLOR[b.status], qty, label: `${qty} items · ${b.status.replace('_', ' ')}` },
      geometry: { type: 'LineString', coordinates: coords },
    });
  }
  const columns: GeoJSON.Feature[] = [];
  // Size columns to the city's spread, so a compact city (Dhanbad) is not covered by its own columns.
  const all = [...state.shelters, ...state.points];
  const spanKm = Math.hypot(
    (Math.max(...all.map((x) => x.lat)) - Math.min(...all.map((x) => x.lat))) * 111,
    (Math.max(...all.map((x) => x.lng)) - Math.min(...all.map((x) => x.lng))) * 102,
  );
  const k = Math.max(0.3, Math.min(1, spanKm / 13));
  for (const s of state.shelters) {
    const cov = shelterCoverage(state, s.id, 'blanket');
    const height = (600 + cov.need * 70) * k;
    // The whole column is tonight's need: solid colour up to what is covered, frosted glass above it.
    const covered = Math.max(20, height * cov.ratio);
    const shape = { type: 'Polygon' as const, coordinates: [ring(s.lat, s.lng, 480 * k)] };
    columns.push({ type: 'Feature', properties: { id: s.id, kind: 'covered', h: covered, base: 0, color: coverageColor(cov.ratio) }, geometry: shape });
    if (cov.ratio < 0.999) columns.push({ type: 'Feature', properties: { id: s.id, kind: 'need', h: height, base: covered, color: '#ffffff' }, geometry: shape });
  }
  for (const p of state.points) {
    const qty = state.bundles.filter((b) => b.pointId === p.id && (b.status === 'available' || b.status === 'claimed')).reduce((n, b) => n + b.quantity, 0);
    columns.push({ type: 'Feature', properties: { id: p.id, kind: 'point', h: (200 + qty * 45) * k, base: 0, color: '#2457c5' }, geometry: { type: 'Polygon', coordinates: [ring(p.lat, p.lng, 330 * k, 4, Math.PI / 4)] } });
  }
  const vols: GeoJSON.Feature[] = state.volunteers.map((v) => ({
    type: 'Feature',
    properties: { busy: state.bundles.some((b) => b.volunteerId === v.id && (b.status === 'claimed' || b.status === 'in_transit')) ? 1 : 0, name: v.name },
    geometry: { type: 'Point', coordinates: [v.lng, v.lat] },
  }));
  return {
    lines: { type: 'FeatureCollection', features: [...lines.values()] } as GeoJSON.FeatureCollection,
    columns: { type: 'FeatureCollection', features: columns } as GeoJSON.FeatureCollection,
    vols: { type: 'FeatureCollection', features: vols } as GeoJSON.FeatureCollection,
  };
}

export function ReliefMap3D({ state, highlightShelterId, onSelectShelter, routes, onFail, basemap = 'map', terrain = true }: Props) {
  const { t } = useT();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState(false);
  const [flying, setFlying] = useState(false);
  const fly = useRef<number | null>(null);

  /** A slow orbit over the city at a low angle: shows the terrain, the haze and the columns. */
  const stopFly = () => {
    if (fly.current) cancelAnimationFrame(fly.current);
    fly.current = null;
    setFlying(false);
  };
  const startFly = () => {
    const m = map.current;
    if (!m) return;
    const s0 = latest.current.state;
    const all = [...s0.shelters, ...s0.points];
    const center: [number, number] = [all.reduce((a, x) => a + x.lng, 0) / all.length, all.reduce((a, x) => a + x.lat, 0) / all.length];
    setFlying(true);
    m.easeTo({ center, zoom: Math.max(m.getZoom(), 11.8), pitch: 74, duration: 1800 });
    let last = performance.now() + 1800;
    const step = (now: number) => {
      if (now > last) m.setBearing(m.getBearing() + (now - last) * 0.006);
      last = Math.max(last, now);
      fly.current = requestAnimationFrame(step);
    };
    fly.current = requestAnimationFrame(step);
    // Any touch, drag or wheel hands the camera back.
    const stop = () => stopFly();
    m.once('mousedown', stop);
    m.once('touchstart', stop);
    m.once('wheel', stop);
  };
  useEffect(() => () => {
    if (fly.current) cancelAnimationFrame(fly.current);
  }, []);
  const latest = useRef({ state, routes, onSelectShelter });
  latest.current = { state, routes, onSelectShelter };

  useEffect(() => {
    if (!el.current || map.current) return;
    if (!webglSupported()) {
      onFail?.();
      return;
    }
    const s0 = latest.current.state;
    const bounds = new maplibregl.LngLatBounds();
    for (const x of [...s0.shelters, ...s0.points]) bounds.extend([x.lng, x.lat]);
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container: el.current,
        style: basemap === 'satellite' ? SATELLITE : basemap === 'aws' && awsMapsAvailable ? awsStyle() : OPENFREEMAP,
        bounds,
        fitBoundsOptions: { padding: 60 },
        maxPitch: 78,
        // Keep the GPU load reasonable on phones: no antialiasing, a capped pixel ratio.
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        attributionControl: { compact: true },
      });
    } catch {
      onFail?.();
      return;
    }
    map.current = m;
    if (import.meta.env.DEV) (window as unknown as { __wrMap?: maplibregl.Map }).__wrMap = m;
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');

    const ro = new ResizeObserver(() => m.resize());
    ro.observe(el.current);
    const frame = () => {
      m.resize();
      // Frame the data flat first, then tilt around its centre (fitBounds with pitch frames badly).
      const cam = m.cameraForBounds(bounds, { padding: 60, bearing: 0 });
      // Tilting pushes the near edge out of a narrow map, so zoom out a little there.
      const narrow = m.getContainer().clientWidth < 640;
      if (cam) m.jumpTo({ center: cam.center, zoom: (cam.zoom ?? 12) + (narrow ? -0.35 : 0.3), pitch: narrow ? 52 : 62, bearing: -18 });
      // Tilt and turn move things on screen, so step back until every place is inside the map.
      const { clientWidth: w, clientHeight: h } = m.getContainer();
      const side = narrow ? 24 : 70;
      const inside = () => [...s0.shelters, ...s0.points].every((x) => {
        const p = m.project([x.lng, x.lat]);
        return p.x > side && p.x < w - side && p.y > 90 && p.y < h - 90;
      });
      for (let i = 0; i < 10 && !inside(); i++) m.jumpTo({ zoom: m.getZoom() - 0.12 });
    };
    const addOverlays = () => {
      if (m.getSource('wr-lines')) return;
      frame();
      const d = geo(latest.current.state, latest.current.routes);
      // Winter light: a pale sky, icy haze towards the horizon, and a low sun from the south-west.
      m.setSky({
        'sky-color': '#9cc3ea', 'horizon-color': '#e9f2fb', 'fog-color': '#edf4fb',
        'sky-horizon-blend': 0.55, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.35, 'atmosphere-blend': 0.6,
      });
      m.setLight({ anchor: 'map', position: [1.3, 215, 35], color: '#fff8ee', intensity: 0.42 });
      const firstSymbol = m.getStyle().layers?.find((l) => l.type === 'symbol')?.id;
      // Real elevation from AWS Terrain Tiles, slightly exaggerated (Ranchi is a plateau with low hills),
      // plus hillshading so slopes read even when the map is flat. Amazon Location brings its own.
      if (terrain && basemap !== 'aws') {
        // Elevation for the mesh is fine at zoom 12 (about 38 m); hillshading uses sharper tiles.
        m.addSource('wr-dem', { ...DEM, maxzoom: 12 });
        m.addSource('wr-hillshade', DEM);
        m.addLayer({
          id: 'wr-hillshade', type: 'hillshade', source: 'wr-hillshade',
          paint: {
            'hillshade-method': 'igor',
            'hillshade-exaggeration': basemap === 'satellite' ? 0.25 : 0.55,
            'hillshade-shadow-color': '#5d7aa3', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#8aa6c9',
          },
        }, basemap === 'satellite' ? 'roads' : firstSymbol);
        m.setTerrain({ source: 'wr-dem', exaggeration: 1.8 });
      }
      // Basemap tweaks (OpenFreeMap): icy water and land, and buildings at their OpenStreetMap heights.
      const vector = basemap === 'aws' ? undefined : Object.entries(m.getStyle().sources ?? {}).find(([, src]) => (src as { type: string }).type === 'vector')?.[0];
      if (vector) {
        for (const l of m.getStyle().layers ?? []) {
          if (l.type === 'background') m.setPaintProperty(l.id, 'background-color', '#eef5fc');
          if (l.type === 'fill' && /water/.test(l.id)) m.setPaintProperty(l.id, 'fill-color', '#b9d5f0');
          if (l.type === 'fill' && /park|wood|grass|landcover/.test(l.id)) m.setPaintProperty(l.id, 'fill-opacity', 0.55);
          if (l.id === 'building') m.setLayoutProperty(l.id, 'visibility', 'none');
        }
        const sat = basemap === 'satellite';
        m.addLayer({
          id: 'wr-buildings', type: 'fill-extrusion', source: vector, 'source-layer': 'building', minzoom: 12.5,
          paint: {
            // Taller buildings get a deeper blue, so the city's centre stands out.
            'fill-extrusion-color': sat ? '#f5f8fc'
              : ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 6], 0, '#e7eef7', 15, '#d3e0f0', 40, '#b6c8e3', 90, '#93abd3'],
            'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 13.5, ['coalesce', ['get', 'render_height'], 6]],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
            'fill-extrusion-opacity': sat ? 0.7 : 0.85,
            'fill-extrusion-vertical-gradient': true,
          },
        }, firstSymbol);
      }
      m.addSource('wr-lines', { type: 'geojson', data: d.lines });
      m.addSource('wr-columns', { type: 'geojson', data: d.columns });
      m.addSource('wr-vols', { type: 'geojson', data: d.vols });
      m.addLayer({ id: 'wr-lines-casing', type: 'line', source: 'wr-lines', paint: { 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.8 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
      m.addLayer({
        id: 'wr-lines', type: 'line', source: 'wr-lines',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['match', ['get', 'status'], 'in_transit', 5, 'claimed', 4, 3.5],
          'line-opacity': ['match', ['get', 'status'], 'delivered', 0.55, 0.95],
          'line-dasharray': [2, 1.5],
        },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      });
      m.addLayer({
        id: 'wr-need', type: 'fill-extrusion', source: 'wr-columns', filter: ['==', ['get', 'kind'], 'need'],
        paint: { 'fill-extrusion-color': '#c9dcf3', 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-opacity': 0.55, 'fill-extrusion-vertical-gradient': true },
      });
      m.addLayer({
        id: 'wr-covered', type: 'fill-extrusion', source: 'wr-columns', filter: ['!=', ['get', 'kind'], 'need'],
        paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-opacity': 0.92, 'fill-extrusion-vertical-gradient': true },
      });
      m.addLayer({
        id: 'wr-vols', type: 'circle', source: 'wr-vols',
        paint: {
          'circle-radius': 7, 'circle-color': ['case', ['==', ['get', 'busy'], 1], '#e2622b', '#ffffff'],
          'circle-stroke-color': '#0f1a33', 'circle-stroke-width': 2, 'circle-pitch-alignment': 'map',
        },
      });
      const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10 });
      m.on('mousemove', 'wr-lines', (e: MapLayerMouseEvent) => {
        const f = e.features?.[0];
        if (f) popup.setLngLat(e.lngLat).setText(String(f.properties?.label)).addTo(m);
      });
      m.on('mouseleave', 'wr-lines', () => popup.remove());
      m.on('click', 'wr-covered', (e: MapLayerMouseEvent) => {
        const id = e.features?.[0]?.properties?.id as string | undefined;
        if (id?.startsWith('sh')) latest.current.onSelectShelter?.(id);
      });
      setReady(true);
    };

    let loaded = false;
    const fallbackToPlain = () => {
      if (loaded) return;
      loaded = true;
      setOffline(true);
      m.setStyle(PLAIN);
      m.once('styledata', addOverlays);
    };
    // No network for the basemap: draw on a plain snowy background instead.
    const timer = window.setTimeout(fallbackToPlain, 10000);
    m.on('error', (e: maplibregl.ErrorEvent) => {
      if (!loaded && /style|Failed to fetch|NetworkError/i.test(String(e.error?.message ?? ''))) fallbackToPlain();
    });
    // The style is enough to draw on; basemap tiles keep streaming in after.
    m.once('style.load', () => {
      if (loaded) return;
      loaded = true;
      window.clearTimeout(timer);
      addOverlays();
    });
    return () => {
      ro.disconnect();
      window.clearTimeout(timer);
      markers.current.forEach((x) => x.remove());
      m.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Data updates: refresh the sources and the shelter labels.
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const d = geo(state, routes);
    (m.getSource('wr-lines') as GeoJSONSource | undefined)?.setData(d.lines);
    (m.getSource('wr-columns') as GeoJSONSource | undefined)?.setData(d.columns);
    (m.getSource('wr-vols') as GeoJSONSource | undefined)?.setData(d.vols);
    markers.current.forEach((x) => x.remove());
    markers.current = state.shelters.map((s) => {
      const cov = shelterCoverage(state, s.id, 'blanket');
      const div = document.createElement('div');
      div.className = 'mlpin';
      div.title = `${s.name}: ${cov.covered} of ${cov.need} blankets covered`;
      div.innerHTML = `<div class="pin pin-shelter ${s.id === highlightShelterId ? 'hl' : ''}" style="--c:${coverageColor(cov.ratio)}"><span>${Math.round(cov.ratio * 100)}%</span></div>`;
      div.addEventListener('click', () => onSelectShelter?.(s.id));
      return new maplibregl.Marker({ element: div, anchor: 'left', offset: [22, 0] }).setLngLat([s.lng, s.lat]).addTo(m);
    });
  }, [state, routes, ready, highlightShelterId, onSelectShelter]);

  return (
    <>
      <div ref={el} className="map" />
      {ready && offline && <span className="chip map-badge">No basemap offline · data still live</span>}
      {ready && (
        <button className={`map-chip map-fly ${flying ? 'on' : ''}`} onClick={flying ? stopFly : startFly} aria-pressed={flying}>
          {flying ? `■ ${t('Stop')}` : `✈ ${t('Fly over')}`}
        </button>
      )}
    </>
  );
}
