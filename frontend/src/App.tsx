import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { backendLabel, usingMock } from './api';
import { useRoute, useWarmRoute } from './useWarmRoute';
import { Coordinator } from './views/Coordinator';
import { VolunteerView } from './views/VolunteerView';
import { HomeView } from './views/HomeView';
import { newSandbox, sandbox } from './sandbox';
import { setLang, useT } from './i18n';
import { useIdentity } from './identity';
import { Safe } from './components/Safe';
import { Snow } from './components/Snow';
import { setMode, setSnow, useMode, useSnow } from './mode';
import { setLowData, useLowData } from './lowData';
import { MORE_GROUPS, MORE_PAGES, renderMorePage } from './views/morePages';

// Downloaded when first opened, so a volunteer's phone never fetches the rest.
const RaceView = lazy(() => import('./views/RaceView').then((m) => ({ default: m.RaceView })));
const BundleView = lazy(() => import('./views/BundleView').then((m) => ({ default: m.BundleView })));
const LabelsView = lazy(() => import('./views/LabelsView').then((m) => ({ default: m.LabelsView })));
const ImpactView = lazy(() => import('./views/ImpactView').then((m) => ({ default: m.ImpactView })));
const JudgeView = lazy(() => import('./views/JudgeView').then((m) => ({ default: m.JudgeView })));
const StoryMode = lazy(() => import('./components/StoryMode').then((m) => ({ default: m.StoryMode })));
const Assistant = lazy(() => import('./components/Assistant').then((m) => ({ default: m.Assistant })));
const UnderTheHood = lazy(() => import('./components/UnderTheHood').then((m) => ({ default: m.UnderTheHood })));

const TITLES: Record<string, string> = { coordinator: 'Coordinator', volunteer: 'Volunteer', impact: 'Impact', race: 'Race demo', labels: 'QR labels', start: '60-second demo', b: 'Follow one bundle' };

