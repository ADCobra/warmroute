import { useEffect, useState } from 'react';
import { ClaimConflictError, type Bundle, type State } from '../../../shared/contract';
import { distanceKm } from '../../../shared/engine/allocate';
import { api, newRequestId } from '../api';
import { friendly } from '../errors';
import { getLang as lang, translate as t, useT } from '../i18n';
import { translateEngine } from '../i18nEngine';
import { impact } from '../impact';

/**
 * "A cold night": plays the whole scenario one step at a time, against the
 * real backend, so the demo video (and any judge) sees the same story every time.
 */

interface Step {
  title: string;
  /** Runs the step and returns what happened, in a sentence or two. */
  run: (ctx: Ctx) => Promise<string>;
}

interface Ctx {
  state: () => Promise<State>;
  memo: Record<string, string>;
}

const names = (s: State) => (id?: string) => s.shelters.find((x) => x.id === id)?.name ?? t('no shelter');
const vol = (s: State, id?: string) => s.volunteers.find((v) => v.id === id)?.name ?? id ?? '';
const join = (...parts: string[]) => parts.filter(Boolean).join(' ');

function moves(s: State) {
  const name = names(s);
  const p = s.lastPlan;
  if (!p || p.moved.length === 0) return t('No bundle had to move.');
  return t('Bundles moved: {n} ({list}). Left untouched: {kept}.', {
    n: p.moved.length, kept: p.kept, list: p.moved.map((m) => `${m.bundleId}: ${name(m.from)} → ${name(m.to)}`).join('; '),
  });
}

const STEPS: Step[] = [
  {
    title: 'A cold night',
    async run() {
      await api.resetDemo();
      const s = await api.setForecast({ minTempC: 8 });
      const need = s.statuses.filter((x) => x.item === 'blanket').reduce((n, x) => n + x.need, 0);
      const have = s.bundles.filter((b) => b.item === 'blanket').reduce((n, b) => n + b.quantity, 0);
      const i = impact(s);
      return join(
        t('{shelters} shelters need {need} blankets tonight; volunteers collected {have}.', { shelters: s.shelters.length, need, have }),
        t('WarmRoute shares them fairly: the lowest coverage gets the next bundle, and children, older people and people sleeping outdoors break ties.'),
        t('{planned} of {people} people get a blanket tonight.', { planned: i.planned, people: i.people }),
        t('Open “Why each bundle goes where it goes” for the reasons.'));
    },
  },
  {
    title: 'Two volunteers tap Claim at the same moment',
    async run({ state, memo }) {
      const s = await state();
      const target = s.bundles.find((b) => b.status === 'available' && b.shelterId && b.item === 'blanket')!;
      const [a, b] = s.volunteers;
      const results = await Promise.allSettled([a, b].map((v) => api.claim(target.id, { volunteerId: v.id, requestId: newRequestId() })));
      const winner = results.findIndex((r) => r.status === 'fulfilled');
      const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
      if (winner < 0) throw lost?.reason;
      const won = [a, b][winner];
      memo.bundle = target.id;
      memo.volunteer = won.id;
      const alt = lost?.reason instanceof ClaimConflictError ? lost.reason.conflict.alternativeBundleId : undefined;
      return join(
        t('{a} and {b} both tried to claim {id}. Exactly one write succeeded: {won} got it.', { a: a.name, b: b.name, id: target.id, won: won.name }),
        t('{lost} was told at once and offered {alt} instead. No double claim.', { lost: [a, b][1 - winner].name, alt: alt ?? t('another bundle') }),
        t('Open “Under the hood” to see the rejected write.'));
    },
  },
  {
    title: 'Another group drops 20 blankets at a shelter',
    async run({ state }) {
      const first = (await state()).shelters[0];
      const s = await api.externalDonation(first.id, { item: 'blanket', quantity: 20, requestId: newRequestId() });
      return join(
        t('Another relief group delivered 20 blankets straight to {shelter}.', { shelter: first.name }), moves(s),
        t('Volunteers already on a job keep their directions unless their shelter no longer needs the bundle.'));
    },
  },
  {
    title: 'A volunteer cancels halfway',
    async run({ memo, state }) {
      const id = memo.bundle;
      const who = memo.volunteer;
      if (!id || !who) return t('Skipped: nobody holds a claim.');
      await api.pickup(id, { volunteerId: who });
      const after = await api.release(id, { volunteerId: who });
      const s = await state();
      return join(
        t('{name} picked up {id}, then had to turn back.', { name: vol(s, who), id }),
        after.shelterId
          ? t('The bundle returns to its pick-up point and is open again for {shelter}.', { shelter: names(s)(after.shelterId) })
          : t('The bundle returns to its pick-up point as a spare, because every shelter is covered.'),
        t('Unclaimed pick-ups also expire on their own after 15 minutes.'));
    },
  },
  {
    title: 'Cold snap: tonight drops to 3 °C',
    async run() {
      const s = await api.setForecast({ minTempC: 3 });
      return join(
        t('Below 5 °C everyone needs two of each item, so need doubles and the plan rebalances.'), moves(s),
        t('{n} items are now short: the coordinator knows exactly what to ask donors for.', { n: impact(s).short }));
    },
  },
  {
    title: 'A shelter checks in, in Hinglish',
    async run({ state }) {
      const text = 'aaj raat 18 log hain, 5 bacche aur 3 buzurg, sab footpath pe so rahe';
      const at = (await state()).shelters.at(-1)!;
      const p = await api.parseCheckin(at.id, { text });
      const s = await api.updateHeadcount(at.id, { people: p.people, kind: p.kind, requestId: newRequestId() });
      const understood = lang() === 'hi' ? translateEngine(p.summary) : p.summary;
      return join(
        t('The caretaker at {shelter} typed: “{text}”.', { shelter: at.name, text }),
        p.source === 'bedrock' ? t('Claude on Amazon Bedrock understood: {summary}', { summary: understood }) : t('The built-in reader (Bedrock is not connected) understood: {summary}', { summary: understood }),
        t('After a one-tap confirm the plan updates.'), moves(s), t('The allocation itself never depends on AI.'));
    },
  },
  {
    title: 'Delivered, and the donor can see it',
    async run({ state }) {
      const s = await state();
      const v = s.volunteers.find((x) => x.id === 'vol-sana') ?? s.volunteers[0];
      const points = new Map(s.points.map((p) => [p.id, p]));
      const open = s.bundles.filter((b) => b.status === 'available' && b.shelterId)
        .sort((a, b) => distanceKm(v, points.get(a.pointId)!) - distanceKm(v, points.get(b.pointId)!));
      const b: Bundle | undefined = open[0];
      if (!b) return t('No open bundle left to deliver.');
      await api.claim(b.id, { volunteerId: v.id, requestId: newRequestId() });
      await api.pickup(b.id, { volunteerId: v.id });
      await api.deliver(b.id, { volunteerId: v.id, requestId: newRequestId() });
      const after = await state();
      return join(
        t('{name} claimed the closest bundle ({id}), picked it up and delivered {qty} {item} to {shelter}.', { name: v.name, id: b.id, qty: b.quantity, item: t(b.item + 's'), shelter: names(after)(b.shelterId) }),
        t('{n} people already have their blankets.', { n: impact(after).warmNow }),
        t('Every bundle has a QR label: scanning {id} shows the donor its whole journey.', { id: b.id }));
    },
  },
];

