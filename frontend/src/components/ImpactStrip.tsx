import type { State } from '../../../shared/contract';
import { impact } from '../impact';
import { useT } from '../i18n';

export function ImpactStrip({ state }: { state: State }) {
  const i = impact(state);
  const { t } = useT();
  return (
    <div className="impact" aria-label="Tonight's impact">
      <div>
        <b>{i.planned}</b>
        <span>{t('of {people} people get a blanket tonight', { people: i.people })}</span>
      </div>
      <div>
        <b>{i.warmNow}</b>
        <span>{t('already have theirs')}</span>
      </div>
      <div>
        <b>
          {i.childrenPlanned}/{i.children}
        </b>
        <span>{t('children get a blanket')}</span>
      </div>
      <div className={i.short ? 'bad' : 'good'}>
        <b>{i.short}</b>
        <span>{t('blankets + jackets still short')}</span>
      </div>
      <div>
        <b>{i.km} km</b>
        <span>{i.trips === 1 ? t('of driving, 1 trip') : t('of driving, {trips} trips', { trips: i.trips })}</span>
      </div>
    </div>
  );
}
