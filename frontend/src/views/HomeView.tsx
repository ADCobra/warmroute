import { useRef } from 'react';
import { ProcessFlow } from '../components/ProcessFlow';
import { setLang, useT } from '../i18n';
import { isLowData, setLowData } from '../lowData';
import { newSandbox, sandbox } from '../sandbox';

type Feature = { icon: string; title: string; text: string } & ({ href: string } | { act: 'chat' | 'story' | 'lang' | 'hood' | 'fresh' | 'data' });

/** Everything a visitor can use, grouped by who it helps. A new feature belongs in this list too. */
const GROUPS: { title: string; text: string; features: Feature[] }[] = [
  {
    title: 'Plan the night', text: 'For the coordinator who decides where things go.',
    features: [
      { icon: '🗺️', title: '3D city map', text: 'See every shelter, what it needs and what is on the way.', href: '#/coordinator' },
      { icon: '⚖️', title: 'Fair plan with reasons', text: 'Each bundle gets a shelter, and you can read why.', href: '#/coordinator' },
      { icon: '🌙', title: 'AI-written night plan', text: 'A few clear steps in English and Hindi. You approve or reject it.', href: '#/nightplan' },
      { icon: '❄️', title: 'Re-plan when it gets colder', text: 'Press Cold snap and watch only the needed bundles move.', href: '#/coordinator' },
      { icon: '🎁', title: 'Record other donations', text: 'Add blankets another group brought, and the plan adjusts.', href: '#/coordinator' },
      { icon: '📝', title: 'Check in by message', text: 'Type “30 log, 6 bacche” and it becomes a headcount.', href: '#/coordinator' },
      { icon: '🔔', title: 'Low-stock alerts', text: 'Get warned when a shelter has under half of what it needs.', href: '#/coordinator' },
    ],
  },
  {
    title: 'Collect and deliver', text: 'For volunteers with a phone.',
    features: [
      { icon: '📱', title: 'Volunteer phone', text: 'Claim, pick up and deliver the closest bundles.', href: '#/volunteer' },
      { icon: '⚡', title: 'No double pick-ups', text: 'Let 100 people tap at once. Exactly one wins.', href: '#/race' },
      { icon: '📶', title: 'Works offline', text: 'Taps without signal are saved and sent later.', href: '#/volunteer' },
      { icon: '🏷️', title: 'QR labels', text: 'Print a label for every bundle and scan it on the way.', href: '#/labels' },
      { icon: '🛵', title: 'One trip, many stops', text: 'Routes that fit the vehicle, the volunteer’s hours and opening times.', href: '#/routes' },
      { icon: '🛣️', title: 'Road routes', text: 'Distance and driving time to each shelter.', href: '#/volunteer' },
      { icon: '📷', title: 'Photo as proof', text: 'Add a photo after a delivery.', href: '#/volunteer' },
      { icon: '🔎', title: 'Follow one bundle', text: 'Donors scan the label and see where their gift went.', href: '#/b/B1' },
    ],
  },
  {
    title: 'See results and plan ahead', text: 'For anyone asking “is it working?”',
    features: [
      { icon: '📊', title: 'Impact', text: 'People kept warm, and how fair the plan is.', href: '#/impact' },
      { icon: '🎲', title: 'What if…', text: 'Try a colder night or more donations on a copy.', href: '#/whatif' },
      { icon: '📈', title: 'Demand forecast', text: 'How many people will probably come tonight.', href: '#/insights' },
      { icon: '⏪', title: 'Rewind the night', text: 'Go back to any moment and see what happened.', href: '#/rewind' },
    ],
  },
  {
    title: 'Include everyone', text: 'For shelters without smartphones, other cities and other languages.',
    features: [
      { icon: '💬', title: 'WhatsApp check-in', text: 'A caretaker sends a message; a coordinator confirms it.', href: '#/integrations' },
      { icon: '☎️', title: 'Phone keypad check-in', text: 'Any phone works. Just press the numbers.', href: '#/integrations' },
      { icon: '🌍', title: 'Open data', text: 'Relief offices can download tonight’s need, with no names.', href: '#/integrations' },
      { icon: '🏙️', title: 'Cities and roles', text: 'Switch city, or look as a volunteer, shelter or viewer.', href: '#/platform' },
      { icon: '🤖', title: 'Ask a question', text: 'A chat helper that knows tonight’s numbers and how the app works.', act: 'chat' },
      { icon: '🗣️', title: 'Hindi and English', text: 'Change the language of the whole app.', act: 'lang' },
      { icon: '🪶', title: 'Slow internet', text: 'A volunteer page that opens on 2G, with no map or photos.', href: `./lite.html?demo=${sandbox}` },
      { icon: '📉', title: 'Save data mode', text: 'Turn off the map, photos and snow everywhere.', act: 'data' },
      { icon: '♿', title: 'Keyboard and screen reader', text: 'Every page is checked in both languages, on a computer and a phone.', href: '#/volunteer' },
      { icon: '🧩', title: 'Connect another system', text: 'Webhooks and a ready-made client for partner NGOs.', href: '#/developers' },
    ],
  },
  {
    title: 'Trust it', text: 'For judges and engineers who want to look inside.',
    features: [
      { icon: '🔒', title: 'Privacy first', text: 'People are counted, never named. Volunteers can be erased.', href: '#/privacy' },
      { icon: '📋', title: 'AI record', text: 'See what AI wrote or read, and what a person decided.', href: '#/nightplan' },
      { icon: '🛡️', title: 'Reliability', text: 'Break things on purpose and check the proof.', href: '#/ops' },
      { icon: '🟢', title: 'Service status', text: 'Is everything working right now?', href: '#/status' },
      { icon: '🪙', title: 'What it costs', text: 'What this city costs this month, and the bill at three sizes.', href: '#/costs' },
      { icon: '🎚️', title: 'Flags and experiments', text: 'Try a new planner on some hours, and switch features off.', href: '#/experiments' },
      { icon: '🔧', title: 'Under the hood', text: 'See what the backend did for each tap.', act: 'hood' },
      { icon: '▶️', title: 'Story mode', text: 'The whole cold night, step by step.', act: 'story' },
      { icon: '🧪', title: 'Your own copy', text: 'Nobody else changes your demo. Start a fresh one here.', act: 'fresh' },
    ],
  },
];

