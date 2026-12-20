import { lazy, Suspense, useState } from 'react';
import type { RouteInfo, State } from '../../../shared/contract';
import { awsMapsAvailable, webglSupported, type Basemap } from './mapSupport';
import { useT } from '../i18n';
import { useLowData } from '../lowData';
import { MapText } from './MapText';
import { Safe } from './Safe';

const ReliefMap = lazy(() => import('./ReliefMap').then((m) => ({ default: m.ReliefMap })));
// Downloaded only when a 3D map is on screen; phones showing the volunteer view never fetch it.
const ReliefMap3D = lazy(() => import('./ReliefMap3D').then((m) => ({ default: m.ReliefMap3D })));

interface Props {
  state: State;
  highlightShelterId?: string | null;
  onSelectShelter?: (id: string) => void;
  routes?: Map<string, RouteInfo>;
}

const KEY = 'warmroute.map';
const BASE_KEY = 'warmroute.basemap';
const TERRAIN_KEY = 'warmroute.terrain';

/** 3D map by default, with a one-click 2D fallback (also used automatically without WebGL). */
export function MapView(props: Props) {
  return useLowData() ? <MapText state={props.state} /> : <Safe fallback={<MapText state={props.state} />}><Maps {...props} /></Safe>;
}

function Maps(props: Props) {
  const { t } = useT();
  const [mode, setMode] = useState<'3d' | '2d'>(() =>
    localStorage.getItem(KEY) === '2d' || !webglSupported() ? '2d' : '3d',
  );
  const [basemap, setBasemap] = useState<Basemap>(() => {
    const b = localStorage.getItem(BASE_KEY);
    return b === 'satellite' || (b === 'aws' && awsMapsAvailable) ? b : 'map';
  });
  // Terrain is on by default, except on small, low-power devices.
  const [terrain, setTerrain] = useState(() => {
    const v = localStorage.getItem(TERRAIN_KEY);
    return v ? v === '1' : (navigator.hardwareConcurrency ?? 8) > 4;
  });
  const choose = (m: '3d' | '2d') => {
    localStorage.setItem(KEY, m);
    setMode(m);
  };
  const pickBase = (b: Basemap) => {
    localStorage.setItem(BASE_KEY, b);
    setBasemap(b);
  };
  const toggleTerrain = () => {
    localStorage.setItem(TERRAIN_KEY, terrain ? '0' : '1');
    setTerrain(!terrain);
  };
  return (
    <>
      {mode === '3d' ? (
        // Remount on a basemap or terrain change: a fresh style is simpler and faster than patching one.
        <Suspense fallback={<div className="map" />}>
          <ReliefMap3D key={`${basemap}-${terrain}`} {...props} basemap={basemap} terrain={terrain} onFail={() => setMode('2d')} />
        </Suspense>
      ) : (
        <Suspense fallback={<div className="map" />}><ReliefMap {...props} /></Suspense>
      )}
      <div className="map-toggle">
        <div className="mode-switch" role="group" aria-label={t('Map view')}>
          <button aria-pressed={mode === '3d'} className={mode === '3d' ? 'on' : ''} onClick={() => choose('3d')} disabled={!webglSupported()}>3D</button>
          <button aria-pressed={mode === '2d'} className={mode === '2d' ? 'on' : ''} onClick={() => choose('2d')}>2D</button>
        </div>
        {mode === '3d' && (
          <>
            <div className="mode-switch" role="group" aria-label={t('Basemap')}>
              <button aria-pressed={basemap === 'map'} className={basemap === 'map' ? 'on' : ''} onClick={() => pickBase('map')} title={t('Street map (OpenStreetMap)')}>{t('Map')}</button>
              <button aria-pressed={basemap === 'satellite'} className={basemap === 'satellite' ? 'on' : ''} onClick={() => pickBase('satellite')} title={t('Sentinel-2 satellite imagery')}>{t('Satellite')}</button>
              {awsMapsAvailable && (
                <button className={basemap === 'aws' ? 'on' : ''} onClick={() => pickBase('aws')} title={t('Amazon Location Service, with 3D buildings and terrain')}>AWS</button>
              )}
            </div>
            {basemap !== 'aws' && (
              <button className={`map-chip ${terrain ? 'on' : ''}`} onClick={toggleTerrain} aria-pressed={terrain} title={t('Real hills and valleys, from elevation data')}>
                ⛰ {t('Terrain')}
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}
