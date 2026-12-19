import type { State } from '../../../shared/contract';
import { impact } from '../impact';

export function ImpactStrip({ state }: { state: State }) {
  const i = impact(state);
  return (
    <div className="impact" aria-label="Tonight's impact">
      <div>
        <b>{i.planned}</b>
        <span>of {i.people} people get a blanket tonight</span>
      </div>
      <div>
        <b>{i.warmNow}</b>
        <span>already have theirs</span>
      </div>
      <div>
        <b>
          {i.childrenPlanned}/{i.children}
        </b>
        <span>children get a blanket</span>
      </div>
      <div className={i.short ? 'bad' : 'good'}>
        <b>{i.short}</b>
        <span>blankets + jackets still short</span>
      </div>
      <div>
        <b>{i.km} km</b>
        <span>
          of driving, {i.trips} trip{i.trips === 1 ? '' : 's'}
        </span>
      </div>
    </div>
  );
}
