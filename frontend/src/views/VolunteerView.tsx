import type { State } from '../../../shared/contract';
import { VolunteerPhone } from '../components/VolunteerPhone';

/** Volunteer screen with a persona switcher (no login for the demo). */
export function VolunteerView({ state, volunteerId }: { state: State; volunteerId?: string }) {
  const id = volunteerId && state.volunteers.some((v) => v.id === volunteerId) ? volunteerId : state.volunteers[0]?.id;
  return (
    <div className="volunteer-view">
      <div className="persona">
        <span className="muted small">Demo persona:</span>
        {state.volunteers.map((v) => (
          <a key={v.id} href={`#/volunteer/${v.id}`} className={`persona-btn ${v.id === id ? 'on' : ''}`}>
            {v.name}
          </a>
        ))}
      </div>
      {id && <VolunteerPhone key={id} state={state} volunteerId={id} />}
      <p className="muted small center">
        Tip: open this page in two browser windows with different personas. They share live data.
      </p>
    </div>
  );
}
