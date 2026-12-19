import { backendLabel, usingMock } from './api';
import { useRoute, useWarmRoute } from './useWarmRoute';
import { Coordinator } from './views/Coordinator';
import { VolunteerView } from './views/VolunteerView';
import { RaceView } from './views/RaceView';

export function App() {
  const route = useRoute();
  const { state, error } = useWarmRoute();
  const page = route[0] ?? '';

  return (
    <div className="app">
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
        </nav>
        <span className={`backend ${usingMock ? 'mock' : 'aws'}`} title="Where data comes from">
          {backendLabel}
        </span>
      </header>

      <main>
        {error && <div className="alert">Can't reach the backend: {error}</div>}
        {!state ? (
          <div className="loading">Loading…</div>
        ) : page === 'volunteer' ? (
          <VolunteerView state={state} volunteerId={route[1]} />
        ) : page === 'race' ? (
          <RaceView state={state} />
        ) : (
          <Coordinator state={state} />
        )}
      </main>
    </div>
  );
}
