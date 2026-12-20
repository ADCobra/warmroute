/**
 * WarmRoute API contract.
 *
 * Shared by frontend/ (Claude) and backend/ (Codex).
 * Change this file only with the team's agreement, and update docs/api-contract.md with it.
 */

export type Item = 'blanket' | 'jacket';
export const ITEMS: Item[] = ['blanket', 'jacket'];

export type ShelterKind = 'indoor' | 'outdoor';

export interface People {
  adults: number;
  children: number;
  elderly: number;
}

export interface Shelter {
  id: string;
  name: string;
  lat: number;
  lng: number;
  kind: ShelterKind;
  people: People;
  /** Items this shelter received from outside WarmRoute (other groups, the city). */
  receivedExternal: Record<Item, number>;
  /** Hybrid logical clock of the last headcount applied (last-writer-wins across offline devices). */
  headcountClock?: string;
  /** Short code a caretaker types or keys in on WhatsApp or the phone line, e.g. "11". */
  code?: string;
  /** When someone is there to take a delivery. */
  open?: TimeWindow;
}

/** Local time (IST), "HH:MM". A window may run past midnight, e.g. 18:00 to 00:30. */
export interface TimeWindow { from: string; to: string }

export interface CollectionPoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  open?: TimeWindow;
}

export interface Volunteer {
  id: string;
  name: string;
  lat: number;
  lng: number;
  vehicle?: 'bicycle' | 'scooter' | 'car';
  /** Items they can carry at once. */
  capacity?: number;
  /** When they can drive tonight. */
  shift?: TimeWindow;
  /** They asked to be forgotten: no name, place or shift is kept. */
  left?: boolean;
}

export type BundleStatus = 'available' | 'claimed' | 'in_transit' | 'delivered';

export interface Bundle {
  id: string;
  pointId: string;
  item: Item;
  quantity: number;
  status: BundleStatus;
  /** Set while claimed, in transit or delivered. */
  volunteerId?: string;
  /** ISO time. A claim not picked up by then is released. */
  claimExpiresAt?: string;
  /** Shelter the bundle is going to (or was delivered to). */
  shelterId?: string;
  /** Increments on every write; used for optimistic concurrency. */
  version: number;
  /** What happened to this bundle, oldest first (for the donor tracking page). */
  history?: BundleEvent[];
  /** Delivery photo taken by the volunteer (Amazon S3 object key, or a browser-storage key in the mock). */
  photo?: { key: string; at: string; volunteerId: string };
}

export interface BundleEvent {
  at: string;
  /** Status after the change, or 'redirected' when only the destination changed. */
  status: BundleStatus | 'redirected';
  shelterId?: string;
  volunteerId?: string;
}

export interface Allocation {
  bundleId: string;
  shelterId: string;
  /** Plain-English reason built from data, e.g. "Lowest coverage (40%) and 12 children". */
  reason: string;
}

export interface ShelterStatus {
  shelterId: string;
  item: Item;
  /** people x per-person rule for tonight's temperature. */
  need: number;
  /** delivered + in transit + allocated + received externally. */
  covered: number;
  delivered: number;
}

export interface Forecast {
  /** Tonight's minimum temperature in Ranchi, degrees C. */
  minTempC: number;
  fetchedAt: string;
  source: 'open-meteo' | 'fallback' | 'demo';
}

export interface EventLogEntry {
  at: string;
  text: string;
  kind?: 'info' | 'claim' | 'conflict' | 'delivery' | 'donation' | 'rebalance' | 'weather' | 'cancel' | 'checkin' | 'alert' | 'photo' | 'inbox';
}

/** Below this share of tonight's need, a shelter is "running low" and the coordinators get an alert. */
export const LOW_STOCK_RATIO = 0.5;

/** A shelter fell below LOW_STOCK_RATIO for an item. Published to Amazon SNS (email/SMS) by the backend. */
export interface StockAlert {
  at: string;
  shelterId: string;
  item: Item;
  covered: number;
  need: number;
  /** The change that caused it, e.g. "Forecast changed to 3 °C". */
  trigger: string;
  /** Where the alert went: 'sns' = Amazon SNS topic, 'mock' = shown in the browser demo only. */
  channel: 'sns' | 'mock';
}

