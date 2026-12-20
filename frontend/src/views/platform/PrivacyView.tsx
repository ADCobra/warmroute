import { useState } from 'react';
import type { State } from '../../../../shared/contract';
import { redact } from '../../../../shared/engine/privacy';
import { newRequestId, platformCall, showState } from '../../api';
import { friendly } from '../../errors';
import { useT } from '../../i18n';
import { useIdentity } from '../../identity';
import { HowItWorks, PageHead } from './common';

const KEPT: [string, string, string][] = [
  ['People in shelters', 'Only how many adults, children and elderly people. No names, photos or health details.', 'As long as the city uses WarmRoute'],
  ['Check-in messages', 'The numbers, and a copy with every other word hidden. The original is locked.', 'The original: until a coordinator answers, one day at most'],
  ['Caller’s phone number', 'A masked number, such as +91 98xxxxx210.', 'With the check-in'],
  ['Volunteers', 'First name, rough area, vehicle and free hours.', 'Until they ask to be erased'],
  ['Delivery photos', 'A photo of the delivery, private to the network.', '7 days'],
  ['Activity log', 'Who did what and when. Needed to settle mistakes and to look back.', '90 days'],
];
const SEES: [string, string][] = [
  ['Coordinator', 'Everything above. Opening an original message is recorded.'],
  ['Volunteer', 'Their own details. Other volunteers only by name and to about 1 km.'],
  ['Shelter caretaker', 'The plan and headcounts. No messages from other shelters.'],
  ['Viewer (relief cell)', 'Volunteers appear as “Volunteer 1”, without names.'],
  ['Everyone (open data)', 'What each shelter needs. Nothing about any person.'],
];

/** What is kept about people, why, for how long, who sees it, and how to have it erased. */
export function PrivacyView({ state }: { state: State }) {
  const { t } = useT();
  const me = useIdentity();
  const [text, setText] = useState('11 aaj raat 30 log, Ramesh ji bimar hain, call 98765 43210');
  const here = state.volunteers.filter((v) => !v.left && (me.role === 'coordinator' || v.id === me.userId));
  const [who, setWho] = useState('');
  const [sure, setSure] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const id = here.some((v) => v.id === who) ? who : here[0]?.id;
  const name = here.find((v) => v.id === id)?.name ?? '';

  async function forget() {
    setSure(false);
    try {
      showState(await platformCall<State>('POST', `/volunteers/${id}/forget`, { requestId: newRequestId() }));
      setMsg({ ok: true, text: t('Erased. The name and location are gone from the plan and its activity list.') });
    } catch (e) {
      setMsg({ ok: false, text: t(friendly(e)) });
    }
  }

  return (
    <div className="platform">
      <PageHead label="Privacy" title="What we know about you">
        {t('People in night shelters should not have to give up their privacy for a blanket. WarmRoute counts people. It does not record who they are.')}
      </PageHead>
      <section className="card snowy">
        <h2>{t('What is kept, and for how long')}</h2>
        <div className="scroll-x" tabIndex={0} role="region" aria-label={t('What is kept, and for how long')}>
          <table className="data">
            <thead><tr><th scope="col">{t('About')}</th><th scope="col">{t('What is kept')}</th><th scope="col">{t('For how long')}</th></tr></thead>
            <tbody>{KEPT.map((r) => <tr key={r[0]}><th scope="row">{t(r[0])}</th><td>{t(r[1])}</td><td>{t(r[2])}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="muted small">{t('It is used only to get blankets and jackets to shelters tonight and to plan the next nights. It is never sold or used for advertising.')}</p>
      </section>
      <div className="grid2">
        <section className="card">
          <h2>{t('Try it: what is left of a message')}</h2>
          <label className="field">{t('A caretaker writes')}<textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} /></label>
          <p className="field-label">{t('WarmRoute keeps')}</p>
          <output className="kept">{redact(text) || ' '}</output>
          <p className="muted small">{t('Names, phone numbers and illnesses are hidden before anything is saved. The original is encrypted on its own and erased once a coordinator answers.')}</p>
        </section>
        <section className="card">
          <h2>{t('Who sees what')}</h2>
          <dl className="sees">{SEES.map(([a, b]) => <div key={a}><dt>{t(a)}</dt><dd>{t(b)}</dd></div>)}</dl>
        </section>
      </div>
      <section className="card">
        <h2>{t('Ask to be erased')}</h2>
        <p>{t('A volunteer can have their name, location, vehicle and hours erased at any time. What they delivered still counts, without their name.')}</p>
        {here.length > 0 ? (
          <div className="row gap">
            <label className="field inline">{t('Volunteer')}
              <select value={id} onChange={(e) => { setWho(e.target.value); setSure(false); setMsg(null); }}>{here.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
            </label>
            {!sure ? <button className="btn ghost" onClick={() => setSure(true)}>{t('Erase {name}', { name })}</button> : (
              <>
                <button className="btn warm" onClick={forget}>{t('Yes, erase {name} for good', { name })}</button>
                <button className="btn ghost" onClick={() => setSure(false)}>{t('Keep')}</button>
              </>
            )}
          </div>
        ) : <p className="muted">{t('Only the volunteer or a coordinator can do this.')}</p>}
        <div role="status">{msg && <p className={`notice ${msg.ok ? 'good' : 'bad'}`}>{msg.text}</p>}</div>
        <p className="muted small">{t('To see or correct your details, or to complain, speak to your network’s coordinator. A named contact must be added here before real use.')}</p>
      </section>
      <HowItWorks>
        <ul>
          <li>{t('Original messages and webhook secrets are encrypted one by one with AWS KMS. Each is tied to its city, so one city’s access can never open another’s.')}</li>
          <li>{t('The nightly data files for analysis hold counts and times, with no names and no message text.')}</li>
          <li>{t('India’s Digital Personal Data Protection Act is being phased in, and its main duties start in May 2027. docs/privacy-dpdp.md says what is ready and what is still missing. It is a working note, not legal advice.')}</li>
          <li>{t('In this browser demo the key is kept next to the data, so it shows the steps but protects nothing. Do not enter real details.')}</li>
        </ul>
      </HowItWorks>
    </div>
  );
}
