// Generated from docs/openapi.yaml by `npm run generate`. Do not edit.
import type { operations } from './schema.js';

type Json<T> = T extends { content: { 'application/json': infer B } } ? B : T extends { content: { 'text/csv': unknown } } ? string : unknown;
export type Answer<O> = O extends { responses: { 200: infer R } } ? Json<R> : unknown;
/** requestId is filled in for you. Pass your own to repeat a call safely after a restart. */
export type Body<O> = O extends { requestBody?: { content: { 'application/json': infer B } } } ? Omit<B, 'requestId'> & { requestId?: string } : never;

export abstract class Operations {
  protected abstract request<T>(method: 'GET' | 'POST', path: string, body?: object, query?: Record<string, string | undefined>): Promise<T>;

  /** Everything one screen needs, with coverage and reasons */
  getState() {
    return this.request<Answer<operations['getState']>>('GET', '/state');
  }

  /** Claim a bundle for 15 minutes. One conditional transaction on that bundle's item */
  claimBundle(id: string, body: Body<operations['claimBundle']>) {
    return this.request<Answer<operations['claimBundle']>>('POST', `/bundles/${encodeURIComponent(id)}/claim`, body);
  }

  /** Pick up a claimed bundle */
  pickUpBundle(id: string, body: Body<operations['pickUpBundle']>) {
    return this.request<Answer<operations['pickUpBundle']>>('POST', `/bundles/${encodeURIComponent(id)}/pickup`, body);
  }

  /** Mark a bundle delivered */
  deliverBundle(id: string, body: Body<operations['deliverBundle']>) {
    return this.request<Answer<operations['deliverBundle']>>('POST', `/bundles/${encodeURIComponent(id)}/deliver`, body);
  }

  /** Give up a claim */
  releaseBundle(id: string, body: Body<operations['releaseBundle']>) {
    return this.request<Answer<operations['releaseBundle']>>('POST', `/bundles/${encodeURIComponent(id)}/release`, body);
  }

  /** A presigned S3 URL for a delivery photo */
  createPhotoUpload(id: string) {
    return this.request<Answer<operations['createPhotoUpload']>>('POST', `/bundles/${encodeURIComponent(id)}/photo-upload`);
  }

  /** Attach an uploaded photo */
  attachPhoto(id: string) {
    return this.request<Answer<operations['attachPhoto']>>('POST', `/bundles/${encodeURIComponent(id)}/photo`);
  }

  /** A short-lived URL to see the photo */
  viewPhoto(id: string) {
    return this.request<Answer<operations['viewPhoto']>>('POST', `/bundles/${encodeURIComponent(id)}/photo-view`);
  }

  /** Record supplies that arrived some other way; the optimiser re-plans within seconds */
  recordDonation(id: string, body: Body<operations['recordDonation']>) {
    return this.request<Answer<operations['recordDonation']>>('POST', `/shelters/${encodeURIComponent(id)}/external-donation`, body);
  }

  /** Read a free-text check-in (a proposal; nothing is saved) */
  readCheckin(id: string) {
    return this.request<Answer<operations['readCheckin']>>('POST', `/shelters/${encodeURIComponent(id)}/checkin`);
  }

  /** Save tonight's headcount */
  setHeadcount(id: string) {
    return this.request<Answer<operations['setHeadcount']>>('POST', `/shelters/${encodeURIComponent(id)}/headcount`);
  }

  /** Road route from a collection point to a shelter */
  getRoute() {
    return this.request<Answer<operations['getRoute']>>('POST', '/routes');
  }

  /** Tonight's deliveries as multi-stop routes, with capacities and time windows (read-only) */
  planTours(body?: Body<operations['planTours']>) {
    return this.request<Answer<operations['planTours']>>('POST', '/tours', body);
  }

  /** One evening in about 1 KB, for phones on 2G */
  getLite() {
    return this.request<Answer<operations['getLite']>>('GET', '/lite');
  }

  /** Ask the chat helper about tonight or about the app */
  askAssistant(body: Body<operations['askAssistant']>) {
    return this.request<Answer<operations['askAssistant']>>('POST', '/assistant', body);
  }

  /** Ask for tonight's plan in words, in English and Hindi */
  draftNightPlan() {
    return this.request<Answer<operations['draftNightPlan']>>('POST', '/briefing/draft');
  }

  /** Approve or reject the drafted plan (coordinator) */
  decideNightPlan(id: string, decision: 'confirm' | 'dismiss', body?: Body<operations['decideNightPlan']>) {
    return this.request<Answer<operations['decideNightPlan']>>('POST', `/briefing/${encodeURIComponent(id)}/${encodeURIComponent(decision)}`, body);
  }

  /** What AI read and wrote */
  getAiLog() {
    return this.request<Answer<operations['getAiLog']>>('GET', '/ai-log');
  }

  /** Open the original of a masked check-in message (coordinator). Every use is logged */
  revealCheckin(id: string) {
    return this.request<Answer<operations['revealCheckin']>>('POST', `/inbox/${encodeURIComponent(id)}/reveal`);
  }