/** What the last re-plan changed. Shows that only the bundles that had to move were moved. */
export interface PlanChange {
  at: string;
  /** What triggered the re-plan, e.g. "Outside donation of 20 blankets to Station Road Night Shelter". */
  trigger: string;
  moved: { bundleId: string; from?: string; to?: string }[];
  /** Planned bundles that kept their destination. */
  kept: number;
  /** Tonight's numbers with the old destinations (before) and after the re-plan. */
  impact?: { before: PlanMetrics; after: PlanMetrics };
}

/** People-centred numbers for one plan. */
export interface PlanMetrics {
  people: number;
  /** People whose blankets are delivered, on the way or planned. */
  peopleWarm: number;
  /** Lowest coverage of any shelter (0 to 1), averaged over blankets and jackets. Higher is fairer. */
  minCoverage: number;
  /** Highest minus lowest shelter coverage (0 to 1). Lower is fairer. */
  spread: number;
  /** Estimate: peopleWarm x NIGHT_COLD_HOURS. */
  coldHoursAvoided: number;
}

/** Hours of a Ranchi winter night counted as "cold hours" (6 PM to 6 AM). */
export const NIGHT_COLD_HOURS = 12;

export interface State {
  shelters: Shelter[];
  points: CollectionPoint[];
  bundles: Bundle[];
  volunteers: Volunteer[];
  allocations: Allocation[];
  statuses: ShelterStatus[];
  forecast: Forecast;
  /** Newest first. */
  events: EventLogEntry[];
  updatedAt: string;
  lastPlan?: PlanChange;
  /** The last re-plan that actually moved a bundle (for the impact dashboard). */
  lastMove?: PlanChange;
  /** Low-stock alerts, newest first. */
  alerts?: StockAlert[];
  /** Which planner produced the current allocation, and what it gained over the greedy rules. */
  planner?: PlannerInfo;
  /** Check-ins that arrived by WhatsApp or phone (IVR), waiting for a coordinator. Newest first. */
  inbox?: InboxItem[];
  /** The organisation and city this demo belongs to. */
  tenant?: TenantInfo;
  /** How many events the journal holds (see GET /events). On AWS use `updatedAt` to notice changes. */
  journalSeq?: number;
  /** Something changed that may move bundles, and the optimiser has not run yet (a few seconds at most). */
  planPending?: boolean;
  /** Tonight's plan in words, drafted by AI and approved by a coordinator. */
  nightPlan?: NightPlan;
}

/* ---------- Platform: tenants, roles, event journal, sync, what-if, insights, integrations ---------- */

export interface TenantInfo {
  id: string;
  name: string;
  city: string;
}

export type Role = 'coordinator' | 'volunteer' | 'shelter' | 'viewer';

/** Who is calling. In AWS it comes from the Amazon Cognito token; in the demo, from a role picker. */
export interface Actor {
  role: Role;
  tenant: string;
  userId?: string;
}

export interface InboxItem {
  id: string;
  at: string;
  channel: 'whatsapp' | 'ivr';
  /** Caller, masked (e.g. +91 98xxxxx210). */
  from: string;
  shelterId: string;
  text: string;
  people: People;
  kind: ShelterKind;
  summary: string;
  status: 'pending' | 'confirmed' | 'dismissed';
  /** What read the message. */
  source?: 'bedrock' | 'rules' | 'keypad';
  /** The original message is kept sealed for a day under this id (see privacy.ts). `text` is the masked copy. */
  sealed?: string;
}

/** One entry of the append-only event journal. Replaying the journal rebuilds the state exactly. */
export interface JournalEntry {
  seq: number;
  at: string;
  /** 'genesis' and 'snapshot' start a journal; the rest are the commands that changed the state. */
  action: string;
  data: Record<string, unknown>;
  requestId?: string;
  actor?: string;
  /** One-line description for people. */
  summary: string;
  /** Sortable id on AWS, where each entry is its own DynamoDB item; `seq` is then its position when read. */
  id?: string;
  /** Activity-log lines this entry produced, newest first (AWS only). */
  log?: EventLogEntry[];
}

export interface EventsView {
  tenant: string;
  entries: JournalEntry[];
  /** Read models projected from the journal (CQRS). */
  projections: {
    byAction: Record<string, number>;
    volunteers: { volunteerId: string; name: string; claims: number; deliveries: number; cancels: number; itemsDelivered: number }[];
    shelters: { shelterId: string; name: string; donations: number; donatedItems: number; checkins: number; deliveredItems: number }[];
    hourly: { hour: string; events: number }[];
  };
}

