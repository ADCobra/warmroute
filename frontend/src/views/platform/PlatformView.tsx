import type { Role, State } from '../../../../shared/contract';
import { useT } from '../../i18n';
import { setIdentity, useIdentity } from '../../identity';
import { HowItWorks, PageHead } from './common';

const TENANTS = [
  { id: 'ranchi', name: 'Ranchi Winter Relief Network', city: 'Ranchi' },
  { id: 'dhanbad', name: 'Dhanbad Sewa Samiti', city: 'Dhanbad' },
];
const ROLES: { role: Role; icon: string; title: string; can: string }[] = [
  { role: 'coordinator', icon: '🧭', title: 'Coordinator', can: 'Everything: plan the night, record donations, confirm check-ins, rewind.' },
  { role: 'volunteer', icon: '🚲', title: 'Volunteer', can: 'Claim, pick up and deliver bundles, only as themselves.' },
  { role: 'shelter', icon: '🏠', title: 'Shelter caretaker', can: 'Check in tonight’s headcount. Nothing else.' },
  { role: 'viewer', icon: '👀', title: 'Viewer (relief cell)', can: 'Read the map, the journal and the forecasts. No changes.' },
];
const MATRIX: [string, Role[]][] = [
  ['See the map and plan', ['coordinator', 'volunteer', 'shelter', 'viewer']],
  ['Claim and deliver bundles', ['coordinator', 'volunteer']],
  ['Check in a headcount', ['coordinator', 'shelter']],
  ['Record donations, cold snap, reset', ['coordinator']],
  ['Confirm WhatsApp / phone check-ins', ['coordinator']],
  ['Rewind the night, what-if, forecasts', ['coordinator', 'viewer']],
];

/** Multi-tenant platform: pick which NGO network (tenant) and which role this browser acts as. */
export function PlatformView({ state }: { state: State }) {
  const { t } = useT();
  const me = useIdentity();
  return (
    <div className="platform">
      <PageHead label="Multi-tenant platform" title="Many cities, one platform">
        {t('Each NGO network is a tenant with its own shelters, volunteers and data. Nobody can see or change another tenant’s data, and each person can only do what their role allows.')}
      </PageHead>
      <section className="card snowy">
        <h2>{t('Act as')}</h2>
        <div className="tenant-bar">
          <span className="mono-label">{t('City')}</span>
          {TENANTS.map((x) => (
            <button key={x.id} className={`pill ${me.tenant === x.id ? 'on' : ''}`} onClick={() => setIdentity({ ...me, tenant: x.id })}>
              {x.city}
            </button>
          ))}
        </div>
        <div className="role-grid">
          {ROLES.map((r) => (
            <button key={r.role} className={`role card ${me.role === r.role ? 'on' : ''}`}
              onClick={() => setIdentity({ ...me, role: r.role, userId: r.role === 'volunteer' ? state.volunteers[0]?.id : undefined })}>
              <span className="role-icon">{r.icon}</span>
              <b>{t(r.title)}</b>
              <span className="muted tiny">{t(r.can)}</span>
            </button>
          ))}
        </div>
        {me.role === 'volunteer' && (
          <label className="row" style={{ marginTop: 10 }}>
            <span>{t('Signed in as')}</span>
            <select value={me.userId} onChange={(e) => setIdentity({ ...me, userId: e.target.value })}>
              {state.volunteers.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </label>
        )}
        <p className="muted" style={{ marginTop: 10 }}>
          {t('Now showing')}: <b>{state.tenant?.name ?? 'Ranchi Winter Relief Network'}</b>. {t('Try a coordinator button as a viewer: the API refuses it with 403.')}
        </p>
      </section>
      <section className="card">
        <h2>{t('Who can do what')}</h2>
        <div className="scroll-x" tabIndex={0} role="region" aria-label={t('Who can do what')}><table className="data">
          <thead><tr><th scope="col">{t('Action')}</th>{ROLES.map((r) => <th scope="col" key={r.role}><span aria-hidden>{r.icon}</span> {t(r.title)}</th>)}</tr></thead>
          <tbody>
            {MATRIX.map(([what, who]) => (
              <tr key={what}><th scope="row">{t(what)}</th>{ROLES.map((r) => <td key={r.role}><span role="img" aria-label={who.includes(r.role) ? t('Yes') : t('No')}>{who.includes(r.role) ? '✓' : '·'}</span></td>)}</tr>
            ))}
          </tbody>
        </table></div>
      </section>
      <HowItWorks>
        <ul>
          <li>{t('Amazon Cognito user pool: groups are the roles; custom:tenant is set by an admin and cannot be changed by the user. With AuthMode=cognito, API Gateway checks the JWT on every route except the open data and signed webhooks.')}</li>
          <li>{t('Tenant isolation: every DynamoDB key starts with the tenant (TENANT#dhanbad#…). The engine derives it from the verified token, never from the request body.')}</li>
          <li>{t('The API has no database access of its own. For each city it takes a session tagged with that city, and IAM refuses any key that starts with another one (dynamodb:LeadingKeys).')}</li>
          <li>{t('Cells: each group of cities runs on its own complete copy of the stack, so a failure or a bad deploy stays in one cell.')}</li>
          <li>{t('AWS WAF: managed common and known-bad-input rules plus a rate limit protect sign-in. The API has its own throttling. Amplify Hosting serves the app with security headers.')}</li>
        </ul>
      </HowItWorks>
    </div>
  );
}
