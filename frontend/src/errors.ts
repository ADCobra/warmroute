/** What an API error code means, in a sentence a coordinator can act on. Translate with t(). */
const SAY: Record<string, string> = {
  OFFLINE: 'No connection. Try again when you are back online.',
  FORBIDDEN: 'Your role cannot do this. Change it on the Cities and roles page.',
  NOTHING_OPEN: 'No open bundle is left for this. Reset the demo data first.',
  SHELTER_NOT_FOUND: 'That shelter is not in this city.',
  INVALID_QUESTION: 'Type a question of up to 300 characters.',
  PLAN_OUT_OF_DATE: 'The weather or a headcount changed after this plan was written. Draft a new one.',
  ALREADY_RESOLVED: 'Someone has already decided on this.',
  MESSAGE_ERASED: 'The original message has been erased.',
  HAS_BUNDLES: 'This volunteer still has a bundle. Deliver or cancel it first.',
  VOLUNTEER_NOT_FOUND: 'This volunteer is already erased.',
  INVALID_URL: 'That is not a full web address.',
  INVALID_EVENTS: 'Pick at least one event.',
  HTTPS_ONLY: 'The address must start with https://',
  PRIVATE_ADDRESS: 'That address is inside a private network, so it is refused.',
  TOO_MANY_WEBHOOKS: 'A city can have five webhooks. Remove one first.',
  MANAGED_BY_APPCONFIG: 'Flags are changed in AWS AppConfig, where a bad change rolls back by itself.',
};
export const friendly = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  return SAY[m] ?? m;
};
export const ERROR_SENTENCES = Object.values(SAY);
