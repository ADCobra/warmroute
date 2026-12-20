import { ITEMS, type OpenShelter, type People, type Shelter, type ShelterKind, type State } from '../contract';
import { totalPeople } from './allocate';
import { rulesParser, summarize } from './checkin';
import type { CheckinParser } from './types';

/*
 * Check-ins from shelters without a smartphone app, and open data for government relief cells.
 *
 * WhatsApp: the caretaker sends "<shelter code> <message>", e.g. "11 aaj raat 30 log, 6 bacche".
 *   The same reader as the in-app check-in (Claude on Amazon Bedrock, or the keyword parser) turns it
 *   into headcounts, and it waits in the coordinator's inbox; nothing changes until a person confirms.
 * Phone line (IVR, e.g. Amazon Connect or Exotel): the caller keys "<code>*<people>*<children>*<elderly>*<1 if outside>#".
 * Webhooks are signed with HMAC-SHA256 over the raw body when INTEGRATION_SECRET is set.
 */

export function maskPhone(from: string) {
  const d = from.replace(/[^\d+]/g, '');
  return d.length < 8 ? 'unknown' : `${d.slice(0, 4)}xxxxx${d.slice(-3)}`;
}

function byCode(state: State, code: string | undefined) {
  return code ? state.shelters.find(s => s.code === code) : undefined;
}

export interface IncomingCheckin {
  shelter: Shelter;
  people: People;
  kind: ShelterKind;
  summary: string;
  text: string;
  source: 'bedrock' | 'rules' | 'keypad';
}

export async function readWhatsApp(state: State, text: string, parse: CheckinParser = rulesParser):
  Promise<{ ok: true; checkin: IncomingCheckin; reply: string } | { ok: false; reply: string }> {
  const m = text.trim().match(/^#?(\d{2})\b[\s,:-]*(.*)$/s);
  const shelter = byCode(state, m?.[1]);
  const codes = state.shelters.map(s => `${s.code} = ${s.name}`).join(', ');
  if (!shelter || !m) {
    return { ok: false, reply: `Namaste! Start with your shelter code, then the count. Example: "11 aaj raat 30 log, 6 bacche, 4 buzurg". Codes: ${codes}.` };
  }
  const body = m[2].trim();
  if (!body) return { ok: false, reply: `Got the code for ${shelter.name}. Now send how many people are there tonight.` };
  const read = await parse(body, shelter);
  return {
    ok: true,
    checkin: { shelter, people: read.people, kind: read.kind, summary: read.summary, text: body, source: read.source },
    reply: `Thank you. ${shelter.name}: ${read.summary} A coordinator will confirm it shortly. / धन्यवाद, समन्वयक जल्द पुष्टि करेंगे।`,
  };
}

export function readIvr(state: State, digits: string):
  { ok: true; checkin: IncomingCheckin; say: string } | { ok: false; say: string } {
  const parts = digits.replace(/#$/, '').split('*').map(x => x.trim());
  const shelter = byCode(state, parts[0]);
  const nums = parts.slice(1).map(Number);
  if (!shelter) return { ok: false, say: 'Please key your two-digit shelter code, then star, then the number of people, then hash.' };
  if (nums.length < 1 || nums.some(n => !Number.isInteger(n) || n < 0 || n > 2000)) {
    return { ok: false, say: `${shelter.name}. Please key the number of people tonight, then hash.` };
  }
  const [total, children = 0, elderly = 0, outside = shelter.kind === 'outdoor' ? 1 : 0] = nums;
  if (children + elderly > total) return { ok: false, say: 'Children and elderly together cannot be more than the total. Please try again.' };
  const people: People = { adults: total - children - elderly, children, elderly };
  const kind: ShelterKind = outside ? 'outdoor' : 'indoor';
  const summary = summarize(people, kind);
  return {
    ok: true,
    checkin: { shelter, people, kind, summary, text: `IVR: ${digits}`, source: 'keypad' },
    say: `Thank you. ${shelter.name}: ${total} people, ${children} children, ${elderly} elderly. A coordinator will confirm.`,
  };
}

/** HMAC-SHA256 of the raw request body, hex. Works in Lambda (Node 22) and in browsers. */
export async function sign(secret: string, body: string) {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(body));
  return [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function verify(secret: string | undefined, body: string, signature: string | undefined) {
  if (!secret) return true; // demo mode: no secret configured
  if (!signature) return false;
  const expected = await sign(secret, body);
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

/* ---------- Open data (CC BY 4.0): no names of people, no volunteer details ---------- */

export function openShelters(state: State): OpenShelter[] {
  return state.shelters.map(s => {
    const st = (item: string) => state.statuses.find(x => x.shelterId === s.id && x.item === item);
    const rec = (f: (item: string) => number) => Object.fromEntries(ITEMS.map(i => [i, f(i)])) as OpenShelter['need'];
    return {
      id: s.id, name: s.name, lat: s.lat, lng: s.lng, kind: s.kind, people: totalPeople(s),
      need: rec(i => st(i)?.need ?? 0),
      covered: rec(i => Math.min(st(i)?.covered ?? 0, st(i)?.need ?? 0)),
      shortfall: rec(i => Math.max(0, (st(i)?.need ?? 0) - (st(i)?.covered ?? 0))),
      updatedAt: state.updatedAt,
    };
  });
}

export function openCsv(state: State) {
  const head = 'shelter_id,name,lat,lng,kind,people,blankets_needed,blankets_covered,jackets_needed,jackets_covered,updated_at';
  const q = (x: string) => `"${x.replace(/"/g, '""')}"`;
  return [head, ...openShelters(state).map(s =>
    [s.id, q(s.name), s.lat, s.lng, s.kind, s.people, s.need.blanket, s.covered.blanket, s.need.jacket, s.covered.jacket, s.updatedAt].join(','))].join('\n') + '\n';
}

export async function sha256(text: string) {
  const h = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}
