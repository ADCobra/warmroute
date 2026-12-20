import { useT } from '../i18n';

/*
 * The whole process as one flowchart, from a donation to the people it keeps warm. It is drawn as SVG
 * twice from the same steps: three rows on a wide screen, one column on a phone. Each box opens the page
 * where that step happens, and the orange chips name the AWS services doing the work.
 */
interface Step { icon: string; title: string; text: string; aws: string[]; href: string }
const STEPS = {
  in: { icon: '🎁', title: 'Donations and check-ins', text: 'Groups give items. Shelters say how many came; names are hidden first.', aws: ['SQS', 'Bedrock', 'KMS'], href: '#/integrations' },
  stock: { icon: '📦', title: 'Count stock and need', text: 'Stock is compared with tonight’s need. Colder nights need more.', aws: ['DynamoDB', 'EventBridge'], href: '#/coordinator' },
  plan: { icon: '🧭', title: 'Make a fair plan', text: 'Each bundle gets a shelter, with a reason. AI drafts the night plan, a person approves it.', aws: ['Streams', 'Lambda', 'Bedrock'], href: '#/coordinator' },
  claim: { icon: '✋', title: 'A volunteer taps Claim', text: 'They see the closest bundles and pick one on their phone.', aws: ['API Gateway', 'Lambda'], href: '#/volunteer' },
  pickup: { icon: '🚲', title: 'Pick up', text: 'Scan the QR label, then follow one route with several stops.', aws: ['Location Service'], href: '#/routes' },
  deliver: { icon: '✅', title: 'Deliver', text: 'Scan again at the shelter and add a photo as proof.', aws: ['S3', 'DynamoDB'], href: '#/volunteer' },
  change: { icon: '🔔', title: 'Something changes?', text: 'Low stock, a colder night or a cancelled claim: alert and re-plan.', aws: ['SNS', 'EventBridge'], href: '#/coordinator' },
  impact: { icon: '📊', title: 'See the impact', text: 'Every screen updates at once: people kept warm, fairness, gaps.', aws: ['WebSocket API'], href: '#/impact' },
  share: { icon: '🌍', title: 'Donors and the city see it', text: 'Donors follow their bundle. Cities get open totals, and NGOs get webhooks.', aws: ['CloudFront', 'SQS'], href: '#/b/B1' },
} satisfies Record<string, Step>;
/** Not a step: these hold from the first donation to the last delivery. */
const ALWAYS = [
  { icon: '🔒', title: 'Privacy', text: 'Messages are masked, and what must be kept is locked.', aws: ['KMS'], href: '#/privacy' },
  { icon: '♿', title: 'For everyone', text: 'Two languages, screen readers, and a light page for 2G.', aws: [], href: '#/volunteer' },
  { icon: '🎚️', title: 'Safe changes', text: 'New features have a switch, and bad changes roll back.', aws: ['AppConfig'], href: '#/experiments' },
  { icon: '🪙', title: 'Watched costs', text: 'Each city’s cost is tracked. Timed jobs slow down after winter.', aws: ['CloudWatch Logs'], href: '#/costs' },
];
type Id = keyof typeof STEPS;
const ORDER: Id[] = ['in', 'stock', 'plan', 'claim', 'pickup', 'deliver', 'impact', 'share'];

interface Layout {
  w: number; h: number; box: [number, number];
  at: Record<Id, [number, number]>;
  diamond: [number, number];
  arrows: string[]; loops: string[];
  notes: { text: string; x: number; y: number; w: number; end?: boolean }[];
}

