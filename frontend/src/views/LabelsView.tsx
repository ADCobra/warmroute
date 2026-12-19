import type { State } from '../../../shared/contract';
import { Qr } from '../components/Qr';
import { linkTo } from '../sandbox';

/** Printable QR labels, one per bundle, to tape onto the bags at the collection points. */
export function LabelsView({ state }: { state: State }) {
  const point = (id: string) => state.points.find((p) => p.id === id)?.name;
  return (
    <div className="page">
      <div className="row between no-print">
        <div>
          <h1>QR labels</h1>
          <p className="muted">
            Print and tape one onto each bag. Volunteers scan to claim and deliver; donors scan to see where their blankets went.
          </p>
        </div>
        <button className="btn" onClick={() => window.print()}>
          Print labels
        </button>
      </div>
      <div className="labels">
        {state.bundles.map((b) => (
          <a key={b.id} className="label" href={`#/b/${b.id}`}>
            <Qr value={linkTo('/b/' + b.id)} size={120} />
            <div>
              <div className="label-id">{b.id}</div>
              <div>
                {b.quantity} {b.item}s
              </div>
              <div className="muted small">{point(b.pointId)}</div>
              <div className="tiny">WarmRoute · every blanket counts</div>
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}