export interface WhatIfRequest {
  minTempC?: number;
  /** Change every shelter's headcount by this percentage (-50 to +100). */
  headcountPct?: number;
  /** Extra items donated at the collection points. */
  extraBlankets?: number;
  extraJackets?: number;
  /** Share of volunteers who don't turn up (0 to 0.9): their claimed bundles go back to the pool. */
  noShowRate?: number;
  /** Monte Carlo scenarios for tonight's uncertainty. */
  scenarios?: number;
}

export interface WhatIfResult {
  baseline: PlanMetrics;
  whatIf: PlanMetrics;
  /** Under uncertainty (headcount and temperature), with the what-if plan. */
  risk: {
    scenarios: number;
    expectedShort: number;
    p90Short: number;
    /** Chance that each shelter ends the night below half its need. */
    shelters: { shelterId: string; name: string; pLow: number; expectedCoverage: number }[];
  };
  /** Plan made for the 80th-percentile night instead of the expected one. */
  robust: { expectedShort: number; p90Short: number; moved: number; summary: string };
}

export interface DemandForecast {
  shelterId: string;
  name: string;
  p10: number;
  p50: number;
  p90: number;
  /** People tonight in the current state. */
  tonight: number;
}

export interface InsightsView {
  /** Nights of history in the data lake sample. */
  nights: number;
  model: { intercept: number; perDegreeBelow10: number; r2: number; method: string };
  forecast: DemandForecast[];
  history: { date: string; minTempC: number; people: number; covered: number }[];
  queries: { name: string; sql: string }[];
}

/** Offline volunteer taps sent together when the phone is back online. */
export interface SyncRequest {
  deviceId: string;
  ops: SyncOp[];
}
export interface SyncOp {
  kind: 'claim' | 'pickup' | 'deliver' | 'release';
  bundleId: string;
  volunteerId: string;
  requestId: string;
  /** Hybrid logical clock from the device. */
  hlc: string;
}
export interface SyncResult {
  results: {
    requestId: string;
    outcome: 'applied' | 'duplicate' | 'lost-race' | 'superseded' | 'reconciled' | 'rejected';
    detail: string;
    alternativeBundleId?: string;
  }[];
  state: State;
}

export interface OpenShelter {
  id: string;
  name: string;
  lat: number;
  lng: number;
  kind: ShelterKind;
  people: number;
  need: Record<Item, number>;
  covered: Record<Item, number>;
  shortfall: Record<Item, number>;
  updatedAt: string;
}

/** GET /open/v1/status: the public status page. No names, counts or other shelter details. */
export interface StatusView {
  at: string;
  cell: string;
  region: string;
  overall: 'ok' | 'degraded' | 'down';
  cities: { id: string; name: string; checks: { name: string; ok: boolean; detail: string }[] }[];
}

/** One stop of a volunteer's route. Times are local (IST), "HH:MM". */
export interface TourStop {
  kind: 'pickup' | 'dropoff';
  placeId: string;
  name: string;
  lat: number;
  lng: number;
  arrive: string;
  leave: string;
  bundleIds: string[];
  items: number;
  /** Items on board after this stop. */
  load: number;
}
export interface Tour {
  volunteerId: string;
  name: string;
  vehicle: NonNullable<Volunteer['vehicle']>;
  capacity: number;
  shift: TimeWindow;
  start: { lat: number; lng: number; at: string };
  stops: TourStop[];
  km: number;
  minutes: number;
  finish: string;
}
/** POST /tours: tonight's deliveries as multi-stop routes. Planning only: nothing is claimed. */
export interface TourPlan {
  startsAt: string;
  source: 'amazon-location' | 'straight-line';
  tours: Tour[];
  unserved: { bundleId: string; reason: 'capacity' | 'time' }[];
  km: number;
  /** The same deliveries with one bundle per trip. */
  separateKm: number;
  /** Origin and destination pairs looked up in the route matrix. */
  pairs: number;
}