  /** Erase a volunteer's name and location (the volunteer, or a coordinator) */
  forgetVolunteer(id: string, body?: Body<operations['forgetVolunteer']>) {
    return this.request<Answer<operations['forgetVolunteer']>>('POST', `/volunteers/${encodeURIComponent(id)}/forget`, body);
  }

  /** Feature flags */
  getFlags() {
    return this.request<Answer<operations['getFlags']>>('GET', '/flags');
  }

  /** Change flags (coordinator). In the demo only; on AWS they change in AppConfig */
  setFlags(body?: Body<operations['setFlags']>) {
    return this.request<Answer<operations['setFlags']>>('POST', '/flags', body);
  }

  /** The optimiser experiment so far */
  getExperiment() {
    return this.request<Answer<operations['getExperiment']>>('GET', '/experiments');
  }

  /** This city's webhooks and recent deliveries (coordinator) */
  listWebhooks() {
    return this.request<Answer<operations['listWebhooks']>>('GET', '/webhooks');
  }

  /** Add a webhook (coordinator). At most 5 per city */
  addWebhook(body: Body<operations['addWebhook']>) {
    return this.request<Answer<operations['addWebhook']>>('POST', '/webhooks', body);
  }

  /** Send a test event */
  testWebhook(id: string) {
    return this.request<Answer<operations['testWebhook']>>('POST', `/webhooks/${encodeURIComponent(id)}/test`);
  }

  /** Remove a webhook */
  deleteWebhook(id: string) {
    return this.request<Answer<operations['deleteWebhook']>>('POST', `/webhooks/${encodeURIComponent(id)}/delete`);
  }

  /** What this city costs */
  getCosts() {
    return this.request<Answer<operations['getCosts']>>('GET', '/costs');
  }

  /** Start the demo again */
  resetDemo() {
    return this.request<Answer<operations['resetDemo']>>('POST', '/demo/reset');
  }

  /** Set tonight's temperature */
  setForecast() {
    return this.request<Answer<operations['setForecast']>>('POST', '/demo/forecast');
  }

  /** Run the evening forecast check now */
  checkForecast() {
    return this.request<Answer<operations['checkForecast']>>('POST', '/demo/forecast-check');
  }

  /** Public service status per city. 503 only when claims are down */
  getStatus() {
    return this.request<Answer<operations['getStatus']>>('GET', '/open/v1/status');
  }

  /** The journal (newest 200 entries) and read models projected from it */
  getEvents() {
    return this.request<Answer<operations['getEvents']>>('GET', '/events');
  }

  /** The state right after journal entry `seq` ("rewind the night"); read-only */
  replayEvents(body: Body<operations['replayEvents']>) {
    return this.request<Answer<operations['replayEvents']>>('POST', '/events/replay', body);
  }

  /** Send offline taps; applied in clock order with conflict rules */
  syncOffline(body: Body<operations['syncOffline']>) {
    return this.request<Answer<operations['syncOffline']>>('POST', '/sync', body);
  }

  /** Monte Carlo risk of a changed night, on a copy; never changes the live plan */
  whatIf(body?: Body<operations['whatIf']>) {
    return this.request<Answer<operations['whatIf']>>('POST', '/whatif', body);
  }

  /** Demand forecast (P10/P50/P90 per shelter), the fitted model, history and saved Athena queries */
  getInsights() {
    return this.request<Answer<operations['getInsights']>>('GET', '/insights');
  }

  /** Confirm or dismiss a WhatsApp / phone check-in (coordinator) */
  decideCheckin(id: string, decision: 'confirm' | 'dismiss', body?: Body<operations['decideCheckin']>) {
    return this.request<Answer<operations['decideCheckin']>>('POST', `/inbox/${encodeURIComponent(id)}/${encodeURIComponent(decision)}`, body);
  }

  /** The NGO networks (tenants) on this deployment */
  listCities() {
    return this.request<Answer<operations['listCities']>>('GET', '/tenants');
  }

  /** Incoming WhatsApp message ("<shelter code> <text>"); queued for a coordinator */
  receiveWhatsApp(body: Body<operations['receiveWhatsApp']>) {
    return this.request<Answer<operations['receiveWhatsApp']>>('POST', '/integrations/whatsapp', body);
  }

  /** Keypad digits from a phone line ("code*people*children*elderly*outdoor#") */
  receiveIvr(body: Body<operations['receiveIvr']>) {
    return this.request<Answer<operations['receiveIvr']>>('POST', '/integrations/ivr', body);
  }

  /** Open data. Tonight's need per shelter; totals only, no personal data */
  getOpenShelters(query: { tenant?: string } = {}) {
    return this.request<Answer<operations['getOpenShelters']>>('GET', '/open/v1/shelters', undefined, query);
  }

  /** The same as CSV */
  getNeedsCsv(query: { tenant?: string } = {}) {
    return this.request<Answer<operations['getNeedsCsv']>>('GET', '/open/v1/needs.csv', undefined, query);
  }
}