/** The first screen: what WarmRoute is, how it works in one picture, and everything it can do. */
export function HomeView({ onStory, onHood, onChat }: { onStory: () => void; onChat: () => void; onHood: () => void }) {
  const { t, lang } = useT();
  const features = useRef<HTMLElement>(null);
  const act = { chat: onChat, story: onStory, hood: onHood, fresh: newSandbox, data: () => setLowData(!isLowData()), lang: () => setLang(lang === 'hi' ? 'en' : 'hi') };
  return (
    <div className="page judge home">
      <header className="judge-hero">
        <div className="display-title" role="img" aria-label="WarmRoute">
          <span className="snow-title">WARM</span>
          <span className="snow-title">ROUTE</span>
        </div>
        <h1>{t('Gets donated blankets to the people who need them most tonight.')}</h1>
        <p className="lead">{t('Groups donate, WarmRoute plans fairly, volunteers deliver, and everyone sees the result.')}</p>
        <div className="judge-cta">
          <a className="btn big" href="#/start">▶ {t('Watch the 60-second demo')}</a>
          <button className="btn big ghost" onClick={() => features.current?.scrollIntoView({ behavior: 'smooth' })}>{t('See everything it can do')} ↓</button>
        </div>
      </header>

      <section>
        <h2 className="section-title">{t('How it works')}</h2>
        <p className="muted home-sub">{t('Follow the numbers. Tap any box to open that part.')}</p>
        <ProcessFlow />
      </section>

      <section ref={features} className="home-features">
        <h2 className="section-title">{t('Everything you can do')}</h2>
        {GROUPS.map((g) => (
          <section key={g.title} className="home-group">
            <h3>{t(g.title)}</h3>
            <p className="muted home-sub">{t(g.text)}</p>
            <div className="home-grid">
              {g.features.map((f) => {
                const body = (
                  <>
                    <span className="home-icon" aria-hidden>{f.icon}</span>
                    <span><b>{t(f.title)}</b><span className="muted small">{t(f.text)}</span></span>
                  </>
                );
                return 'href' in f
                  ? <a key={f.title} className="card home-feature" href={f.href}>{body}</a>
                  : <button key={f.title} className="card home-feature" onClick={act[f.act]}>{body}</button>;
              })}
            </div>
          </section>
        ))}
      </section>
    </div>
  );
}
