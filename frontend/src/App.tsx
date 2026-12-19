import { useState } from 'react';
import { backendLabel, usingMock } from './api';
import { useRoute, useWarmRoute } from './useWarmRoute';
import { Coordinator } from './views/Coordinator';
import { VolunteerView } from './views/VolunteerView';
import { RaceView } from './views/RaceView';
import { BundleView } from './views/BundleView';
import { LabelsView } from './views/LabelsView';
import { StoryMode } from './components/StoryMode';
import { UnderTheHood } from './components/UnderTheHood';
import { newSandbox, sandbox } from './sandbox';

export function App() {
  const route = useRoute();
  const { state, error } = useWarmRoute();
  const page = route[0] ?? '';
  const [story, setStory] = useState(false);
  const [hood, setHood] = useState(false);

  return (
    <div className={`app ${story ? 'with-story' : ''}`}>
      <header className="topbar">
        <a href="#/" className="brand">
          <span className="logo" aria-hidden>
            <svg viewBox="0 0 32 32" width="26" height="26">
              <rect width="32" height="32" rx="8" fill="#16263d" />
              <path d="M8 20c3-6 13-6 16 0" stroke="#ff8a3d" strokeWidth="3" fill="none" strokeLinecap="round" />
              <circle cx="16" cy="12" r="3" fill="#ffd166" />
            </svg>
          </span>
          <span>
            <b>WarmRoute</b>
            <span className="tagline">Every blanket counts</span>
          </span>
        </a>
        <nav>
          <a href="#/" className={page === '' ? 'on' : ''}>
            Coordinator
          </a>
          <a href="#/volunteer" className={page === 'volunteer' ? 'on' : ''}>
            Volunteer
          </a>
          <a href="#/race" className={page === 'race' ? 'on' : ''}>
            Race demo
          </a>
          <a href="#/labels" className={page === 'labels' || page === 'b' ? 'on' : ''}>
            QR labels
          </a>
        </nav>
        <div className="top-actions">
          <button
            className="btn small"
            onClick={() => {
              window.location.hash = '#/';
              setStory(true);
            }}
          >
            ▶ Story mode
          </button>
          <button className={`btn small ghost ${hood ? 'on' : ''}`} onClick={() => setHood(!hood)}>
            Under the hood
          </button>
          <span className={`backend ${usingMock ? 'mock' : 'aws'}`} title="Where data comes from">
            {backendLabel}
          </span>
          <span className="sandbox" title="Your private copy of the demo. Share the URL to share it.">
            demo <code>{sandbox}</code>{' '}
            <button className="linkish" onClick={newSandbox}>
              new
            </button>
          </span>
        </div>
      </header>

      <main>
        {error && <div className="alert">Can't reach the backend: {error}</div>}
        {!state ? (
          <div className="loading">Loading…</div>
        ) : page === 'volunteer' ? (
          <VolunteerView state={state} volunteerId={route[1]} />
        ) : page === 'race' ? (
          <RaceView state={state} />
        ) : page === 'labels' ? (
          <LabelsView state={state} />
        ) : page === 'b' ? (
          <BundleView key={route[1]} state={state} bundleId={route[1]} />
        ) : (
          <Coordinator state={state} />
        )}
      </main>
      {story && <StoryMode onClose={() => setStory(false)} />}
      {hood && <UnderTheHood onClose={() => setHood(false)} />}
    </div>
  );
}
