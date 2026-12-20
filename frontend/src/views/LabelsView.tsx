import { usingMock } from '../api';
import { useT } from '../i18n';
import type { State } from '../../../shared/contract';
import { Qr } from '../components/Qr';
import { linkTo } from '../sandbox';

/** Printable QR labels, one per bundle, to tape onto the bags at the collection points. */
export function LabelsView({ state }: { state: State }) {
  const { t } = useT();
  const point = (id: string) => state.points.find((p) => p.id === id)?.name;
  return (
    <div className="page">
      <div className="row between no-print">
        <div>
          <h1>{t('QR labels')}</h1>
          <p className="muted">
            {t('Print and tape one onto each bag. Volunteers scan to claim and deliver; donors scan to see where their blankets went.')}
            {usingMock && <> {t('In this browser demo a label only shows this demo in this browser. On the deployed app any phone can scan it.')}</>}
          </p>
        </div>
        <button className="btn" onClick={() => window.print()}>
          {t('Print labels')}
        </button>
      </div>
      <div className="labels">
        {state.bundles.map((b) => (
          <a key={b.id} className="label" href={`#/b/${b.id}`}>
            <Qr value={linkTo('/b/' + b.id)} size={120} />
            <div>
              <div className="label-id">{b.id}</div>
              <div>
                {b.quantity} {t(b.item + 's')}
              </div>
              <div className="muted small">{point(b.pointId)}</div>
              <div className="tiny">WarmRoute · {t('Every blanket counts')}</div>
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}
