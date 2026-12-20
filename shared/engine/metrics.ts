import { ITEMS, NIGHT_COLD_HOURS, perPersonFor, type PlanMetrics, type ShelterStatus, type State } from '../contract';
import { totalPeople } from './allocate';

/** Coverage with every bundle where it is headed right now, without re-planning. */
export function coverageAsIs(s: Pick<State, 'shelters' | 'bundles' | 'forecast'>): ShelterStatus[] {
  const perPerson = perPersonFor(s.forecast.minTempC);
  return s.shelters.flatMap(sh => ITEMS.map(item => {
    const mine = s.bundles.filter(b => b.shelterId === sh.id && b.item === item);
    return {
      shelterId: sh.id, item,
      need: totalPeople(sh) * perPerson,
      covered: sh.receivedExternal[item] + mine.reduce((n, b) => n + b.quantity, 0),
      delivered: mine.filter(b => b.status === 'delivered').reduce((n, b) => n + b.quantity, 0),
    };
  }));
}

/** People kept warm, fairness across shelters, and cold hours avoided for one set of coverage numbers. */
export function planMetrics(shelters: State['shelters'], statuses: ShelterStatus[]): PlanMetrics {
  let people = 0, peopleWarm = 0;
  const ratios: number[] = [];
  for (const sh of shelters) {
    const total = totalPeople(sh);
    people += total;
    const ratio = (item: string) => {
      const st = statuses.find(x => x.shelterId === sh.id && x.item === item);
      return !st || st.need === 0 ? 1 : Math.min(1, st.covered / st.need);
    };
    peopleWarm += Math.floor(ratio('blanket') * total);
    ratios.push(ITEMS.reduce((n, item) => n + ratio(item), 0) / ITEMS.length);
  }
  const min = ratios.length ? Math.min(...ratios) : 1;
  const max = ratios.length ? Math.max(...ratios) : 1;
  const round = (x: number) => Math.round(x * 1000) / 1000;
  return { people, peopleWarm, minCoverage: round(min), spread: round(max - min), coldHoursAvoided: peopleWarm * NIGHT_COLD_HOURS };
}
