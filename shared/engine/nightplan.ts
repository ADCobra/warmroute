import { ITEMS, type Item, type NightPlan, type NightPlanText, type State, type TourPlan } from '../contract';
import { insights, whatIf } from './demand';
import { totalPeople } from './allocate';

/*
 * The night plan in words (docs/adr/0016). Claude on Amazon Bedrock looks things up with the read-only
 * tools below and then calls submit_plan; without Bedrock, rulesDraft writes it from the same tools.
 * Either way it is only a draft. It cannot claim, move or promise anything: a coordinator approves it,
 * and the one thing approval changes is that tonight's routes serve its `focus` shelters first.
 * Drivers are numbered and check-in texts are left out, so no personal data reaches the model.
 */
export const PROMPT_VERSION = 'night-plan-1';

export interface DraftContext { state: State; tours: () => Promise<TourPlan> }
export interface DraftContent { en: NightPlanText; hi: NightPlanText; focus: string[]; ask: Record<Item, number> }
export interface Drafted { content: DraftContent; source: NightPlan['source']; model?: string; tools: NightPlan['tools']; tokens?: NightPlan['tokens']; note?: string }
export type Drafter = (ctx: DraftContext) => Promise<Drafted>;

/** What a plan was written for: tonight's temperature and how many people are where. */
export const basisOf = (s: Pick<State, 'forecast' | 'shelters'>) => [`${s.forecast.minTempC}C`, ...s.shelters.map(x => `${x.id}:${totalPeople(x)}`)].join(' ');

const num = (description: string) => ({ type: 'integer', description });
const list = (description: string) => ({ type: 'array', items: { type: 'string' }, description });
const closed = (properties: Record<string, unknown>) => ({ type: 'object' as const, properties, required: Object.keys(properties), additionalProperties: false });
export const TOOLS = [
  { name: 'tonight', description: 'Tonight’s forecast, and for each shelter the headcount, what it needs and what is planned for it.', strict: true, input_schema: closed({}) },
  { name: 'what_if', description: 'Plans a copy of tonight with a different temperature or headcount. Returns the shortfall and the risk for each shelter. Changes nothing.', strict: true,
    input_schema: closed({ minTempC: num('Minimum temperature to try, in °C'), headcountPct: num('Change in headcount, in percent, from -50 to 100') }) },
  { name: 'demand', description: 'How many people each shelter can expect tonight, from past nights: low, middle and high estimate.', strict: true, input_schema: closed({}) },
  { name: 'routes', description: 'Tonight’s delivery routes: for each driver the stops, times and load. Drivers are numbered.', strict: true, input_schema: closed({}) },
  { name: 'submit_plan', description: 'Hands in the finished plan for the coordinator to read. Call it once, last.', strict: true,
    input_schema: closed({
      headline_en: { type: 'string', description: 'One short sentence in plain English' }, steps_en: list('3 to 6 short steps in plain English'),
      headline_hi: { type: 'string', description: 'The same sentence in simple spoken Hindi, in Devanagari' }, steps_hi: list('The same steps in Hindi, in the same order'),
      focus: list('Ids of the shelters to serve first, at most 2'), ask_blankets: num('Blankets still to ask donors for'), ask_jackets: num('Jackets still to ask donors for'),
    }) },
];

export const SYSTEM = `You help the coordinator of a winter relief network in India get ready for tonight. Volunteers carry blankets and jackets from collection points to shelters.
Use the tools to look at tonight, try a colder night, and check the routes. Then call submit_plan once.
Write for a tired person with one minute to read. Give short, concrete steps with shelter names, times and numbers, and say why a shelter comes first.
Take every number from a tool result. Do not work out new ones.
The software already decides which bundle goes where, so do not propose moving bundles. Do not give medical advice. If stock falls short, say so plainly.
The English and Hindi versions must say the same thing.`;

const shortOf = (s: State, item: Item) => s.statuses.filter(x => x.item === item).reduce((n, x) => n + Math.max(0, x.need - x.covered), 0);
const coverage = (s: State, id: string) => {
  const mine = s.statuses.filter(x => x.shelterId === id && x.need > 0);
  return mine.length ? mine.reduce((n, x) => n + Math.min(1, x.covered / x.need), 0) / mine.length : 1;
};

