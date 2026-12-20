import type { Actor, EventsView, Role, State, Volunteer } from '../contract';

/*
 * Privacy by design (docs/privacy-dpdp.md). Three rules:
 *  1. Keep less. A check-in message is needed only for its numbers, so the plan, the journal and the data
 *     lake hold a copy with every unknown word masked (`redact`).
 *  2. Lock what must be kept. The original stays for a day, sealed with a key that AWS KMS never
 *     hands out, in a record of its own. Opening it is logged, and answering the check-in erases it.
 *  3. Show less. `minimise` trims every answer to what that role needs.
 */

const KEEP = new RegExp(`^(${[
  // numbers as words
  'ek|do|teen|char|chaar|paanch|panch|chhe|chhah|che|saat|aath|nau|das|dus|gyarah|barah|baarah|pandrah|bees|pachees|pachchis|tees|chalis|chaalis|pachas|pachaas',
  'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|एक|दो|तीन|चार|पांच|पाँच|छह|सात|आठ|नौ|दस|बीस|तीस',
  // who and where
  'log|logon|people|persons?|total|kul|लोग|लोगों|कुल|bacch?e|bachh?e|bacch?a|bachch?e|bachcha|kids?|child(ren)?|बच्चे|बच्चा|buzurg|bujurg|budhe|boodhe|budhi|elderly|old(er)?|seniors?|बुजुर्ग|बुज़ुर्ग|बूढ़े',
  'adults?|aadmi|mard|aurat|auratein|men|women|bade|बड़े|आदमी|औरतें|bahar|baahar|footpath|outdoors?|outside|khule|sadak|बाहर|फुटपाथ|andar|indoors?|inside|hall|अंदर|भीतर',
  // everyday words around them
  'aaj|raat|abhi|hain|hai|the|is|are|we|have|and|aur|sab|so|rahe|rahi|mein|me|tonight|now|today|at|in|with|more|less|zyada|kam|nahi|not|no|yes|haan|kambal|blankets?|jackets?|chahiye|need|needed|आज|रात|हैं|है|और|सब|सो|रहे|में|कंबल|चाहिए|नहीं|अभी|ivr',
].join('|')})$`, 'iu');

/** Masks every word that is not a number or a known check-in word: names, phone numbers, illnesses, addresses. */
export function redact(text: string) {
  return text.replace(/[\p{L}\p{M}\p{N}+@._'’-]+/gu, word => {
    const bare = word.replace(/^[._'’-]+|[._'’-]+$/g, '');
    if (!bare || KEEP.test(bare)) return word;
    const digits = bare.replace(/\D/g, '');
    return /^[\d०-९]+$/.test(bare) && bare.length <= 4 && digits.length <= 4 ? word : '•••';
  }).replace(/•••(?:[\s,]+•••)+/g, '•••');
}

/* ---------- Sealed fields ---------- */

/** Encrypts one field. `context` (city and field) must be the same to open it again. */
export interface FieldCipher {
  readonly name: 'kms' | 'local';
  seal(text: string, context: Record<string, string>): Promise<string>;
  open(sealed: string, context: Record<string, string>): Promise<string>;
}

/** Ties a sealed value to its city and field. On AWS, IAM also checks `tenant` against the caller's session. */
export const sealContext = (pk: string, field: string) => ({ tenant: pk.startsWith('t#') ? pk.split('#')[1] : 'ranchi', city: pk, field });

export const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));
export const fromBase64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));

/** The demo stand-in for KMS: AES-GCM with a key that stays on this device. */
export function localCipher(keyBytes: Uint8Array = globalThis.crypto.getRandomValues(new Uint8Array(32))): FieldCipher {
  const { subtle } = globalThis.crypto;
  const key = subtle.importKey('raw', keyBytes as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const aad = (c: Record<string, string>) => new TextEncoder().encode(JSON.stringify(Object.entries(c).sort(([a], [b]) => (a < b ? -1 : 1))));
  return {
    name: 'local',
    async seal(text, context) {
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const body = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(context) }, await key, new TextEncoder().encode(text)));
      return toBase64(Uint8Array.from([...iv, ...body]));
    },
    async open(sealed, context) {
      const all = fromBase64(sealed);
      return new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12), additionalData: aad(context) }, await key, all.slice(12)));
    },
  };
}

/* ---------- What each role is shown ---------- */

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replaces volunteers' names and ids everywhere in an answer with a number. */
export function pseudonymise<T>(value: T, volunteers: Volunteer[]): T {
  let text = JSON.stringify(value);
  volunteers.forEach((v, i) => {
    text = text.replace(new RegExp(`(?<![\\w-])${escape(v.id)}(?![\\w-])`, 'g'), `volunteer-${i + 1}`);
    if (!v.left) text = text.replace(new RegExp(`(?<![\\p{L}])${escape(JSON.stringify(v.name).slice(1, -1))}(?![\\p{L}])`, 'gu'), `Volunteer ${i + 1}`);
  });
  return JSON.parse(text) as T;
}

/** About 1 km: enough to see that someone is nearby. */
const rough = (x: number) => Math.round(x * 100) / 100;

export function minimise(state: State, actor: Actor | undefined): State {
  if (!actor || actor.role === 'coordinator') return state;
  const { inbox: _inbox, nightPlan, ...rest } = state;
  const s: State = { ...rest, ...(nightPlan?.status === 'approved' && { nightPlan: { ...nightPlan, decidedBy: undefined } }) };
  s.volunteers = s.volunteers.map(v => (v.id === actor.userId ? v : { ...v, lat: rough(v.lat), lng: rough(v.lng) }));
  return actor.role === 'viewer' ? pseudonymise(s, state.volunteers) : s;
}

/** Trims any answer the platform gives. Anything that is not a state or the journal passes through. */
export function minimiseAnswer(answer: unknown, actor: Actor | undefined, volunteers: Volunteer[]): unknown {
  if (!actor || actor.role === 'coordinator' || !answer || typeof answer !== 'object') return answer;
  const a = answer as Partial<State & EventsView> & { state?: State };
  if (a.bundles && a.volunteers && a.shelters) return minimise(answer as State, actor);
  if (a.state?.bundles) return { ...answer, state: minimise(a.state, actor) };
  return a.projections && actor.role === 'viewer' ? pseudonymise(answer, volunteers) : answer;
}

/** The same trimming for a live update. `undefined`: this screen should fetch instead. */
export function deltaFor<T extends { type: string; set?: { k: string; d: unknown }[] }>(delta: T, role: Role): T | undefined {
  if (role === 'coordinator' || !delta.set) return delta;
  if (role === 'viewer') return undefined;
  return { ...delta, set: delta.set.filter(x => !x.k.startsWith('INBOX#') && (x.k !== 'BRIEF' || (x.d as { status?: string }).status === 'approved')) };
}
