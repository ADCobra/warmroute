import type { State } from '../../../shared/contract';
import { VolunteerPhone } from '../components/VolunteerPhone';
import { useT } from '../i18n';

/** Volunteer screen with a persona switcher (no login for the demo). */
export function VolunteerView({ state, volunteerId }: { state: State; volunteerId?: string }) {
  const { t } = useT();
  const id = volunteerId && state.volunteers.some((v) => v.id === volunteerId) ? volunteerId : state.volunteers[0]?.id;
  return (
    <div className="volunteer-view">
      <h1 className="sr-only">{t('Volunteer')}</h1>
      <div className="persona">
        <span className="muted small">{t('Demo persona:')}</span>
        {state.volunteers.filter((v) => !v.left).map((v) => (
          <a key={v.id} href={`#/volunteer/${v.id}`} className={`persona-btn ${v.id === id ? 'on' : ''}`} aria-current={v.id === id ? 'true' : undefined}>
            {v.name}
          </a>
        ))}
      </div>
      {id && <VolunteerPhone key={id} state={state} volunteerId={id} tour />}
      <p className="muted small center">
        {t('Tip: open this page in two browser windows with different personas. They share live data.')}
      </p>
    </div>
  );
}