export async function callTool(name: string, input: Record<string, unknown>, { state, tours }: DraftContext): Promise<unknown> {
  if (name === 'tonight') {
    return {
      minTempC: state.forecast.minTempC, peopleInTotal: state.shelters.reduce((n, x) => n + totalPeople(x), 0),
      shelters: state.shelters.map(x => ({ id: x.id, name: x.name, sleeping: x.kind === 'outdoor' ? 'outdoors' : 'indoors', people: totalPeople(x), children: x.people.children, elderly: x.people.elderly,
        coveragePercent: Math.round(coverage(state, x.id) * 100), openUntil: x.open?.to,
        items: state.statuses.filter(y => y.shelterId === x.id).map(y => ({ item: y.item, need: y.need, planned: Math.min(y.need, y.covered), short: Math.max(0, y.need - y.covered), delivered: y.delivered })) })),
      short: Object.fromEntries(ITEMS.map(i => [i, shortOf(state, i)])),
    };
  }
  if (name === 'what_if') {
    const n = (x: unknown, lo: number, hi: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : undefined);
    const r = whatIf(state, { minTempC: n(input.minTempC, -10, 30), headcountPct: n(input.headcountPct, -50, 100), scenarios: 200 });
    return { peopleWarmNow: r.baseline.peopleWarm, peopleWarmThen: r.whatIf.peopleWarm, people: r.whatIf.people, itemsShortOnAverage: r.risk.expectedShort, itemsShortOnABadNight: r.risk.p90Short,
      shelters: r.risk.shelters.map(x => ({ id: x.shelterId, name: x.name, chanceOfRunningLowPercent: Math.round(x.pLow * 100) })) };
  }
  if (name === 'demand') return insights(state).forecast.map(x => ({ id: x.shelterId, name: x.name, low: x.p10, middle: x.p50, high: x.p90, tonight: x.tonight }));
  if (name === 'routes') {
    const plan = await tours();
    const busy = plan.tours.filter(x => x.stops.length);
    return { km: plan.km, drivers: busy.length, bundlesWithoutARoute: plan.unserved.length, lastDelivery: busy.map(x => x.finish).sort().at(-1) ?? null,
      routes: busy.map((x, i) => ({ driver: i + 1, vehicle: x.vehicle, finish: x.finish, stops: x.stops.map(y => ({ do: y.kind, at: y.name, time: y.arrive, items: y.items })) })) };
  }
  throw new Error(`Unknown tool: ${name}`);
}

/** Checks a submitted plan's shape. Returns what is wrong, or the content. */
export function readPlan(x: Record<string, unknown>, state: State): DraftContent | string {
  const text = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
  const steps = (v: unknown) => Array.isArray(v) && v.length >= 2 && v.length <= 8 && v.every(y => text(y, 400));
  const count = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000;
  if (!text(x.headline_en, 240) || !text(x.headline_hi, 240)) return 'headline_en and headline_hi must be one short sentence each.';
  if (!steps(x.steps_en) || !steps(x.steps_hi)) return 'steps_en and steps_hi must have 3 to 6 short steps.';
  if ((x.steps_en as string[]).length !== (x.steps_hi as string[]).length) return 'The English and Hindi versions must have the same number of steps.';
  if (!/\p{Script=Devanagari}/u.test(`${x.headline_hi}`)) return 'headline_hi must be written in Devanagari.';
  if (!Array.isArray(x.focus) || x.focus.length > 2 || x.focus.some(id => !state.shelters.some(s => s.id === id))) return 'focus must hold at most 2 shelter ids from the tonight tool.';
  if (!count(x.ask_blankets) || !count(x.ask_jackets)) return 'ask_blankets and ask_jackets must be whole numbers.';
  return { en: { headline: x.headline_en as string, steps: x.steps_en as string[] }, hi: { headline: x.headline_hi as string, steps: x.steps_hi as string[] },
    focus: x.focus as string[], ask: { blanket: x.ask_blankets as number, jacket: x.ask_jackets as number } };
}

