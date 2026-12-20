import type { State, Forecast, Bundle, TenantInfo } from '../contract';
import { allocate } from './allocate';

/*
 * Fictional records for each tenant (an NGO network in one city). Keep the Ranchi IDs aligned with
 * the frontend demo. Every tenant's data lives under its own partition key (see service.ts).
 */

export const DEFAULT_TENANT = 'ranchi';

type City = Pick<State, 'shelters' | 'points' | 'volunteers'> & { tenant: TenantInfo; centre: { lat: number; lng: number }; stock: [Bundle['item'], string, number][] };

const CITIES: Record<string, City> = {
  ranchi: {
    tenant: { id: 'ranchi', name: 'Ranchi Winter Relief Network', city: 'Ranchi' },
    centre: { lat: 23.3441, lng: 85.3096 },
    stock: [['blanket', 'pt-1', 4], ['blanket', 'pt-2', 3], ['blanket', 'pt-3', 2], ['jacket', 'pt-1', 2], ['jacket', 'pt-3', 2]],
    shelters: [
      { id: 'sh-a', name: 'Station Road Night Shelter', lat: 23.3478, lng: 85.3352, kind: 'indoor', code: '11', open: { from: '18:00', to: '23:30' },
        people: { adults: 30, children: 6, elderly: 4 }, receivedExternal: { blanket: 0, jacket: 0 } },
      { id: 'sh-b', name: 'Kokar Community Hall', lat: 23.3772, lng: 85.3528, kind: 'indoor', code: '12', open: { from: '18:00', to: '22:30' },
        people: { adults: 9, children: 12, elderly: 4 }, receivedExternal: { blanket: 0, jacket: 0 } },
      { id: 'sh-c', name: 'Lalpur Footpath Camp', lat: 23.3792, lng: 85.3321, kind: 'outdoor', code: '13', open: { from: '18:30', to: '23:59' },
        people: { adults: 7, children: 2, elderly: 3 }, receivedExternal: { blanket: 0, jacket: 0 } },
    ],
    points: [
      { id: 'pt-1', name: 'BIT Mesra NSS desk', lat: 23.4123, lng: 85.4399, open: { from: '17:00', to: '21:30' } },
      { id: 'pt-2', name: 'Firayalal Chowk drop box', lat: 23.3699, lng: 85.3249, open: { from: '17:00', to: '22:00' } },
      { id: 'pt-3', name: 'Doranda collection point', lat: 23.3436, lng: 85.3197, open: { from: '17:00', to: '21:00' } },
    ],
    volunteers: [
      { id: 'vol-riya', name: 'Riya', lat: 23.4101, lng: 85.4352, vehicle: 'scooter', capacity: 15, shift: { from: '18:00', to: '22:00' } },
      { id: 'vol-aman', name: 'Aman', lat: 23.4089, lng: 85.4410, vehicle: 'car', capacity: 25, shift: { from: '18:30', to: '23:00' } },
      { id: 'vol-sana', name: 'Sana', lat: 23.3655, lng: 85.3236, vehicle: 'bicycle', capacity: 10, shift: { from: '18:00', to: '21:30' } },
      { id: 'vol-kabir', name: 'Kabir', lat: 23.3452, lng: 85.3141, vehicle: 'scooter', capacity: 15, shift: { from: '19:00', to: '23:00' } },
    ],
  },
  dhanbad: {
    tenant: { id: 'dhanbad', name: 'Dhanbad Sewa Samiti', city: 'Dhanbad' },
    centre: { lat: 23.7957, lng: 86.4304 },
    stock: [['blanket', 'pt-1', 3], ['blanket', 'pt-2', 3], ['jacket', 'pt-1', 2], ['jacket', 'pt-2', 1]],
    shelters: [
      { id: 'sh-a', name: 'Dhanbad Junction Rain Basera', lat: 23.7915, lng: 86.4283, kind: 'indoor', code: '21', open: { from: '18:00', to: '23:30' },
        people: { adults: 22, children: 5, elderly: 6 }, receivedExternal: { blanket: 0, jacket: 0 } },
      { id: 'sh-b', name: 'Bank More Footpath Camp', lat: 23.7808, lng: 86.4163, kind: 'outdoor', code: '22', open: { from: '18:30', to: '23:59' },
        people: { adults: 10, children: 3, elderly: 2 }, receivedExternal: { blanket: 0, jacket: 0 } },
    ],
    points: [
      { id: 'pt-1', name: 'IIT (ISM) NSS desk', lat: 23.8143, lng: 86.4412, open: { from: '17:00', to: '21:30' } },
      { id: 'pt-2', name: 'Hirapur drop box', lat: 23.7962, lng: 86.4167, open: { from: '17:00', to: '22:00' } },
    ],
    volunteers: [
      { id: 'vol-riya', name: 'Riya', lat: 23.8120, lng: 86.4390, vehicle: 'scooter', capacity: 15, shift: { from: '18:00', to: '22:00' } },
      { id: 'vol-aman', name: 'Aman', lat: 23.7950, lng: 86.4180, vehicle: 'car', capacity: 25, shift: { from: '18:30', to: '23:00' } },
    ],
  },
};

export function tenantInfo(id: string | undefined): TenantInfo | undefined {
  return CITIES[id ?? DEFAULT_TENANT]?.tenant;
}
/** Where to ask for the weather. */
export const cityCentre = (id: string | undefined) => CITIES[id ?? DEFAULT_TENANT]?.centre;
export const TENANT_IDS = Object.keys(CITIES);

export function seed(forecast: Forecast, at: string, tenant = DEFAULT_TENANT): State {
  const city = structuredClone(CITIES[tenant] ?? CITIES[DEFAULT_TENANT]);
  const bundles: Bundle[] = [];
  for (const [item, pointId, count] of city.stock) {
    for (let i = 0; i < count; i++) {
      const id = (item === 'blanket' ? 'B' : 'J') + (bundles.length + 1);
      bundles.push({ id, pointId, item, quantity: 5, status: 'available', version: 1 });
    }
  }
  const count = (item: string) => bundles.filter(b => b.item === item).reduce((n, b) => n + b.quantity, 0);
  const state: State = {
    forecast, updatedAt: at, bundles, statuses: [], allocations: [],
    events: [{ at, kind: 'info', text: `${city.tenant.city} demo started with ${count('blanket')} blankets and ${count('jacket')} jackets.` }],
    shelters: city.shelters,
    points: city.points,
    volunteers: city.volunteers,
    ...(tenant !== DEFAULT_TENANT && { tenant: city.tenant }),
  };
  const planned = { ...state, ...allocate(state) };
  for (const b of planned.bundles) b.history = [{ at, status: 'available', shelterId: b.shelterId }];
  return planned;
}
