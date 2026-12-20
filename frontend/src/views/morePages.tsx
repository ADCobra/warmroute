import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import type { State } from '../../../shared/contract';

type Page = ComponentType<{ state: State }>;
/** Downloaded only when someone opens the page. */
const page = <K extends string>(load: () => Promise<Record<K, Page>>, name: K) => lazy(() => load().then((m) => ({ default: m[name] as Page })));

interface MorePage { page: string; icon: string; title: string; blurb: string; view: Page }

/** Pages under "More" in the top bar, in three groups, kept out of a newcomer's way. */
export const MORE_GROUPS: { title: string; pages: MorePage[] }[] = [
  {
    title: 'Tonight', pages: [
      { page: 'nightplan', icon: '🌙', title: 'Plan for tonight', blurb: 'AI drafts it in two languages, you decide.', view: page(() => import('./platform/NightPlanView'), 'NightPlanView') },
      { page: 'routes', icon: '🛵', title: 'Tonight’s routes', blurb: 'Several stops in one trip, within capacity and opening hours.', view: page(() => import('./platform/RoutesView'), 'RoutesView') },
      { page: 'integrations', icon: '💬', title: 'WhatsApp and phone', blurb: 'Check-ins without a smartphone, plus open data.', view: page(() => import('./platform/IntegrationsView'), 'IntegrationsView') },
      { page: 'whatif', icon: '🎲', title: 'What if…', blurb: 'Test a colder night or more donations on a copy.', view: page(() => import('./platform/WhatIfView'), 'WhatIfView') },
      { page: 'insights', icon: '📈', title: 'Demand forecast', blurb: 'Past nights predict how many people will come.', view: page(() => import('./platform/InsightsView'), 'InsightsView') },
      { page: 'rewind', icon: '⏪', title: 'Rewind the night', blurb: 'Replay every change from the event journal.', view: page(() => import('./platform/RewindView'), 'RewindView') },
    ],
  },
  {
    title: 'For your network', pages: [
      { page: 'platform', icon: '🏙️', title: 'Cities and roles', blurb: 'Tenants, roles and what each can do.', view: page(() => import('./platform/PlatformView'), 'PlatformView') },
      { page: 'privacy', icon: '🔒', title: 'Privacy', blurb: 'What is kept about people, and how to erase it.', view: page(() => import('./platform/PrivacyView'), 'PrivacyView') },
      { page: 'developers', icon: '🧩', title: 'For developers', blurb: 'Webhooks, an SDK and the OpenAPI file.', view: page(() => import('./platform/DevelopersView'), 'DevelopersView') },
    ],
  },
  {
    title: 'Behind the scenes', pages: [
      { page: 'ops', icon: '🛡️', title: 'Reliability', blurb: 'SLOs, chaos, offline sync and the proof.', view: page(() => import('./platform/OpsView'), 'OpsView') },
      { page: 'experiments', icon: '🧪', title: 'Flags and experiments', blurb: 'Switch features off, and test a new planner safely.', view: page(() => import('./platform/ExperimentsView'), 'ExperimentsView') },
      { page: 'costs', icon: '🪙', title: 'What it costs', blurb: 'This city’s bill, and the cost up to a million deliveries.', view: page(() => import('./platform/CostView'), 'CostView') },
      { page: 'status', icon: '🟢', title: 'Service status', blurb: 'Is everything working? Public, no sign-in.', view: page(() => import('./platform/StatusPage'), 'StatusPage') },
    ],
  },
];
export const MORE_PAGES = MORE_GROUPS.flatMap((g) => g.pages);

export function renderMorePage(name: string, state: State, loading: ReactNode): ReactNode {
  const View = MORE_PAGES.find((m) => m.page === name)?.view;
  return View ? <Suspense fallback={loading}><View state={state} /></Suspense> : null;
}
