import type { People, Shelter, ShelterKind } from '../contract';
import type { CheckinParser } from './types';

/*
 * Keyword reader for shelter check-ins in English, Hinglish or Hindi, e.g.
 *   "aaj raat 30 log hain, 6 bacche, 4 buzurg, sab bahar so rahe"
 * Used when Amazon Bedrock is unavailable (and by the in-browser demo).
 * Anything it can't find keeps the shelter's current value.
 */

const WORDS: Record<string, number> = {
  ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5,
  chhe: 6, chhah: 6, che: 6, six: 6, saat: 7, seven: 7, aath: 8, eight: 8, nau: 9, nine: 9, das: 10, dus: 10, ten: 10,
  gyarah: 11, eleven: 11, barah: 12, baarah: 12, twelve: 12, pandrah: 15, fifteen: 15, bees: 20, twenty: 20,
  pachees: 25, pachchis: 25, tees: 30, thirty: 30, chalis: 40, chaalis: 40, forty: 40, pachas: 50, pachaas: 50, fifty: 50,
  'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10, 'बीस': 20, 'तीस': 30,
};

const KEYS: Record<'children' | 'elderly' | 'adults' | 'total', RegExp> = {
  children: /^(bacch?e|bachh?e|bacch?a|bachch?e|bachcha|kids?|children|child|बच्चे|बच्चा)$/,
  elderly: /^(buzurg|bujurg|budhe|boodhe|budhi|elderly|old|older|seniors?|बुजुर्ग|बुज़ुर्ग|बूढ़े)$/,
  adults: /^(adults?|aadmi|mard|aurat|auratein|men|women|bade|बड़े|आदमी|औरतें)$/,
  total: /^(log|logon|log\.|people|persons|total|kul|लोग|लोगों)$/,
};

const OUTDOOR = /(bahar|baahar|footpath|outdoors?|outside|khule|sadak|बाहर|फुटपाथ)/;
const INDOOR = /(andar|indoors?|inside|hall|अंदर|भीतर)/;

function num(token: string | undefined): number | undefined {
  if (!token) return undefined;
  const t = token.replace(/[०-९]/g, d => String('०१२३४५६७८९'.indexOf(d)));
  if (/^\d{1,4}$/.test(t)) return Number(t);
  return WORDS[t];
}

export function readCheckin(text: string, current: Pick<Shelter, 'people' | 'kind'>) {
  const tokens = text.toLowerCase().split(/[\s,.;:!?()\-–]+/).filter(Boolean);
  const found: Partial<Record<keyof typeof KEYS, number>> = {};
  tokens.forEach((tok, i) => {
    for (const [key, re] of Object.entries(KEYS) as [keyof typeof KEYS, RegExp][]) {
      if (!re.test(tok) || found[key] !== undefined) continue;
      const n = num(tokens[i - 1]) ?? num(tokens[i + 1]);
      if (n !== undefined) found[key] = n;
    }
  });
  const people: People = { ...current.people };
  if (found.children !== undefined) people.children = found.children;
  if (found.elderly !== undefined) people.elderly = found.elderly;
  if (found.adults !== undefined) people.adults = found.adults;
  else if (found.total !== undefined) people.adults = Math.max(0, found.total - people.children - people.elderly);
  const kind: ShelterKind = OUTDOOR.test(text.toLowerCase()) ? 'outdoor' : INDOOR.test(text.toLowerCase()) ? 'indoor' : current.kind;
  return { people, kind, summary: summarize(people, kind) };
}

export function summarize(people: People, kind: ShelterKind) {
  const total = people.adults + people.children + people.elderly;
  return `${total} people (${people.children} children, ${people.elderly} older adults, ${people.adults} other adults), ` +
    `${kind === 'outdoor' ? 'sleeping outdoors' : 'indoors'}.`;
}

export const rulesParser: CheckinParser = async (text, shelter) => ({ ...readCheckin(text, shelter), source: 'rules' });

/** Clamp and validate headcounts from any source. */
export function validPeople(p: unknown): People | undefined {
  if (!p || typeof p !== 'object') return undefined;
  const out: Partial<People> = {};
  for (const k of ['adults', 'children', 'elderly'] as const) {
    const v = (p as Record<string, unknown>)[k];
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > 5000) return undefined;
    out[k] = v;
  }
  return out as People;
}
