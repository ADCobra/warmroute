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
}

export interface CollectionPoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export interface Volunteer {
  id: string;
  name: string;
  lat: number;
  lng: number;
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
  kind?: 'info' | 'claim' | 'conflict' | 'delivery' | 'donation' | 'rebalance' | 'weather' | 'cancel' | 'checkin';
}

/** What the last re-plan changed. Shows that only the bundles that had to move were moved. */
export interface PlanChange {
  at: string;
  /** What triggered the re-plan, e.g. "Outside donation of 20 blankets to Station Road Night Shelter". */
  trigger: string;
  moved: { bundleId: string; from?: string; to?: string }[];
  /** Planned bundles that kept their destination. */
  kept: number;
}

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
}

/* ---------- Requests and responses ---------- */

export interface ClaimRequest {
  volunteerId: string;
  /** Client-generated id; repeating the same request must not double-apply. */
  requestId: string;
}

export interface ClaimConflict {
  error: 'ALREADY_CLAIMED';
  /** Next-closest available bundle for this volunteer, if any. */
  alternativeBundleId?: string;
}

export interface VolunteerRequest {
  volunteerId: string;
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
 * POST /shelters/{id}/checkin  CheckinRequest         -> 200 CheckinProposal (reads only, changes nothing)
 * POST /shelters/{id}/headcount HeadcountRequest      -> 200 State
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
  parseCheckin(shelterId: string, body: CheckinRequest): Promise<CheckinProposal>;
  updateHeadcount(shelterId: string, body: HeadcountRequest): Promise<State>;
}

/** Thrown by API clients for a 409 on claim. */
export class ClaimConflictError extends Error {
  constructor(public readonly conflict: ClaimConflict) {
    super('ALREADY_CLAIMED');
    this.name = 'ClaimConflictError';
  }
}
