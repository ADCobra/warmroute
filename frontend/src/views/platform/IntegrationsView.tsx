import { useState } from 'react';
import type { InboxItem, OpenShelter, State } from '../../../../shared/contract';
import { getText, newRequestId, openDataBase, platformCall } from '../../api';
import { friendly } from '../../errors';
import { useT } from '../../i18n';
import { HowItWorks, PageHead, Problem, hhmm, useAct, useLoad } from './common';

type Reply = { accepted: boolean; reply: string };

/** The plan keeps a masked copy. The original is sealed, and opening it is written in the journal. */
function Original({ item }: { item: InboxItem }) {
  const { t } = useT();
  const [text, setText] = useState<string | null>(null);
  if (!item.sealed) return null;
  if (text) return <div className="small" role="status">{text}</div>;
  return (
    <button className="linkish tiny" onClick={() => platformCall<{ text: string }>('POST', `/inbox/${item.id}/reveal`, {}).then((r) => setText(`“${r.text}”`)).catch((e) => setText(t(friendly(e))))}>
      {t('Show the original (this is recorded)')}
    </button>
  );
}

export function InboxCard({ state, compact }: { state: State; compact?: boolean }) {
  const { t, te } = useT();
  const pending = (state.inbox ?? []).filter((x) => x.status === 'pending');
  const { act: run, busy, error } = useAct();
  if (compact && !pending.length) return null;
  const act = (id: string, decision: 'confirm' | 'dismiss') => run(() => platformCall('POST', `/inbox/${id}/${decision}`, { requestId: newRequestId() }));
  const name = (id: string) => state.shelters.find((s) => s.id === id)?.name ?? id;
  return (
    <section className="card inbox">
      <h2>📥 {t('Check-ins waiting')} {pending.length > 0 && <span className="pill">{pending.length}</span>}</h2>
      <Problem error={error} />
      {!pending.length && <p className="muted">{t('Nothing waiting. Send a WhatsApp or phone check-in below.')}</p>}
      {pending.map((x) => (
        <div key={x.id} className="inbox-item">
          <div>
            <b>{x.channel === 'ivr' ? '☎️' : '💬'} {name(x.shelterId)}</b> <span className="muted tiny">{hhmm(x.at)} · {x.from}</span>
            <div>{te(x.summary)}</div>
            <div className="muted tiny">“{x.text}”</div>
            <Original item={x} />
          </div>
          <div className="row">
            <button className="btn small good" disabled={busy} onClick={() => act(x.id, 'confirm')}>{t('Confirm')}</button>
            <button className="btn small ghost" disabled={busy} onClick={() => act(x.id, 'dismiss')}>{t('Dismiss')}</button>
          </div>
        </div>
      ))}
    </section>
  );
}

