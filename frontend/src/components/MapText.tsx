import type { State } from '../../../shared/contract';
import { useT } from '../i18n';

/** The map as a table: for low-data mode, and for anyone who cannot use a map. */
export function MapText({ state }: { state: State }) {
  const { t } = useT();
  const left = (shelterId: string, item: string) => {
    const s = state.statuses.find((x) => x.shelterId === shelterId && x.item === item);
    return s ? `${Math.min(s.covered, s.need)} / ${s.need}` : '0';
  };
  const coming = (id: string) => state.bundles.filter((b) => b.shelterId === id && (b.status === 'claimed' || b.status === 'in_transit')).length;
  return (
    <div className="map-text">
      <table className="data">
        <caption>{t('Where things stand, without the map')}</caption>
        <thead><tr><th scope="col">{t('Shelter')}</th><th scope="col">{t('blankets')}</th><th scope="col">{t('jackets')}</th><th scope="col">{t('Bundles on the way')}</th></tr></thead>
        <tbody>
          {state.shelters.map((s) => (
            <tr key={s.id}><th scope="row">{s.name}</th><td>{left(s.id, 'blanket')}</td><td>{left(s.id, 'jacket')}</td><td>{coming(s.id)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
