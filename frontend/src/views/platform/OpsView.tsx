import { useEffect, useState, useSyncExternalStore } from 'react';
import type { State, SyncResult } from '../../../../shared/contract';
import { getLiveMode, getTraces, newRequestId, onLiveMode, onTrace, platformCall, usingMock } from '../../api';
import { chaosInjected, isChaos, setChaos } from '../../mock/mockApi';
import { modelCheck, type ModelResult } from '../../../../shared/engine/modelcheck';
import { formatHlc } from '../../../../shared/engine/hlc';
import { useT } from '../../i18n';
import { Bar, HowItWorks, PageHead, Problem, pct, useAct } from './common';

const SLO_SUCCESS = 0.995;
const SLO_P95_MS = 1500;

function useTraces() {
  return useSyncExternalStore(onTrace, () => getTraces()[0]?.at ?? 0) && getTraces();
}

/** Reliability: SLOs with a live error budget, chaos on the claim path, the offline conflict lab and the model check. */
export function OpsView({ state }: { state: State }) {
  const { t } = useT();
  const traces = useTraces() || [];
  const live = useSyncExternalStore(onLiveMode, getLiveMode);
  const [chaos, setChaosState] = useState(isChaos());
  const [model, setModel] = useState<ModelResult | null>(null);
  const [mutant, setMutant] = useState<ModelResult | null>(null);
  const [lab, setLab] = useState<{ who: string; what: string; outcome: string; detail: string }[] | null>(null);
  const { act, busy, error } = useAct();
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const n = traces.length;
  const bad = traces.filter((x) => x.status >= 500).length;
  const success = n ? 1 - bad / n : 1;
  const sorted = traces.map((x) => x.ms).sort((a, b) => a - b);
  const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
  const budget = n ? Math.max(0, 1 - bad / Math.max(1, n * (1 - SLO_SUCCESS))) : 1;

  const runModel = () => {
    setModel(modelCheck({ phones: 3, maxLost: 2 }));
    setMutant(modelCheck({ phones: 3, maxLost: 2, checkRevision: false }));
  };

  /** Two phones lose signal and act on the same bundle; a third is online. Then both sync. */
  const runLab = async () => {
    const open = state.bundles.filter((b) => b.status === 'available' && b.shelterId);
    const people = state.volunteers.filter((v) => !v.left);
    if (!open.length || people.length < 2) throw new Error('NOTHING_OPEN');
    const [b] = open;
    const [a, d] = people;
    const c = people[2] ?? a; // in a small network, the same volunteer's second phone
    const now = Date.now();
    await platformCall('POST', `/bundles/${b.id}/claim`, { volunteerId: d.id, requestId: newRequestId() }); // online, first
    const phoneA = await platformCall<SyncResult>('POST', '/sync', { deviceId: 'lab-a', ops: [
      { kind: 'deliver', bundleId: b.id, volunteerId: a.id, requestId: newRequestId(), hlc: formatHlc(now + 2, 0, 'lab-a') },
      { kind: 'claim', bundleId: b.id, volunteerId: a.id, requestId: newRequestId(), hlc: formatHlc(now, 0, 'lab-a') },
      { kind: 'pickup', bundleId: b.id, volunteerId: a.id, requestId: newRequestId(), hlc: formatHlc(now + 1, 0, 'lab-a') },
    ] });
    const own = open[1];
    const phoneC = own ? await platformCall<SyncResult>('POST', '/sync', { deviceId: 'lab-c', ops: [
      { kind: 'claim', bundleId: own.id, volunteerId: c.id, requestId: newRequestId(), hlc: formatHlc(now, 0, 'lab-c') },
      { kind: 'pickup', bundleId: own.id, volunteerId: c.id, requestId: newRequestId(), hlc: formatHlc(now + 1, 0, 'lab-c') },
    ] }) : null;
    const label = [t('claim'), t('pick-up'), t('delivery')];
    setLab([
      { who: d.name, what: `${t('claims')} ${b.id} (${t('online')})`, outcome: 'applied', detail: t('First to reach the server.') },
      ...phoneA.results.map((r, i) => ({ who: `${a.name} (${t('offline')})`, what: `${label[i]} ${b.id}`, outcome: r.outcome, detail: r.detail })),
      ...(phoneC?.results ?? []).map((r, i) => ({ who: `${c.name} (${t('offline')})`, what: `${label[i]} ${own!.id}`, outcome: r.outcome, detail: r.detail })),
    ]);
  };

  return (
    <div className="platform">
      <PageHead label="Reliability engineering" title="Does it hold up on a bad night?">
        {t('Targets we promise, how much room for failure is left, and the tools that try to break the claim path on purpose.')}
      </PageHead>
      <div className="grid3">
        <section className="card snowy">
          <div className="mono-label">{t('Requests succeed')}</div>
          <div className="big-num">{pct(success)}</div>
          <Bar value={success} tone={success >= SLO_SUCCESS ? 'good' : 'bad'} />
          <p className="muted tiny">{t('Target')} 99.5% · {n} {t('requests in this browser')}</p>
        </section>
        <section className="card snowy">
          <div className="mono-label">{t('p95 response time')}</div>
          <div className="big-num">{p95} ms</div>
          <Bar value={p95} max={SLO_P95_MS} tone={p95 <= SLO_P95_MS ? 'good' : 'bad'} />
          <p className="muted tiny">{t('Target')} &lt; {SLO_P95_MS} ms</p>
        </section>
        <section className="card snowy">
          <div className="mono-label">{t('Error budget left')}</div>
          <div className="big-num">{pct(budget)}</div>
          <Bar value={budget} tone={budget > 0.5 ? 'good' : budget > 0.2 ? 'warn' : 'bad'} />
          <p className="muted tiny"><span className={`live-dot ${live === 'polling' ? 'off' : ''}`} />{live === 'websocket' ? t('Live over WebSocket') : live === 'broadcast' ? t('Live between tabs') : t('Polling every 2 s')}</p>
        </section>
      </div>

      <div className="grid2">
        <section className="card">
          <h2>🌀 {t('Chaos on the claim path')}</h2>
          <p className="muted">{t('Makes 30% of writes lose a race, 4% fail and every call slower. Claims must still have exactly one winner. Watch the error budget.')}</p>
          {usingMock ? (
            <>
              <label className="row">
                <input type="checkbox" checked={chaos} onChange={(e) => { setChaos(e.target.checked); setChaosState(e.target.checked); }} />
                <b>{chaos ? t('Chaos is on') : t('Turn chaos on')}</b>
              </label>
              <p className="mono tiny">{t('Injected')}: {chaosInjected.conflict} {t('lost races')} · {chaosInjected.error} {t('failures')} · {chaosInjected.delay} {t('delays')}</p>
              <p className="muted tiny">{t('Then open the Race demo from More and fire 100 claims.')}</p>
            </>
          ) : (
            <p className="muted">{t('On AWS, set the Chaos parameter on a staging stack (e.g. conflict=0.1,error=0.05).')}</p>
          )}
        </section>
        <section className="card">
          <h2>📶 {t('Offline conflict lab')}</h2>
          <p className="muted">{t('Two phones lose signal. One taps claim, pick-up and delivery on a bundle someone else just took. The other works on a free bundle. Then both reconnect.')}</p>
          <button className="btn" disabled={busy} onClick={() => act(runLab)}>{t('Run the scenario')}</button>
          <Problem error={error} />
          {lab && (
            <table className="data" style={{ marginTop: 8 }}>
              <thead><tr><th>{t('Who')}</th><th>{t('Tap')}</th><th>{t('Outcome')}</th></tr></thead>
              <tbody>{lab.map((r, i) => <tr key={i}><td>{r.who}</td><td>{r.what}</td><td><span className={`pill small o-${r.outcome}`}>{t(r.outcome)}</span> <span className="muted tiny">{t(r.detail)}</span></td></tr>)}</tbody>
            </table>
          )}
        </section>
      </div>

      <section className="card">
        <h2>🧮 {t('Proof: a bundle can never be double-claimed')}</h2>
        <p className="muted">{t('Checks every possible order of 3 phones racing for one bundle, including replies lost after a write. Then it breaks the protocol on purpose to show the checker catches it.')}</p>
        <button className="btn" onClick={runModel}>{t('Run the model check')}</button>
        {model && mutant && (
          <div className="grid2" style={{ marginTop: 10 }}>
            <div className={`proof ${model.ok ? 'ok' : 'bad'}`}>
              <b>{model.ok ? '✓' : '✗'} {t('WarmRoute protocol')}</b>
              <div className="mono tiny">{model.states} {t('states')} · {model.transitions} {t('steps')} · {model.terminal} {t('endings')}</div>
              <div>{model.ok ? t('One winner in every ending, no deadlocks.') : model.violation}</div>
            </div>
            <div className={`proof ${mutant.ok ? 'ok' : 'bad'}`}>
              <b>{mutant.ok ? '✓' : '✗'} {t('Broken protocol (no revision check)')}</b>
              <div>{mutant.violation}</div>
              <ol className="tiny">{mutant.trace?.map((s, i) => <li key={i}>{s}</li>)}</ol>
            </div>
          </div>
        )}
      </section>

      <HowItWorks>
        <ul>
          <li>{t('SLOs (docs/slo.md): 99.5% of requests succeed and claims answer in under 1.5 s at p95, over 30 days. CloudWatch burn-rate alarms page at 14.4× over 1 hour and open a ticket at 6× over 6 hours.')}</li>
          <li>{t('Canary deploys: every release takes 10% of traffic for 5 minutes. If the new version throws errors or the API returns 5xx, CodeDeploy rolls back on its own.')}</li>
          <li>{t('k6 load test (backend/scripts/load.k6.js): a ramp to 150 users with races on every bundle; it fails the run if an SLO or the one-winner rule is broken.')}</li>
          <li>{t('Formal model: formal/ClaimProtocol.tla for TLC, and the same state machine checked in the test suite on every run.')}</li>
          <li>{t('Offline sync: each tap carries a hybrid logical clock. The server applies a batch in clock order; headcounts are last-writer-wins; a delivery made after a claim expired offline is accepted if nobody else took the bundle.')}</li>
        </ul>
      </HowItWorks>
    </div>
  );
}