export interface PlannerInfo {
  /** 'min-cost-flow' when the optimiser's plan won; 'greedy' when the greedy plan was already as good. */
  method: 'min-cost-flow' | 'greedy';
  /** Objective value of the chosen plan and of the greedy plan (lower is better). */
  objective: number;
  greedyObjective: number;
  /** Driving saved compared with the greedy plan, km (straight line). */
  kmSaved: number;
  /** Lowest coverage of any shelter and item in the chosen plan, 0 to 1. */
  minCoverage: number;
  /** Plain-English summary for the coordinator. */
  summary: string;
  version?: OptimiserVersion;
}

/* ---------- Requests and responses ---------- */

export interface ClaimRequest {
  volunteerId: string;
  /** Client-generated id; repeating the same request must not double-apply. */
  requestId: string;
  /** Minutes until the claim lapses (15 to 120, default 15): a route with several stops needs longer. */
  holdMinutes?: number;
}

export interface ClaimConflict {
  error: 'ALREADY_CLAIMED';
  /** Next-closest available bundle for this volunteer, if any. */
  alternativeBundleId?: string;
}

export interface VolunteerRequest {
  volunteerId: string;
  /** Optional idempotency key: a repeat with the same key returns the first response. */
  requestId?: string;
}

export interface DeliverRequest {
  volunteerId: string;
  requestId: string;
}

export interface ExternalDonationRequest {
  item: Item;
  quantity: number;
  requestId: string;
}

export interface ForecastOverrideRequest {
  minTempC: number;
}

/** A shelter caretaker's one-line check-in, e.g. "aaj raat 30 log, 6 bacche, 4 buzurg, sab bahar so rahe". */
export interface CheckinRequest {
  text: string;
}

/** Structured reading of a check-in, shown back for confirmation before anything changes. */
export interface CheckinProposal {
  shelterId: string;
  people: People;
  kind: ShelterKind;
  /** 'bedrock' = Claude on Amazon Bedrock read it; 'rules' = built-in keyword parser (fallback). */
  source: 'bedrock' | 'rules';
  /** Short plain-English summary of what was understood. */
  summary: string;
}

export interface HeadcountRequest {
  people: People;
  kind: ShelterKind;
  requestId: string;
}

/** Road route for one pick-up point to shelter leg. */
export interface RouteRequest {
  pointId: string;
  shelterId: string;
}

export interface RouteInfo {
  pointId: string;
  shelterId: string;
  /** [lat, lng] pairs along the road. Two points when it is a straight-line estimate. */
  path: [number, number][];
  distanceKm: number;
  durationMin: number;
  /** 'amazon-location' = Amazon Location Service road route; 'straight-line' = estimate (fallback / mock). */
  source: 'amazon-location' | 'straight-line';
}