/** Check-ins for shelters without a smartphone (WhatsApp, phone keypad) and open data for relief cells. */
export function IntegrationsView({ state }: { state: State }) {
  const { t } = useT();
  const [chat, setChat] = useState<{ out: boolean; text: string }[]>([
    { out: false, text: t('Namaste! Send your shelter code and tonight’s count, e.g. "11 aaj raat 30 log, 6 bacche, 4 buzurg".') },
  ]);
  const [msg, setMsg] = useState('');
  const [digits, setDigits] = useState('');
  const { act, error } = useAct();
  const [say, setSay] = useState(t('Key: shelter code * people * children * elderly * 1 if outdoors, then #'));
  const codes = state.shelters.filter((s) => s.code).map((s) => `${s.code} = ${s.name}`);

  const sendChat = async (text: string) => {
    if (!text.trim()) return;
    setChat((c) => [...c, { out: true, text }]);
    setMsg('');
    await act(async () => {
      const r = await platformCall<Reply>('POST', '/integrations/whatsapp', { from: '+919876543210', text });
      setChat((c) => [...c, { out: false, text: r.reply }]);
    });
  };
  const press = async (k: string) => {
    const next = digits + k;
    if (k !== '#') return setDigits(next);
    setDigits('');
    await act(async () => {
      const r = await platformCall<Reply>('POST', '/integrations/ivr', { from: '+919000000001', digits: next });
      setSay(r.reply);
    });
  };
  const { data: open } = useLoad(() => platformCall<{ license: string; shelters: OpenShelter[] }>('GET', '/open/v1/shelters'), [state.updatedAt]);
  const downloadCsv = () => act(async () => {
    const csv = await getText('/open/v1/needs.csv');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'warmroute-needs.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  return (
    <div className="platform">
      <PageHead label="Integrations · open data" title="No smartphone? No problem.">
        {t('A caretaker can check in by WhatsApp or by keying numbers on any phone. Nothing changes until a coordinator confirms it. District relief cells get tonight’s needs as open data.')}
      </PageHead>
      <InboxCard state={state} />
      <Problem error={error} />
      <div className="grid2">
        <section className="card snowy">
          <h2>💬 {t('WhatsApp check-in')}</h2>
          <div className="chat" role="log" tabIndex={0} aria-label={t('WhatsApp check-in')}>
            {chat.map((m, i) => <div key={i} className={`bubble ${m.out ? 'out' : 'in'}`}>{m.text}</div>)}
          </div>
          <form className="row" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); void sendChat(msg); }}>
            <input aria-label={t('Type a message')} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={t('Type a message')} style={{ flex: 1 }} />
            <button className="btn">{t('Send')}</button>
          </form>
          <div className="pills" style={{ marginTop: 8 }}>
            <button className="pill" onClick={() => sendChat('11 aaj raat 42 log, 9 bacche, 5 buzurg')}>11 aaj raat 42 log…</button>
            <button className="pill" onClick={() => sendChat('13 footpath par 18 log, 4 bacche')}>13 footpath par 18 log…</button>
          </div>
          <p className="muted tiny">{t('Shelter codes')}: {codes.join(' · ')}</p>
        </section>
        <section className="card">
          <h2>☎️ {t('Phone line (IVR)')}</h2>
          <p className="ivr-say" role="status">🔊 {say}</p>
          <div className="ivr">
            <div className="ivr-display mono">{digits || ' '}</div>
            <div className="keypad">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'].map((k) => (
                <button key={k} onClick={() => press(k)}>{k}</button>
              ))}
            </div>
          </div>
          <p className="muted tiny">{t('Try')}: <span className="mono">12*30*10*4*0#</span></p>
        </section>
      </div>
      <section className="card">
        <h2>🏛️ {t('Open data for relief cells')} <span className="pill small">{open?.license ?? 'CC BY 4.0'}</span></h2>
        <p className="muted">{t('No names, no phone numbers, no volunteer details: only what each shelter needs tonight.')}</p>
        <div className="row">
          <code className="mono tiny">GET {openDataBase}/open/v1/shelters</code>
          <button className="btn small ghost" onClick={downloadCsv}>⬇ needs.csv</button>
        </div>
        {open && (
          <table className="data" style={{ marginTop: 8 }}>
            <thead><tr><th scope="col">{t('Shelter')}</th><th scope="col">{t('People')}</th><th scope="col">{t('Blankets short')}</th><th scope="col">{t('Jackets short')}</th></tr></thead>
            <tbody>{open.shelters.map((s) => <tr key={s.id}><td>{s.name}</td><td>{s.people}</td><td>{s.shortfall.blanket}</td><td>{s.shortfall.jacket}</td></tr>)}</tbody>
          </table>
        )}
      </section>
      <HowItWorks>
        <p>{t('WhatsApp (through the WhatsApp Business API, e.g. AWS End User Messaging Social) and a phone line (Amazon Connect or an Indian IVR provider) call two webhooks. Each is signed with HMAC-SHA256 and checked in constant time. The same reader as the in-app check-in (Claude on Amazon Bedrock, or the keyword parser) turns the message into headcounts. Phone numbers are masked before they are stored.')}</p>
        <p>{t('The open data API is public and read-only, with a CSV version for spreadsheets. It is documented in docs/openapi.yaml.')}</p>
      </HowItWorks>
    </div>
  );
}
