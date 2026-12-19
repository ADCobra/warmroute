import { ITEMS, perPersonFor, type State, type Shelter, type CollectionPoint } from '../../shared/contract';

export function distanceKm(a: Pick<CollectionPoint, 'lat' | 'lng'>, b: CollectionPoint) {
  const rad = Math.PI / 180;
  const h = Math.sin((a.lat - b.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((a.lng - b.lng) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(h, 1)));
}

function priority(s: Shelter) {
  const { adults, children, elderly } = s.people;
  return (children + elderly) / (adults + children + elderly || 1) + (s.kind === 'outdoor' ? 0.25 : 0);
}

export function allocate(input: Pick<State, 'shelters' | 'points' | 'bundles' | 'forecast'>) {
  const bundles = input.bundles.map(b => ({ ...b }));
  const allocations: State['allocations'] = [];
  const statuses: State['statuses'] = [];
  const perPerson = perPersonFor(input.forecast.minTempC);
  const points = new Map(input.points.map(p => [p.id, p]));

  for (const item of ITEMS) {
    const rows = input.shelters.map(s => {
      const { adults, children, elderly } = s.people;
      const status = {
        shelterId: s.id, item, need: (adults + children + elderly) * perPerson,
        covered: s.receivedExternal[item], delivered: 0
      };
      statuses.push(status);
      return { shelter: s, status, priority: priority(s) };
    });

    const movable = [];
    for (const b of bundles) {
      if (b.item !== item) continue;
      if (b.status === 'available' || b.status === 'claimed') {
        movable.push(b);
        continue;
      }
      const row = rows.find(r => r.shelter.id === b.shelterId);
      if (!row) throw new Error('Missing destination for ' + b.id);
      row.status.covered += b.quantity;
      if (b.status === 'delivered') row.status.delivered += b.quantity;
    }

    for (const b of movable) {
      const point = points.get(b.pointId)!;
      const candidates = rows.filter(r => r.status.covered < r.status.need);
      candidates.sort((a, b) =>
        a.status.covered * b.status.need - b.status.covered * a.status.need ||
        b.priority - a.priority ||
        distanceKm(point, a.shelter) - distanceKm(point, b.shelter) ||
        a.shelter.id.localeCompare(b.shelter.id)
      );
      const best = candidates[0];
      if (!best) {
        delete b.shelterId;
        continue;
      }
      const { shelter, status } = best;
      const { children, elderly } = shelter.people;
      b.shelterId = shelter.id;
      const reason = `${shelter.name} had the lowest coverage (${status.covered}/${status.need} ${item}s). ` +
        `${children} children and ${elderly} older adults, ${shelter.kind === 'outdoor' ? 'outdoors' : 'indoors'}. ` +
        `${distanceKm(point, shelter).toFixed(1)} km from ${point.name}.`;
      allocations.push({ bundleId: b.id, shelterId: shelter.id, reason });
      status.covered += b.quantity;
    }
  }
  return { bundles, statuses, allocations };
}