/** Ask for a place to upload a delivery photo. */
export interface PhotoUploadRequest {
  volunteerId: string;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface PhotoUpload {
  key: string;
  /** PUT the image bytes here (presigned Amazon S3 URL). 'mock:' URLs mean the browser demo stores it locally. */
  uploadUrl: string;
}

/** Attach an uploaded photo to a delivered bundle. */
export interface PhotoAttachRequest {
  volunteerId: string;
  key: string;
}

export interface PhotoView {
  key: string;
  /** Short-lived URL to show the image (presigned Amazon S3 GET, or a data URL in the mock). */
  url: string;
}

export interface ApiError {
  error: string;
  message?: string;
}

/** Per-person rule: below 5 degrees C each person needs two of an item, otherwise one. */
export function perPersonFor(minTempC: number): number {
  return minTempC < 5 ? 2 : 1;
}

/**
 * Endpoints. All bodies are JSON. CORS enabled.
 *
 * GET  /state                                         -> State
 * POST /bundles/{id}/claim     ClaimRequest           -> 200 Bundle | 409 ClaimConflict
 * POST /bundles/{id}/pickup    VolunteerRequest       -> 200 Bundle
 * POST /bundles/{id}/deliver   DeliverRequest         -> 200 Bundle
 * POST /bundles/{id}/release   VolunteerRequest       -> 200 Bundle   (volunteer cancels)
 * POST /shelters/{id}/external-donation  ExternalDonationRequest -> 200 State
 * POST /demo/reset                                    -> 200 State
 * POST /demo/forecast          ForecastOverrideRequest -> 200 State
 * POST /demo/forecast-check    { minTempC? }          -> 200 State   (what the evening EventBridge schedule runs)
 * POST /shelters/{id}/checkin  CheckinRequest         -> 200 CheckinProposal (reads only, changes nothing)
 * POST /shelters/{id}/headcount HeadcountRequest      -> 200 State
 * POST /routes                 RouteRequest           -> 200 RouteInfo     (Amazon Location Service)
 * POST /tours                  { volunteerId?, start? } -> 200 TourPlan    (route matrix, capacity, time windows)
 * POST /briefing/draft         {}                     -> 200 State         (Claude on Amazon Bedrock drafts tonight's plan)
 * POST /briefing/{id}/confirm|dismiss { requestId }   -> 200 State
 * GET  /ai-log                                        -> AiLogView
 * POST /inbox/{id}/reveal                             -> { text }          (opens the sealed original; logged)
 * POST /volunteers/{id}/forget { requestId }          -> 200 State
 * GET  /flags, POST /flags                            -> FlagsView         (AWS AppConfig; editable only in the demo)
 * GET  /experiments                                   -> ExperimentView
 * GET  /webhooks, POST /webhooks { url, events }      -> WebhooksView | WebhookInfo & { secret }
 * POST /webhooks/{id}/test | /webhooks/{id}/delete    -> WebhooksView
 * GET  /costs                                         -> CostsView
 * POST /bundles/{id}/photo-upload PhotoUploadRequest  -> 200 PhotoUpload   (presigned Amazon S3 PUT)
 * POST /bundles/{id}/photo     PhotoAttachRequest     -> 200 Bundle
 * POST /bundles/{id}/photo-view                       -> 200 PhotoView     (presigned Amazon S3 GET)
 *
 * Optional header x-warmroute-sandbox: <id> gives each visitor a private copy of the demo.
 * Without it, requests use the shared 'live' demo.
 */
export interface WarmRouteApi {
  getState(): Promise<State>;
  claim(bundleId: string, body: ClaimRequest): Promise<Bundle>;
  pickup(bundleId: string, body: VolunteerRequest): Promise<Bundle>;
  deliver(bundleId: string, body: DeliverRequest): Promise<Bundle>;
  release(bundleId: string, body: VolunteerRequest): Promise<Bundle>;
  externalDonation(shelterId: string, body: ExternalDonationRequest): Promise<State>;
  resetDemo(): Promise<State>;
  setForecast(body: ForecastOverrideRequest): Promise<State>;
  forecastCheck(body?: { minTempC?: number }): Promise<State>;
  parseCheckin(shelterId: string, body: CheckinRequest): Promise<CheckinProposal>;
  updateHeadcount(shelterId: string, body: HeadcountRequest): Promise<State>;
  route(body: RouteRequest): Promise<RouteInfo>;
  photoUpload(bundleId: string, body: PhotoUploadRequest): Promise<PhotoUpload>;
  attachPhoto(bundleId: string, body: PhotoAttachRequest): Promise<Bundle>;
  photoView(bundleId: string): Promise<PhotoView>;
}

/** Thrown by API clients for a 409 on claim. */
export class ClaimConflictError extends Error {
  constructor(public readonly conflict: ClaimConflict) {
    super('ALREADY_CLAIMED');
    this.name = 'ClaimConflictError';
  }
}

/* ---------- Chat helper (reads only) ---------- */

export interface AssistantTurn { role: 'user' | 'assistant'; text: string }
export interface AssistantReply {
  text: string;
  lang: 'en' | 'hi';
  /** Claude on Amazon Bedrock, or fixed rules over the same facts. */
  source: 'bedrock' | 'rules';
  /** Pages of the app that help with this question. */
  pages: string[];
  /** What it looked up. */
  tools: string[];
}

/* ---------- Night plan (AI drafts, a coordinator decides) ---------- */

export interface NightPlanText { headline: string; steps: string[] }
/** Tonight's plan in words. Written by Claude on Amazon Bedrock, or by fixed rules; it never moves a bundle itself. */
export interface NightPlan {
  id: string;
  at: string;
  status: 'drafting' | 'draft' | 'approved' | 'rejected';
  source: 'bedrock' | 'rules';
  model?: string;
  promptVersion: string;
  /** Temperature and headcounts it was written for. If these change, it can no longer be approved. */
  basis: string;
  en: NightPlanText;
  hi: NightPlanText;
  /** Shelters to serve first once approved. */
  focus: string[];
  /** Extra items to ask donors for. */
  ask: Record<Item, number>;
  /** What the drafter looked up, in order. */
  tools: { name: string; input: Record<string, unknown> }[];
  tokens?: { input: number; output: number };
  ms?: number;
  /** Why the model's draft was not used, when the rules wrote it instead. */
  note?: string;
  decidedAt?: string;
  decidedBy?: string;
}

/** GET /ai-log: everything a model (or its rules stand-in) read or wrote, and what a person decided. */
export interface AiLogEntry {
  at: string;
  kind: 'plan-drafted' | 'plan-approved' | 'plan-rejected' | 'checkin-read' | 'checkin-confirmed' | 'checkin-dismissed';
  source?: 'bedrock' | 'rules';
  model?: string;
  by?: string;
  summary: string;
  tools?: string[];
  tokens?: { input: number; output: number };
  seq: number;
}
export interface AiLogView { entries: AiLogEntry[]; byModel: number; byRules: number; decidedByPeople: number }

/* ---------- Feature flags and experiments ---------- */

export interface Flags {
  /** Claude drafts the night plan. Off: the fixed rules write it. */
  ai_night_plan: { enabled: boolean };
  /** Send webhooks to partner NGOs. */
  webhooks: { enabled: boolean };
  /** Optimiser v2 weighs driving more. `share` is the percentage of hours it runs. */
  optimiser_v2: { enabled: boolean; share: number };
}
export interface FlagsView { source: 'appconfig' | 'local'; editable: boolean; flags: Flags }
export type OptimiserVersion = 'v1' | 'v2';
export interface PlanScore { km: number; minCoverage: number; short: number }
/** Both versions plan every change; `variant` says whose turn it was, `applied` what was used. */
export interface ExperimentResult { variant: OptimiserVersion; applied: OptimiserVersion; v1?: PlanScore; v2?: PlanScore }
export interface ExperimentView {
  enabled: boolean;
  share: number;
  now: OptimiserVersion;
  plans: number;
  onV2: number;
  /** Times v2 was less fair, so v1 was used. */
  fallbacks: number;
  /** v2 minus v1, km per plan, with a 95% range. */
  kmDiff?: { mean: number; low: number; high: number };
  verdict: 'off' | 'collecting' | 'better' | 'no-difference' | 'worse';
}

/* ---------- Webhooks for partner NGOs ---------- */

export const WEBHOOK_EVENTS = ['bundle.claimed', 'bundle.delivered', 'bundle.released', 'stock.low', 'plan.changed', 'donation.recorded', 'headcount.updated', 'night_plan.approved'] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];
export interface WebhookInfo {
  id: string;
  url: string;
  events: WebhookEventType[];
  createdAt: string;
  active: boolean;
  /** Failed deliveries in a row. Ten switch the webhook off. */
  failures: number;
}
export interface WebhookDelivery { at: string; webhookId: string; type: string; messageId: string; ok: boolean; status: number; ms: number; note?: string }
export interface WebhooksView { webhooks: WebhookInfo[]; deliveries: WebhookDelivery[] }

/* ---------- Costs ---------- */

/** GET /lite: one evening in about 1 KB, for phones on 2G. Short keys on purpose. */
export interface LiteView {
  at: string;
  /** Tonight's minimum, °C. */
  t: number;
  /** Places by id: [name, lat, lng]. */
  p: Record<string, [string, number, number]>;
  /** Open bundles and your own: [id, item b/j, quantity, from, to, status a/c/t, held until]. `mine` lists yours. */
  b: [string, 'b' | 'j', number, string, string, 'a' | 'c' | 't', string?][];
  mine: string[];
}

export interface CostDay { day: string; requests: number; deliveries: number; readUnits: number; writeUnits: number; usd: number }
export interface CostsView {
  tenant: string;
  /** 'logs': summed from request logs on AWS. 'metered': counted on this computer. 'estimate': from the journal. */
  source: 'logs' | 'metered' | 'estimate';
  days: CostDay[];
  monthToDate: number;
  monthForecast: number;
  perDelivery?: number;
  /** This city's part of what is paid whether or not anyone uses it. */
  fixedShare: number;
  anomaly?: { day: string; usd: number; usual: number };
  season: 'winter' | 'off-season';
}