export function App() {
  const route = useRoute();
  const { state, error, offline } = useWarmRoute();
  const { t, lang } = useT();
  const who = useIdentity();
  const page = route[0] ?? '';
  const [story, setStory] = useState<false | 'manual' | 'auto'>(false);

  const [hood, setHood] = useState(false);
  const [chat, setChat] = useState(false);
  const chatButton = useRef<HTMLButtonElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const mode = useMode();
  const snow = useSnow();
  const simple = mode === 'simple';
  const lowData = useLowData();
  const main = useRef<HTMLElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const title = t(TITLES[page] ?? MORE_PAGES.find((m) => m.page === page)?.title ?? 'Every blanket counts');
  useEffect(() => {
    document.title = `${title} · WarmRoute`;
  }, [title]);
  // A new page: close the menu and move the keyboard and the screen reader to its start. Not on first load.
  const shown = useRef(page);
  useEffect(() => {
    setMoreOpen(false);
    if (shown.current === page) return;
    shown.current = page;
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [page]);
  const loading = <div className="loading" role="status">{t('Loading…')}</div>;

  return (
    <div className={`app ${story ? 'with-story' : ''} mode-${mode}`}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); main.current?.focus(); }}>{t('Skip to the page')}</a>
      <Snow enabled={snow && !lowData} />
      <header className="topbar">
        <a href="#/" className="brand">
          <span className="logo" aria-hidden>
            <svg viewBox="0 0 32 32" width="26" height="26">
              <rect width="32" height="32" rx="8" fill="#0f1a33" />
              <path d="M8 20c3-6 13-6 16 0" stroke="#f08c2e" strokeWidth="3" fill="none" strokeLinecap="round" />
              <circle cx="16" cy="12" r="3" fill="#ffffff" />
            </svg>
          </span>
          <span>
            <b>WarmRoute</b>
            <span className="tagline">{t('Every blanket counts')}</span>
          </span>
        </a>
        <nav aria-label={t('Main')}>
          <a href="#/" className={page === '' ? 'on' : ''} aria-current={page === '' ? 'page' : undefined}>
            {t('Home')}
          </a>
          <a href="#/coordinator" className={page === 'coordinator' ? 'on' : ''} aria-current={page === 'coordinator' ? 'page' : undefined}>
            {t('Coordinator')}
          </a>
          <a href="#/volunteer" className={page === 'volunteer' ? 'on' : ''} aria-current={page === 'volunteer' ? 'page' : undefined}>
            {t('Volunteer')}
          </a>
          <a href="#/impact" className={page === 'impact' ? 'on' : ''} aria-current={page === 'impact' ? 'page' : undefined}>
            {t('Impact')}
          </a>
          <span
            className="more"
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || !moreOpen) return;
              setMoreOpen(false);
              moreButton.current?.focus();
            }}
            onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && e.relatedTarget && setMoreOpen(false)}
          >
            <button
              ref={moreButton}
              className={MORE_PAGES.some((m) => m.page === page) || page === 'start' || page === 'race' || page === 'labels' || page === 'b' ? 'on' : ''}
              onClick={() => setMoreOpen(!moreOpen)}
              aria-expanded={moreOpen}
              aria-controls="more-menu"
            >
              {t('More')} <span aria-hidden>▾</span>
            </button>
            {moreOpen && (
              <div className="more-menu card" id="more-menu" onClick={(e) => (e.target as HTMLElement).closest('a') && setMoreOpen(false)}>
                {MORE_GROUPS.map((g, i) => (
                  <div key={g.title} className="more-group">
                    <b className="mono-label">{t(g.title)}</b>
                    {g.pages.map((m) => (
                      <a key={m.page} href={`#/${m.page}`} aria-current={m.page === page ? 'page' : undefined}>
                        <i aria-hidden>{m.icon}</i> {t(m.title)}
                        <span>{t(m.blurb)}</span>
                      </a>
                    ))}
                    {i === 2 && (
                      <>
                        <a href="#/start"><i aria-hidden>▶️</i> {t('60-second demo')}<span>{t('The problem on one screen, then the demo plays by itself.')}</span></a>
                        <a href="#/race"><i aria-hidden>⚡</i> {t('Race demo')}<span>{t('Two volunteers tap at once, then 100.')}</span></a>
                      </>
                    )}
                    {i === 1 && <a href="#/labels"><i aria-hidden>🏷️</i> {t('QR labels')}<span>{t('Print a label for every bundle.')}</span></a>}
                  </div>
                ))}
              </div>
            )}
          </span>
        </nav>
        <div className="top-actions">
          <div className="mode-switch" role="group" aria-label={t('View')}>
            <button aria-pressed={simple} className={simple ? 'on' : ''} onClick={() => setMode('simple')} title={t('A guided view with the advanced panels folded away')}>
              {t('Simple')}
            </button>
            <button aria-pressed={!simple} className={!simple ? 'on' : ''} onClick={() => setMode('expert')} title={t('Every panel and tool at once')}>
              {t('Expert')}
            </button>
          </div>
          <button
            className="btn small"
            onClick={() => {
              window.location.hash = '#/coordinator';
              setStory('manual');
            }}
          >
            {t('▶ Story mode')}
          </button>
          <button
            className="btn small ghost lang-toggle"
            onClick={() => setLang(lang === 'hi' ? 'en' : 'hi')}
            title={lang === 'hi' ? 'Switch to English' : 'हिंदी में देखें'}
            lang={lang === 'hi' ? 'en' : 'hi'}
          >
            {lang === 'hi' ? 'English' : 'हिंदी'}
          </button>
          <button className={`btn small ghost ${lowData ? 'on' : ''}`} onClick={() => setLowData(!lowData)} aria-pressed={lowData} title={t('For slow or costly internet: no map, photos or snow')}>
            {t('Save data')}
          </button>
          {!lowData && (
            <button className="btn small ghost" onClick={() => setSnow(!snow)} title={t('Falling snow on or off')} aria-label={t('Falling snow')} aria-pressed={snow}>
              {snow ? '❄' : '☀'}
            </button>
          )}
          {!simple && (
            <>
              <button className={`btn small ghost ${hood ? 'on' : ''}`} onClick={() => setHood(!hood)}>
                {t('Under the hood')}
              </button>
              <span className={`backend ${usingMock ? 'mock' : 'aws'}`} title="Where data comes from">
                {t(backendLabel)}
              </span>
              <span className="sandbox" title="Your private copy of the demo. Share the URL to share it.">
                {t('demo')} <code>{sandbox}</code>{' '}
                <button className="linkish" onClick={newSandbox}>
                  {t('new')}
                </button>
              </span>
            </>
          )}
        </div>
      </header>

      <main id="main" ref={main} tabIndex={-1} aria-label={title}>
        {lowData && page !== '' && (
          <p className="low-note">{t('Saving data: no map, photos or snow.')} <a className="link" href={`./lite.html?demo=${sandbox}`}>{t('Open the lightest volunteer page')}</a></p>
        )}
        {offline && (
          <div className="alert offline-banner" role="status">
            {t('Offline: showing the last plan this device saw. Volunteer taps are saved and sent when the connection is back.')}
          </div>
        )}
        {error && !offline && <div className="alert" role="alert">{t("Can't reach the backend: {error}", { error })}</div>}
        <Safe key={page}>
        <Suspense fallback={loading}>
        {page === '' ? (
          <HomeView
            onStory={() => {
              window.location.hash = '#/coordinator';
              setStory('manual');
            }}
            onChat={() => setChat(true)}
            onHood={() => {
              setMode('expert');
              window.location.hash = '#/coordinator';
              setHood(true);
            }}
          />
        ) : !state ? (
          loading
        ) : page === 'volunteer' ? (
          <VolunteerView state={state} volunteerId={route[1]} />
        ) : page === 'race' ? (
          <RaceView state={state} />
        ) : page === 'start' ? (
          <JudgeView
            state={state}
            onStartDemo={() => {
              window.location.hash = '#/coordinator';
              setStory('auto');
            }}
          />
        ) : page === 'impact' ? (
          <ImpactView state={state} />
        ) : page === 'labels' ? (
          <LabelsView state={state} />
        ) : page === 'b' ? (
          <BundleView key={route[1]} state={state} bundleId={route[1]} />
        ) : MORE_PAGES.some((m) => m.page === page) ? (
          renderMorePage(page, state, loading)
        ) : (
          <Coordinator state={state} />
        )}
        </Suspense>
        </Safe>
      </main>
      {!story && !chat && (
        <button ref={chatButton} className="asker-open" onClick={() => setChat(true)} aria-haspopup="dialog">
          <span aria-hidden>💬</span> {t('Ask')}
        </button>
      )}
      <Suspense>
        {chat && !story && <Safe key={`${who.tenant}|${who.role}`}><Assistant state={state} onClose={() => { setChat(false); requestAnimationFrame(() => chatButton.current?.focus()); }} /></Safe>}
        {story && <StoryMode key={story} autoplay={story === 'auto'} onClose={() => setStory(false)} />}
        {hood && <UnderTheHood onClose={() => setHood(false)} />}
      </Suspense>
    </div>
  );
}