const digits = (t: string) => t.replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966));
const numbersIn = (t: string) => (digits(t).match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
/** Numbers of 10 or more in the plan that no tool ever gave. Smaller ones are often plain counting. */
export function unsupported(content: DraftContent, sources: unknown[]): number[] {
  const known = new Set(numbersIn(JSON.stringify(sources)));
  const said = numbersIn([content.en, content.hi].flatMap(x => [x.headline, ...x.steps]).join(' ')).concat(content.ask.blanket, content.ask.jacket);
  return [...new Set(said.filter(n => n >= 10 && !known.has(n)))];
}

/** The same plan from fixed rules: used without Bedrock, with the flag off, and when the model's draft fails its checks. */
export const rulesDraft: Drafter = async ctx => {
  const { state } = ctx;
  const plan = await ctx.tours();
  const t = state.forecast.minTempC;
  const colder = Math.round((t - 3) * 10) / 10;
  const risk = whatIf(state, { minTempC: colder, scenarios: 200 });
  const people = state.shelters.reduce((n, x) => n + totalPeople(x), 0);
  const ranked = [...state.shelters].filter(x => totalPeople(x) > 0).sort((a, b) => coverage(state, a.id) - coverage(state, b.id) || Number(b.kind === 'outdoor') - Number(a.kind === 'outdoor'));
  const first = ranked[0];
  const ask: Record<Item, number> = { blanket: shortOf(state, 'blanket'), jacket: shortOf(state, 'jacket') };
  const busy = plan.tours.filter(x => x.stops.length);
  const starts = busy.map(x => x.stops[0].arrive).sort()[0];
  const ends = busy.map(x => x.finish).sort().at(-1);
  const short = ask.blanket + ask.jacket;
  const en: string[] = [], hi: string[] = [];
  const say = (e: string, h: string) => { en.push(e); hi.push(h); };
  if (first) {
    const pct = Math.round(coverage(state, first.id) * 100);
    const out = first.kind === 'outdoor';
    say(`Serve ${first.name} first. It has ${pct}% of what it needs${out ? ', and people there sleep outdoors' : ''}.`,
      `सबसे पहले ${first.name} जाएँ। वहाँ ज़रूरत का ${pct}% सामान है${out ? ', और लोग खुले में सो रहे हैं' : ''}।`);
  }
  if (busy.length) say(`Send out ${busy.length} driver${busy.length === 1 ? '' : 's'}. The first pick-up is at ${starts} and the last delivery at ${ends}.`, `${busy.length} ड्राइवर भेजें। पहला सामान ${starts} पर उठेगा और आख़िरी डिलीवरी ${ends} पर होगी।`);
  else say('There is nothing left to deliver.', 'पहुँचाने को कुछ नहीं बचा है।');
  if (plan.unserved.length) say(`${plan.unserved.length} bundles do not fit on any route. Ask for one more driver.`, `${plan.unserved.length} बंडल किसी रास्ते में नहीं आते। एक और ड्राइवर माँगें।`);
  if (short) say(`Ask donors for ${ask.blanket} more blankets and ${ask.jacket} more jackets. The stock does not cover everyone.`, `दानदाताओं से ${ask.blanket} और कंबल तथा ${ask.jacket} और जैकेट माँगें। अभी का सामान सबके लिए काफ़ी नहीं है।`);
  else say('There is enough stock for everyone.', 'सबके लिए सामान काफ़ी है।');
  say(`Check the forecast again at 22:00. At ${colder} °C about ${risk.risk.expectedShort} items would be missing.`, `22:00 बजे मौसम फिर देखें। ${colder} °C पर लगभग ${risk.risk.expectedShort} सामान कम पड़ेगा।`);
  return {
    source: 'rules', tools: [{ name: 'tonight', input: {} }, { name: 'routes', input: {} }, { name: 'what_if', input: { minTempC: colder } }],
    content: {
      en: { headline: `Tonight falls to ${t} °C, and ${people} people are in ${state.shelters.length} shelters.`, steps: en },
      hi: { headline: `आज रात तापमान ${t} °C तक जाएगा, और ${state.shelters.length} आश्रयों में ${people} लोग हैं।`, steps: hi },
      focus: ranked.filter(x => coverage(state, x.id) < 1).slice(0, 1).map(x => x.id), ask,
    },
  };
};
