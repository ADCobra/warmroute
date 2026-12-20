import type { Forecast } from '../contract';

/** Tonight's minimum at one place (Ranchi unless told otherwise), from Open-Meteo. */
export async function weather(now: string, get = fetch, near = { lat: 23.3441, lng: 85.3096 }): Promise<Forecast> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${near.lat}&longitude=${near.lng}` +
    '&daily=temperature_2m_min&timezone=Asia%2FKolkata&forecast_days=1';
  try {
    const res = await get(url, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) throw new Error('Forecast unavailable');
    const data = await res.json() as { daily?: { temperature_2m_min?: number[] } };
    const min = data.daily?.temperature_2m_min?.[0];
    if (typeof min === 'number' && Number.isFinite(min)) {
      return { minTempC: min, source: 'open-meteo', fetchedAt: now };
    }
  } catch {
    console.warn('Forecast unavailable, using fallback');
  }
  return { minTempC: 8, source: 'fallback', fetchedAt: now };
}
