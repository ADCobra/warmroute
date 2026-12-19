import { useState } from 'react';
import { ClaimConflictError, type State } from '../../../shared/contract';
import { api, backendLabel, newRequestId } from '../api';
import { VolunteerPhone, type PhoneNotice } from '../components/VolunteerPhone';

/** Demo screen: two volunteers tap Claim on the same bundle at the same moment. */
export function RaceView({ state }: { state: State }) {
  const [left, right] = [state.volunteers[0], state.volunteers[1]];
  const [notices, setNotices] = useState<Record<string, PhoneNotice | null>>({});
  const [running, setRunning] = useState(false);
  const [stress, setStress] = useState<{ ok: number; rejected: number; errors: number; ms: number; bundle: string; winner: string } | null>(null);

  const target = state.bundles.find((b) => b.status === 'available' && b.shelterId && b.item === 'blanket');

  async function bothTap() {
    if (!target || !left || !right) return;
    setRunning(true);
    setNotices({});
    const people = [left, right];
    const results = await Promise.allSettled(
      people.map((v) => api.claim(target.id, { volunteerId: v.id, requestId: newRequestId() })),
    );
    const next: Record<string, PhoneNotice> = {};
    results.forEach((r, i) => {
      const v = people[i];
      if (r.status === 'fulfilled') {
        next[v.id] = { tone: 'good', text: `${v.name} got ${target.id}. Pick it up within 15 minutes.` };
      } else if (r.reason instanceof ClaimConflictError) {
        next[v.id] = {
          tone: 'bad',
          text: `Too late: ${target.id} was claimed a moment earlier. No double claim.`,
          alternativeBundleId: r.reason.conflict.alternativeBundleId,
        };
      } else {
        next[v.id] = { tone: 'bad', text: String(r.reason) };
      }
    });
    setNotices(next);
    setRunning(false);
  }

  async function hundred() {
    if (!target) return;
    setRunning(true);
    setStress(null);
    // 100 claims on the same bundle at once, spread over the demo volunteers,
    // each with its own request id (the same check as backend/scripts/race-test.mjs).
    const t0 = performance.now();
    const results = await Promise.allSettled(
      Array.from({ length: 100 }, (_, i) =>
        api.claim(target.id, { volunteerId: state.volunteers[i % state.volunteers.length].id, requestId: newRequestId() }),
      ),
    );
    const ms = Math.round(performance.now() - t0);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const duplicates = results.filter((r) => r.status === 'rejected' && r.reason instanceof ClaimConflictError).length;
    const winner = ok[0]?.status === 'fulfilled' ? ok[0].value.volunteerId : undefined;
    setStress({
      ok: ok.length,
      rejected: duplicates,
      errors: results.length - ok.length - duplicates,
      ms,
      bundle: target.id,
      winner: state.volunteers.find((v) => v.id === winner)?.name ?? '—',
    });
    // Put the bundle back so the demo can continue.
    if (winner) await api.release(target.id, { volunteerId: winner }).catch(() => undefined);
    setRunning(false);
  }

  if (!left || !right) return null;

  return (
    <div className="race">
      <div className="race-head">
        <div>
          <h1>Two volunteers, one bundle</h1>
          <p className="muted">
            Both tap Claim at the same moment. Exactly one wins; the other is offered the next-closest bundle.
            Backend: <b>{backendLabel}</b>.
          </p>
        </div>
        <div className="race-actions">
          <button className="btn big" disabled={running || !target} onClick={bothTap}>
            {target ? `Both tap Claim on ${target.id}` : 'No open bundles'}
          </button>
          <button className="btn ghost" disabled={running || !target} onClick={hundred}>
            Fire 100 claims at once
          </button>
          <button className="btn ghost" disabled={running} onClick={() => api.resetDemo()}>
            Reset demo
          </button>
        </div>
      </div>

      {stress && (
        <div className="stress">
          <div className="stress-num good">{stress.ok}</div>
          <div>
            claim succeeded ({stress.winner})
            <div className="muted small">on bundle {stress.bundle}, then released for the demo</div>
          </div>
          <div className="stress-num bad">{stress.rejected}</div>
          <div>
            rejected as duplicates
            <div className="muted small">
              100 requests in {stress.ms} ms{stress.errors ? ` · ${stress.errors} other errors` : ''}
            </div>
          </div>
        </div>
      )}

      <div className="phones">
        {[left, right].map((v) => (
          <VolunteerPhone
            key={v.id}
            state={state}
            volunteerId={v.id}
            notice={notices[v.id] ?? null}
            onNotice={(n) => setNotices((cur) => ({ ...cur, [v.id]: n }))}
          />
        ))}
      </div>
    </div>
  );
}
