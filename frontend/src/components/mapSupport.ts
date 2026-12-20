/* What the map toggle needs to know without loading the map library itself (over 1 MB). */

export type Basemap = 'map' | 'satellite' | 'aws';
export const LOCATION_KEY = (import.meta.env.VITE_LOCATION_API_KEY as string | undefined) ?? '';
export const awsMapsAvailable = LOCATION_KEY !== '';

let webgl: boolean | undefined;
/** Checked once: every test canvas holds a graphics context, and the browser drops the live map after about 16 of them. */
export function webglSupported() {
  if (webgl !== undefined) return webgl;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    webgl = !!gl;
  } catch {
    webgl = false;
  }
  return webgl;
}
