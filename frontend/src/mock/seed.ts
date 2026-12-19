import type { Bundle, CollectionPoint, Shelter, Volunteer } from '../../../shared/contract';

/**
 * Sample Ranchi data for the demo. Locations are real neighbourhoods;
 * the shelters, counts and people are sample data, not real records.
 */

export const SEED_SHELTERS: Shelter[] = [
  {
    id: 'sh-a',
    name: 'Station Road Night Shelter',
    lat: 23.3478,
    lng: 85.3352,
    kind: 'indoor',
    people: { adults: 30, children: 6, elderly: 4 },
    receivedExternal: { blanket: 0, jacket: 0 },
  },
  {
    id: 'sh-b',
    name: 'Kokar Community Hall',
    lat: 23.3772,
    lng: 85.3528,
    kind: 'indoor',
    people: { adults: 9, children: 12, elderly: 4 },
    receivedExternal: { blanket: 0, jacket: 0 },
  },
  {
    id: 'sh-c',
    name: 'Lalpur Footpath Camp',
    lat: 23.3792,
    lng: 85.3321,
    kind: 'outdoor',
    people: { adults: 7, children: 2, elderly: 3 },
    receivedExternal: { blanket: 0, jacket: 0 },
  },
];

export const SEED_POINTS: CollectionPoint[] = [
  { id: 'pt-1', name: 'BIT Mesra NSS desk', lat: 23.4123, lng: 85.4399 },
  { id: 'pt-2', name: 'Firayalal Chowk drop box', lat: 23.3699, lng: 85.3249 },
  { id: 'pt-3', name: 'Doranda collection point', lat: 23.3436, lng: 85.3197 },
];

export const SEED_VOLUNTEERS: Volunteer[] = [
  { id: 'vol-riya', name: 'Riya', lat: 23.4101, lng: 85.4352 },
  { id: 'vol-aman', name: 'Aman', lat: 23.4089, lng: 85.4410 },
  { id: 'vol-sana', name: 'Sana', lat: 23.3655, lng: 85.3236 },
  { id: 'vol-kabir', name: 'Kabir', lat: 23.3452, lng: 85.3141 },
];

/** 45 blankets in bundles of 5, and 20 jackets in bundles of 5. */
export function seedBundles(): Bundle[] {
  const layout: Array<[string, 'blanket' | 'jacket', number]> = [
    ['pt-1', 'blanket', 4],
    ['pt-2', 'blanket', 3],
    ['pt-3', 'blanket', 2],
    ['pt-1', 'jacket', 2],
    ['pt-3', 'jacket', 2],
  ];
  const bundles: Bundle[] = [];
  let n = 1;
  for (const [pointId, item, count] of layout) {
    for (let i = 0; i < count; i++) {
      bundles.push({
        id: `${item === 'blanket' ? 'B' : 'J'}${n++}`,
        pointId,
        item,
        quantity: 5,
        status: 'available',
        version: 1,
      });
    }
  }
  return bundles;
}

/** Tonight's starting forecast for the demo (degrees C). */
export const SEED_MIN_TEMP_C = 8;