const WIDE: Layout = {
  w: 1120, h: 590, box: [236, 154],
  at: { in: [8, 8], stock: [290, 8], plan: [572, 8], claim: [854, 8], pickup: [854, 428], deliver: [572, 428], impact: [290, 428], share: [8, 428], change: [572, 218] },
  diamond: [972, 295],
  arrows: ['M244 85H284', 'M526 85H566', 'M808 85H848', 'M972 162V228', 'M972 362V422', 'M854 505H814', 'M572 505H532', 'M290 505H250'],
  loops: ['M1062 295H1106V85H1096', 'M690 428V378', 'M690 218V168'],
  notes: [{ text: 'No: offered the next closest', x: 1008, y: 176, w: 92, end: true }, { text: 'Yes: yours for 15 minutes', x: 982, y: 372, w: 130 }],
};
const NARROW: Layout = (() => {
  const x = 42, bh = 138, step = 168;
  const y = (n: number) => 6 + n * step;
  const gap = 150; // room for the question
  const late = (n: number) => y(n) + gap;
  return {
    w: 360, h: late(8) + bh + 8, box: [276, bh],
    at: { in: [x, y(0)], stock: [x, y(1)], plan: [x, y(2)], claim: [x, y(3)], pickup: [x, late(4)], deliver: [x, late(5)], impact: [x, late(6)], share: [x, late(7)], change: [x, late(8)] },
    diamond: [180, y(3) + bh + 87],
    arrows: [...[0, 1, 2].map((n) => `M180 ${y(n) + bh}V${y(n + 1) - 6}`), `M180 ${y(3) + bh}V${y(3) + bh + 20}`, `M180 ${y(3) + bh + 154}V${late(4) - 6}`,
      ...[4, 5, 6].map((n) => `M180 ${late(n) + bh}V${late(n + 1) - 6}`)],
    loops: [`M270 ${y(3) + bh + 87}H344V${y(3) + 69}H324`, `M180 ${late(7) + bh}V${late(8) - 6}`, `M${x} ${late(8) + 69}H16V${y(2) + 69}H${x - 6}`],
    notes: [{ text: 'No: offered the next closest', x: 244, y: y(3) + bh + 8, w: 94, end: true }, { text: 'Yes: yours for 15 minutes', x: 22, y: y(3) + bh + 124, w: 108, end: true }],
  } satisfies Layout;
})();

function Chart({ l, name }: { l: Layout; name: string }) {
  const { t } = useT();
  const [bw, bh] = l.box;
  const [dx, dy] = l.diamond;
  return (
    <svg className={`flow flow-${name}`} viewBox={`0 0 ${l.w} ${l.h}`} role="group" aria-label={t('How a blanket reaches a person')}>
      <defs>
        {['go', 'back'].map((k) => (
          <marker key={k} id={`flow-${name}-${k}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0L10 5L0 10z" className={`flow-head ${k}`} />
          </marker>
        ))}
      </defs>
      {l.arrows.map((d) => <path key={d} d={d} className="flow-line" markerEnd={`url(#flow-${name}-go)`} />)}
      {l.loops.map((d) => <path key={d} d={d} className="flow-line back" markerEnd={`url(#flow-${name}-back)`} />)}
      {[...ORDER, 'change' as const].map((id) => {
        const s: Step = STEPS[id];
        const n = ORDER.indexOf(id) + 1;
        const [x, y] = l.at[id];
        return (
          <foreignObject key={id} x={x} y={y} width={bw} height={bh}>
            <a href={s.href} className={`flow-box ${id === 'change' ? 'change' : ''}`}>
              <b><span aria-hidden>{s.icon}</span> {n > 0 && `${n}. `}{t(s.title)}</b>
              <span className="flow-text">{t(s.text)}</span>
              <span className="flow-aws">{s.aws.map((a) => <i key={a}>{a}</i>)}</span>
            </a>
          </foreignObject>
        );
      })}
      <path d={`M${dx} ${dy - 67}L${dx + 90} ${dy}L${dx} ${dy + 67}L${dx - 90} ${dy}z`} className="flow-question" />
      <foreignObject x={dx - 60} y={dy - 36} width={120} height={72}>
        <div className="flow-ask"><b>{t('Still free?')}</b><span>{t('DynamoDB lets only one person win')}</span></div>
      </foreignObject>
      {l.notes.map((n) => (
        <foreignObject key={n.text} x={n.x} y={n.y} width={n.w} height={48}>
          <div className={`flow-note ${n.end ? 'end' : ''}`}>{t(n.text)}</div>
        </foreignObject>
      ))}
    </svg>
  );
}

export function ProcessFlow() {
  const { t } = useT();
  return (
    <div className="card snowy flow-card">
      <Chart l={WIDE} name="wide" />
      <Chart l={NARROW} name="narrow" />
      <div className="always">
        <b>{t('Always on, at every step')}</b>
        {ALWAYS.map((a) => (
          <a key={a.title} href={a.href}>
            <b><span aria-hidden>{a.icon}</span> {t(a.title)}</b>
            <span>{t(a.text)}</span>
            <span className="flow-aws">{a.aws.map((x) => <i key={x}>{x}</i>)}</span>
          </a>
        ))}
      </div>
      <div className="flow-legend">
        <span><i className="key go" />{t('The way of a blanket')}</span>
        <span><i className="key back" />{t('Going back when something changes')}</span>
        <span className="flow-aws"><i>AWS</i>{t('The AWS service doing the work')}</span>
      </div>
    </div>
  );
}
