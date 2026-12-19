import type { State, Forecast, Bundle } from '../contract';
import { allocate } from './allocate';

// Fictional records. Keep IDs aligned with the frontend demo.
export function seed(forecast: Forecast, at: string): State {
  const bundles: Bundle[] = [];
  for (const [item, pointId, count] of [
    ['blanket', 'pt-1', 4], ['blanket', 'pt-2', 3], ['blanket', 'pt-3', 2],
    ['jacket', 'pt-1', 2], ['jacket', 'pt-3', 2]
  ] as const) {
    for (let i = 0; i < count; i++) {
      const id = (item === 'blanket' ? 'B' : 'J') + (bundles.length + 1);
      bundles.push({ id, pointId, item, quantity: 5, status: 'available', version: 1 });
    }
  }

  const state: State = {
    forecast, updatedAt: at, bundles, statuses: [], allocations: [],
    events: [{ at, kind: 'info', text: 'Ranchi demo started with 45 blankets and 20 jackets.' }],
    shelters: [
      { id: 'sh-a', name: 'Station Road Night Shelter', lat: 23.3478, lng: 85.3352, kind: 'indoor',
        people: { adults: 30, children: 6, elderly: 4 }, receivedExternal: { blanket: 0, jacket: 0 } },
      { id: 'sh-b', name: 'Kokar Community Hall', lat: 23.3772, lng: 85.3528, kind: 'indoor',
        people: { adults: 9, children: 12, elderly: 4 }, receivedExternal: { blanket: 0, jacket: 0 } },
      { id: 'sh-c', name: 'Lalpur Footpath Camp', lat: 23.3792, lng: 85.3321, kind: 'outdoor',
        people: { adults: 7, children: 2, elderly: 3 }, receivedExternal: { blanket: 0, jacket: 0 } }
    ],
    points: [
      { id: 'pt-1', name: 'BIT Mesra NSS desk', lat: 23.4123, lng: 85.4399 },
      { id: 'pt-2', name: 'Firayalal Chowk drop box', lat: 23.3699, lng: 85.3249 },
      { id: 'pt-3', name: 'Doranda collection point', lat: 23.3436, lng: 85.3197 }
    ],
    volunteers: [
      { id: 'vol-riya', name: 'Riya', lat: 23.4101, lng: 85.4352 },
      { id: 'vol-aman', name: 'Aman', lat: 23.4089, lng: 85.4410 },
      { id: 'vol-sana', name: 'Sana', lat: 23.3655, lng: 85.3236 },
      { id: 'vol-kabir', name: 'Kabir', lat: 23.3452, lng: 85.3141 }
    ]
  };
  const planned = { ...state, ...allocate(state) };
  for (const b of planned.bundles) b.history = [{ at, status: 'available', shelterId: b.shelterId }];
  return planned;
}
