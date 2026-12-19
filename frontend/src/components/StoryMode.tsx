import { useState } from 'react';
import { ClaimConflictError, type Bundle, type State } from '../../../shared/contract';
import { distanceKm } from '../../../shared/engine/allocate';
import { api, newRequestId } from '../api';
import { impact } from '../impact';

/**
 * "A cold night in Ranchi": plays the whole scenario one step at a time, against the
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

const names = (s: State) => (id?: string) => s.shelters.find((x) => x.id === id)?.name ?? 'no shelter';
const vol = (s: State, id?: string) => s.volunteers.find((v) => v.id === id)?.name ?? id ?? '';

function moves(s: State) {
  const name = names(s);
  const p = s.lastPlan;
  if (!p || p.moved.length === 0) return 'No bundle had to move.';
  return `WarmRoute moved only ${p.moved.length} bundle${p.moved.length === 1 ? '' : 's'} (` +
    p.moved.map((m) => `${m.bundleId}: ${name(m.from)} → ${name(m.to)}`).join('; ') +
    `) and left ${p.kept} untouched.`;
}

const STEPS: Step[] = [
  {
    title: 'A cold night in Ranchi',
    async run() {
      await api.resetDemo();
      const s = await api.setForecast({ minTempC: 8 });
      const need = s.statuses.filter((x) => x.item === 'blanket').reduce((n, x) => n + x.need, 0);
      const have = s.bundles.filter((b) => b.item === 'blanket').reduce((n, b) => n + b.quantity, 0);
      const i = impact(s);
      return `Three shelters need ${need} blankets tonight; volunteers collected ${have}. WarmRoute shares them fairly: ` +
        `the lowest coverage gets the next bundle, and children, older people and people sleeping outdoors break ties. ` +
        `${i.planned} of ${i.people} people get a blanket tonight. Open "Why each bundle goes where it goes" for the reasons.`;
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
      const loser = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
      const won = [a, b][winner];
      memo.bundle = target.id;
      memo.volunteer = won?.id ?? '';
      const alt = loser?.reason instanceof ClaimConflictError ? loser.reason.conflict.alternativeBundleId : undefined;
      return `${a.name} and ${b.name} both tried to claim ${target.id}. Exactly one conditional write succeeded: ` +
        `${won?.name ?? 'nobody'} got it. ${[a, b][1 - winner]?.name ?? ''} was told instantly and offered ${alt ?? 'another bundle'} instead. ` +
        `No double claim. (Open "Under the hood" to see the rejected write.)`;
    },
  },
  {
    title: 'Another group drops 20 blankets at Station Road',
    async run() {
      const s = await api.externalDonation('sh-a', { item: 'blanket', quantity: 20, requestId: newRequestId() });
      return `Another relief group delivered 20 blankets straight to Station Road Night Shelter. ${moves(s)} ` +
        `Volunteers already on a job keep their directions unless their shelter no longer needs the bundle.`;
    },
  },
  {
    title: 'A volunteer cancels halfway',
    async run({ memo, state }) {
      const id = memo.bundle;
      const who = memo.volunteer;
      if (!id || !who) return 'Skipped: nobody holds a claim.';
      await api.pickup(id, { volunteerId: who });
      const after = await api.release(id, { volunteerId: who });
      const s = await state();
      return `${vol(s, who)} picked up ${id}, then had to turn back. The bundle returns to its pick-up point and is open ` +
        `again for ${names(s)(after.shelterId)}. Unclaimed pick-ups also expire on their own after 15 minutes ` +
        `(an EventBridge rule sweeps every minute).`;
    },
  },
  {
    title: 'Cold snap: tonight drops to 3 °C',
    async run() {
      const s = await api.setForecast({ minTempC: 3 });
      const i = impact(s);
      return `Below 5 °C everyone needs two of each item, so need doubles and the plan rebalances. ` +
        `${moves(s)} ${i.short} items are now short: the coordinator knows exactly what to ask donors for.`;
    },
  },
  {
    title: 'A shelter checks in, in Hinglish',
    async run() {
      const text = 'aaj raat 18 log hain, 5 bacche aur 3 buzurg, sab footpath pe so rahe';
      const p = await api.parseCheckin('sh-c', { text });
      const s = await api.updateHeadcount('sh-c', { people: p.people, kind: p.kind, requestId: newRequestId() });
      return `The Lalpur caretaker typed: "${text}". ${p.source === 'bedrock' ? 'Claude on Amazon Bedrock' : 'The built-in reader (Bedrock not connected)'} ` +
        `understood: ${p.summary} After a one-tap confirm the plan updates. ${moves(s)} The allocation itself never depends on AI.`;
    },
  },
  {
    title: 'Delivered, and the donor can see it',
    async run({ state }) {
      const s = await state();
      const v = s.volunteers.find((x) => x.id === 'vol-sana') ?? s.volunteers[2];
      const points = new Map(s.points.map((p) => [p.id, p]));
      const open = s.bundles.filter((b) => b.status === 'available' && b.shelterId)
        .sort((a, b) => distanceKm(v, points.get(a.pointId)!) - distanceKm(v, points.get(b.pointId)!));
      const b: Bundle | undefined = open[0];
      if (!b) return 'No open bundle left to deliver.';
      await api.claim(b.id, { volunteerId: v.id, requestId: newRequestId() });
      await api.pickup(b.id, { volunteerId: v.id });
      await api.deliver(b.id, { volunteerId: v.id, requestId: newRequestId() });
      const after = await state();
      const i = impact(after);
      return `${v.name} claimed the closest bundle (${b.id}), picked it up and delivered ${b.quantity} ${b.item}s to ` +
        `${names(after)(b.shelterId)}. ${i.warmNow} people already have their blankets. Every bundle has a QR label: ` +
        `scanning ${b.id} shows the donor its whole journey (open "QR labels" in the top bar).`;
    },
  },
];

export function StoryMode({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(-1);
  const [text, setText] = useState('Play the whole scenario step by step. Each step really calls the backend.');
  const [busy, setBusy] = useState(false);
  const [memo] = useState<Record<string, string>>({});

  async function next() {
    const i = step + 1;
    if (i >= STEPS.length) return onClose();
    setBusy(true);
    setStep(i);
    setText('…');
    try {
      setText(await STEPS[i].run({ state: () => api.getState(), memo }));
    } catch (e) {
      setText('That step failed: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }

  const title = step < 0 ? 'Story mode: a cold night in Ranchi' : STEPS[step].title;
  const last = step === STEPS.length - 1;
  return (
    <div className="story" role="region" aria-label="Story mode">
      <div className="story-progress">
        {STEPS.map((_, i) => (
          <span key={i} className={i <= step ? 'on' : ''} />
        ))}
      </div>
      <div className="story-body">
        <div className="eyebrow">{step < 0 ? 'Ready' : `Step ${step + 1} of ${STEPS.length}`}</div>
        <div className="story-title">{title}</div>
        <div className="story-text">{text}</div>
      </div>
      <div className="story-actions">
        <button className="btn big" disabled={busy} onClick={next}>
          {busy ? 'Working…' : step < 0 ? '▶ Start (resets your demo)' : last ? 'Finish' : `Next: ${STEPS[step + 1].title}`}
        </button>
        <button className="btn ghost small" onClick={onClose}>
          Exit
        </button>
      </div>
    </div>
  );
}