/** Seconds each step stays on screen in the automatic 60-second demo. */
const DWELL_MS = 8000;

export function StoryMode({ onClose, autoplay = false }: { onClose: () => void; autoplay?: boolean }) {
  const { t } = useT();
  const [step, setStep] = useState(-1);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [memo] = useState<Record<string, string>>({});
  const [paused, setPaused] = useState(false);
  const [doneAt, setDoneAt] = useState(0);

  // Judge mode: start at once and move on by itself, about 60 seconds end to end.
  useEffect(() => {
    if (!autoplay || paused || busy || step >= STEPS.length - 1) return;
    const timer = setTimeout(next, step < 0 ? 300 : DWELL_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoplay, paused, busy, step]);

  async function next() {
    const i = step + 1;
    if (i >= STEPS.length) return onClose();
    setBusy(true);
    setStep(i);
    setText('…');
    try {
      setText(await STEPS[i].run({ state: () => api.getState(), memo }));
    } catch (e) {
      setText(t('That step failed: {error}', { error: t(friendly(e)) }));
    } finally {
      setBusy(false);
      setDoneAt(Date.now());
    }
  }

  const title = step < 0 ? t('Story mode: a cold night') : t(STEPS[step].title);
  const last = step === STEPS.length - 1;
  return (
    <div className="story" role="region" aria-label={t('Story mode')}>
      <div className="story-progress">
        {STEPS.map((_, i) => (
          <span key={i} className={i <= step ? 'on' : ''} />
        ))}
      </div>
      <div className="story-body">
        <div className="eyebrow">
          {autoplay && `${t('60-second demo')} · `}
          {step < 0 ? t('Ready') : t('Step {n} of {total}', { n: step + 1, total: STEPS.length })}
        </div>
        <div className="story-title">{title}</div>
        <div className="story-text">{text || t('Play the whole scenario step by step. Each step really calls the backend.')}</div>
        {autoplay && !paused && !busy && step >= 0 && !last && (
          <div className="story-timer" key={doneAt} style={{ animationDuration: `${DWELL_MS}ms` }} />
        )}
      </div>
      <div className="story-actions">
        {autoplay && !last && (
          <button className="btn ghost small" onClick={() => setPaused(!paused)}>
            {paused ? '▶ ' + t('Resume') : '❚❚ ' + t('Pause')}
          </button>
        )}
        {autoplay && last && !busy && (
          <a className="btn" href="#/impact" onClick={onClose}>
            {t('See the impact')} →
          </a>
        )}
        <button className="btn big" disabled={busy} onClick={next}>
          {busy ? t('Working…') : step < 0 ? `▶ ${t('Start (resets your demo)')}` : last ? t('Finish') : t('Next: {title}', { title: t(STEPS[step + 1].title) })}
        </button>
        <button className="btn ghost small" onClick={onClose}>
          {t('Exit')}
        </button>
      </div>
    </div>
  );
}
