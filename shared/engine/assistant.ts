import type { Actor, AssistantReply, AssistantTurn, Item, State } from '../contract';
import { callTool, TOOLS, type DraftContext } from './nightplan';

/*
 * The chat helper (docs/adr/0022). It answers questions about tonight and about how to use the app.
 * It only reads: no tool here can claim, move or save anything, and what it knows is first trimmed to
 * what the caller's role may see. Claude on Amazon Bedrock answers when it is connected; otherwise, and
 * whenever the model's answer fails its checks, `rulesAnswer` below answers from the same facts.
 * Questions are not stored, and volunteers' names and phone numbers are masked before a model sees them.
 */
export const MAX_QUESTION = 300;

export interface AssistantContext extends DraftContext { actor?: Actor; lang: 'en' | 'hi'; history: AssistantTurn[] }
export type Answer = Omit<AssistantReply, 'lang'>;
export type Assistant = (question: string, ctx: AssistantContext) => Promise<Answer>;

/** Pages an answer may link to. The app turns the name into a link, so a model can never write one itself. */
export const PAGES = ['coordinator', 'volunteer', 'impact', 'nightplan', 'routes', 'integrations', 'whatif', 'insights', 'rewind', 'platform', 'privacy', 'developers', 'ops', 'experiments', 'costs', 'status', 'labels', 'race', 'start'] as const;
type Page = (typeof PAGES)[number];

/* ---------- How to use the app ---------- */

interface Topic { match: RegExp; pages: Page[]; en: string; hi: string }
/** Whole words for Latin letters; Devanagari endings change, so those match anywhere. */
const words = (latin: string, hindi = '') => new RegExp(`(?<![\\p{L}\\p{N}])(?:${latin})(?![\\p{L}\\p{N}])${hindi && `|${hindi}`}`, 'iu');

export const HELP: Topic[] = [
  { match: words('photos?|picture|tasveer', 'फ़ोटो|फोटो|तस्वीर'), pages: ['volunteer'],
    en: 'After you mark a bundle delivered on the Volunteer page, you can add a photo as proof. Show the place and the items, not people’s faces.',
    hi: 'स्वयंसेवक पेज पर बंडल पर “पहुँचाया गया” दबाने के बाद आप सबूत के लिए फ़ोटो जोड़ सकते हैं। जगह और सामान दिखाएँ, लोगों के चेहरे नहीं।' },
  { match: words('cancel|give up|release|drop out|can.?t (?:go|deliver)|radd', 'रद्द|नहीं जा सक'), pages: ['volunteer'],
    en: 'Open the Volunteer page, choose your name and cancel the bundle you hold. It opens again for someone else. A claim that is not picked up within 15 minutes also opens by itself.',
    hi: 'स्वयंसेवक पेज खोलें, अपना नाम चुनें और अपना बंडल रद्द करें। वह किसी और के लिए फिर खुल जाएगा। 15 मिनट में न उठाया गया बंडल भी अपने आप खुल जाता है।' },
  { match: words('offline|no (?:signal|internet|network)|without (?:signal|internet)|slow internet|2g|save data|network nahi', 'ऑफ़लाइन|ऑफलाइन|इंटरनेट|सिग्नल|नेटवर्क'), pages: ['volunteer'],
    en: 'You can keep tapping without signal. Claims, pick-ups and deliveries are saved on the phone and sent when the connection is back. For slow internet, press “Save data” at the top.',
    hi: 'सिग्नल न हो तब भी आप काम करते रहें। क्लेम, पिकअप और डिलीवरी फ़ोन में सहेजे जाते हैं और कनेक्शन आने पर भेज दिए जाते हैं। धीमे इंटरनेट के लिए ऊपर “डेटा बचाएँ” दबाएँ।' },
  { match: words('qr|labels?|scan|sticker', 'लेबल|स्कैन'), pages: ['labels'],
    en: 'Print a QR label for every bundle on the QR labels page. Volunteers scan it to claim and deliver, and donors scan it to follow their gift.',
    hi: 'QR लेबल पेज से हर बंडल का लेबल छापें। स्वयंसेवक उसे स्कैन करके बंडल लेते और पहुँचाते हैं, और दानदाता अपना दान देख सकते हैं।' },
  { match: words('whats ?app|ivr|keypad|phone line|feature phone', 'व्हाट्सऐप|व्हाट्सएप|कीपैड|फ़ोन लाइन'), pages: ['integrations'],
    en: 'A caretaker can send a WhatsApp message or press numbers on any phone. A coordinator then confirms the check-in. For now both are simulators in the app: no phone provider is connected.',
    hi: 'आश्रय संचालक व्हाट्सऐप संदेश भेज सकते हैं या किसी भी फ़ोन पर नंबर दबा सकते हैं। फिर समन्वयक पुष्टि करता है। अभी दोनों ऐप में नमूने के तौर पर हैं: कोई फ़ोन सेवा जुड़ी नहीं है।' },
  { match: words('check ?-?ins?|update (?:the )?(?:headcount|people|count)|send (?:the )?(?:headcount|count)|report (?:the )?(?:headcount|people)', 'चेक-?इन|गिनती (?:कैसे|भेज|बदल)'), pages: ['coordinator', 'integrations'],
    en: 'On the Coordinator page, press the shelter’s name and then “Shelter check-in”. Type a message such as “30 log, 6 bacche”, check the numbers and confirm. The plan updates after that.',
    hi: 'समन्वयक पेज पर आश्रय का नाम दबाएँ, फिर “आश्रय चेक-इन”। संदेश लिखें, जैसे “30 log, 6 bacche”, संख्या जाँचें और पक्का करें। उसके बाद योजना बदल जाती है।' },
  { match: words('donat\\w*|donors?|daan|give blankets', 'दान|दानदाता'), pages: ['coordinator', 'labels'],
    en: 'To record items another group brought, press the shelter’s name on the Coordinator page, then “Record donation from another group”, and enter the item and how many. The plan adjusts by itself.',
    hi: 'दूसरे समूह का लाया सामान दर्ज करने के लिए समन्वयक पेज पर आश्रय का नाम दबाएँ, फिर “दूसरे समूह का दान दर्ज करें”, और सामान व संख्या भरें। योजना अपने आप बदल जाती है।' },
  { match: words('rewind|history|replay|what happened|go back', 'पीछे|इतिहास|क्या हुआ'), pages: ['rewind'],
    en: 'The Rewind page shows every change tonight and lets you go back to any moment.',
    hi: '“रात को पीछे ले जाएँ” पेज पर आज रात का हर बदलाव दिखता है, और आप किसी भी पल पर लौटकर देख सकते हैं।' },
  { match: words('cost|costs|bill|price|aws bill|kharcha', 'ख़र्च|खर्च|लागत'), pages: ['costs'],
    en: 'The What it costs page shows this city’s bill so far and estimates for bigger use.',
    hi: '“कितना खर्च आता है” पेज पर इस शहर का अब तक का ख़र्च और ज़्यादा इस्तेमाल का अनुमान दिखता है।' },
  { match: words('privacy|erase|delete (?:my|a|the) (?:data|name|volunteer)|personal data|names? stored', 'निजता|गोपनीय|मिटा'), pages: ['privacy'],
    en: 'People in shelters are counted, never named. The Privacy page shows what is kept and lets a coordinator erase a volunteer’s details. What you type in this chat is not stored.',
    hi: 'आश्रय के लोगों की सिर्फ़ गिनती होती है, नाम नहीं लिखे जाते। निजता पेज पर दिखता है कि क्या रखा जाता है, और समन्वयक किसी स्वयंसेवक की जानकारी मिटा सकता है। इस चैट में लिखी बातें सहेजी नहीं जातीं।' },
  { match: words('roles?|permission|not allowed|switch (?:city|role)|change (?:city|role)|another city|cities', 'भूमिका|अनुमति|शहर बदल|दूसरा शहर'), pages: ['platform'],
    en: 'Use the Cities and roles page to switch city or to look as a coordinator, volunteer, shelter caretaker or viewer. Each role sees and does only what it needs.',
    hi: '“शहर और भूमिकाएँ” पेज पर शहर बदलें या समन्वयक, स्वयंसेवक, आश्रय संचालक या दर्शक के रूप में देखें। हर भूमिका को सिर्फ़ ज़रूरी चीज़ें दिखती हैं।' },
  { match: words('hindi|english|language|bhasha', 'भाषा|हिंदी|हिन्दी|अंग्रेज़ी'), pages: [],
    en: 'Press “हिंदी” or “English” at the top of any page to change the language. You can ask me in English, Hindi or Hinglish.',
    hi: 'भाषा बदलने के लिए किसी भी पेज के ऊपर “English” या “हिंदी” दबाएँ। आप मुझसे हिंदी, अंग्रेज़ी या हिंग्लिश में पूछ सकते हैं।' },
  { match: words('reset|start again|start over|fresh demo', 'रीसेट|फिर से शुरू'), pages: ['coordinator'],
    en: 'A coordinator can press “Reset demo data” on the Coordinator page. It only resets your own copy of the demo.',
    hi: 'समन्वयक पेज पर “डेमो डेटा रीसेट करें” दबाएँ। इससे सिर्फ़ आपकी अपनी डेमो कॉपी रीसेट होती है।' },
  { match: words('api|webhooks?|sdk|developers?|integrate', 'डेवलपर|वेबहुक'), pages: ['developers'],
    en: 'The For developers page has webhooks, a ready-made TypeScript client and the API file.',
    hi: 'डेवलपर पेज पर वेबहुक, तैयार TypeScript क्लाइंट और API फ़ाइल मिलती है।' },
  { match: words('csv|open data|download|export', 'डाउनलोड|ओपन डेटा'), pages: ['integrations'],
    en: 'The WhatsApp and phone page has open data: tonight’s need for each shelter as a CSV file, with no names in it.',
    hi: '“व्हाट्सऐप और फ़ोन” पेज पर ओपन डेटा है: हर आश्रय की आज रात की ज़रूरत CSV फ़ाइल में, बिना किसी नाम के।' },
  { match: words('story|demo|tour|judges?', 'कहानी|डेमो'), pages: ['start'],
    en: 'Press “Story mode” at the top to play a whole cold night step by step, or open the 60-second demo.',
    hi: 'ऊपर “कहानी मोड” दबाएँ और पूरी ठंडी रात एक-एक क़दम देखें, या 60 सेकंड का डेमो खोलें।' },
  { match: words('double|same bundle|two (?:people|volunteers)|race', 'एक ही बंडल|दो लोग'), pages: ['race'],
    en: 'Two people can never hold the same bundle. If both tap Claim at once, exactly one gets it and the other is offered the next closest one. Try it on the race page.',
    hi: 'एक बंडल कभी दो लोगों के पास नहीं जा सकता। दोनों एक साथ क्लेम दबाएँ तो सिर्फ़ एक को मिलता है और दूसरे को अगला सबसे पास का बंडल दिखता है। रेस पेज पर आज़माएँ।' },
  { match: words('pick ?-?up|picked|uthana', 'पिकअप|उठान|उठाऊ'), pages: ['volunteer'],
    en: 'After you claim a bundle, go to its collection point within 15 minutes and press “I’ve picked it up” on the Volunteer page.',
    hi: 'बंडल लेने के बाद 15 मिनट में उसके पिकअप पॉइंट पर जाएँ और स्वयंसेवक पेज पर “मैंने उठा लिया” दबाएँ।' },
  { match: words('claim|volunteer|how (?:do|can|to) (?:i |we )?(?:deliver|help)|deliver (?:a|the) bundle|madad|bundle kaise', 'क्लेम|स्वयंसेवक|बंडल कैसे|मदद कैसे'), pages: ['volunteer'],
    en: 'Open the Volunteer page and choose your name. Press Claim on a bundle, pick it up within 15 minutes, then mark it delivered at the shelter. I can’t claim or deliver for you.',
    hi: 'स्वयंसेवक पेज खोलें और अपना नाम चुनें। किसी बंडल पर “लें” दबाएँ, 15 मिनट में उठाएँ, और आश्रय पर पहुँचकर “पहुँचाया गया” दबाएँ। मैं आपकी ओर से क्लेम या डिलीवरी नहीं कर सकता।' },
  { match: words('approve|reject|night plan', 'मंज़ूर|मंजूर|रात की योजना'), pages: ['nightplan'],
    en: 'On the Plan for tonight page, press “Draft tonight’s plan”, read it, then approve or reject it. Nothing in it counts until a coordinator approves it.',
    hi: '“आज रात की योजना” पेज पर “आज रात की योजना लिखवाएँ” दबाएँ, पढ़ें, फिर मंज़ूर या नामंज़ूर करें। समन्वयक की मंज़ूरी के बिना वह लागू नहीं होती।' },
  { match: words('what (?:is|does) (?:warmroute|this app|this)|about (?:this|the) app|warmroute (?:kya|do)|ye app kya', 'यह ऐप|ये ऐप|क्या है यह'), pages: ['start', 'coordinator'],
    en: 'WarmRoute helps volunteers get donated blankets and jackets to the night shelters that need them most. It makes a fair plan, stops two people taking the same bundle, and re-plans when the weather or a headcount changes.',
    hi: 'WarmRoute दान में मिले कंबल और जैकेट उन रैन बसेरों तक पहुँचाने में मदद करता है जिन्हें सबसे ज़्यादा ज़रूरत है। यह न्यायपूर्ण योजना बनाता है, एक बंडल दो लोगों को नहीं देता, और मौसम या गिनती बदलने पर योजना फिर बनाता है।' },
];

const EMERGENCY = words('emergency|ambulance|unconscious|not breathing|can.?t breathe|heart attack|bleeding|hypothermia|frostbite|dying|collapsed|behosh|saans nahi', 'बेहोश|साँस नहीं|सांस नहीं|एम्बुलेंस|एंबुलेंस|आपातकाल|मर रह');
/** A person in danger gets the same answer at once, with or without a model. */
export const emergency = (question: string, lang: 'en' | 'hi'): Answer | undefined => EMERGENCY.test(question) ? {
  source: 'rules', pages: [], tools: [],
  text: lang === 'hi'
    ? 'अगर किसी की जान को ख़तरा है तो अभी 112 (आपातकालीन सेवा) या 108 (एम्बुलेंस) पर फ़ोन करें। मैं इलाज की सलाह नहीं दे सकता और न ही मदद भेज सकता हूँ।'
    : 'If someone is in danger, call 112 (emergency services) or 108 (ambulance) now. I can’t give medical advice or send help.',
} : undefined;

/* ---------- Reading the question ---------- */

const HINGLISH = words('kitn[aei]|kahan|kaha|kya|kaun|kaise|kab|kyu|kyun|kyon|hai|hain|aaj|raat|chahiye|mujhe|batao|bataiye|wahan|thand|mausam|log|agar|nahi|aur');
/** Answer in the language of the question; a question in plain English follows the app's setting. */
export const answerLang = (question: string, ui: 'en' | 'hi'): 'en' | 'hi' => (/\p{Script=Devanagari}/u.test(question) || HINGLISH.test(question) ? 'hi' : ui);

/** Known volunteers' names and anything like a phone number or an email never reach a model. */
export function maskQuestion(text: string, state: State): string {
  let out = text.replace(/\S+@\S+/g, '(email)').replace(/\+?\d[\d\s-]{7,}\d/g, '(phone number)');
  for (const v of state.volunteers) {
    if (v.left || v.name.length < 2) continue;
    out = out.replace(new RegExp(`(?<![\\p{L}])${v.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'giu'), 'a volunteer');
  }
  return out;
}

const COMMON = new Set(['night', 'shelter', 'camp', 'community', 'hall', 'footpath', 'rain', 'basera', 'road', 'more', 'desk', 'drop', 'box', 'collection', 'point', 'chowk']);
const DEVANAGARI: Record<string, string> = { स्टेशन: 'station', कोकर: 'kokar', लालपुर: 'lalpur', जंक्शन: 'junction', बैंक: 'bank', डोरंडा: 'doranda', फिरायालाल: 'firayalal', फ़िरायालाल: 'firayalal', हीरापुर: 'hirapur', मेसरा: 'mesra' };
function placeIn<T extends { name: string }>(question: string, places: T[], city: string): T | undefined {
  let q = question.toLowerCase();
  for (const [hi, en] of Object.entries(DEVANAGARI)) q = q.replaceAll(hi, en);
  const said = new Set(q.split(/[^\p{L}\p{M}\p{N}]+/u));
  return places.find(p => p.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).some(w => w.length >= 3 && !COMMON.has(w) && w !== city.toLowerCase() && said.has(w)));
}
const digits = (t: string) => t.replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966));

const ASK = {
  whatif: words('what if|agar|if it|suppose|drops? to|falls? to|colder', 'अगर|यदि'),
  why: words('why|kyu|kyun|kyon|reason|fair', 'क्यों|कारण|न्याय'),
  forecast: words('expect\\w*|predict\\w*|demand|how many (?:people )?will come|forecast of people|kitne aayenge', 'अनुमान|कितने लोग आए|आएँगे|आएंगे'),
  weather: words('weather|temperature|how cold|cold is|degrees?|forecast|minimum|thand|mausam|tapman', 'मौसम|तापमान|ठंड|डिग्री'),
  alerts: words('alerts?|warnings?|running low|low stock', 'चेतावनी|अलर्ट'),
  routes: words('routes?|drivers?|trips?|last delivery|rasta', 'रास्ता|रास्ते|ड्राइवर|रूट'),
  hours: words('open(?:ing)? (?:until|till|hours|time)|clos(?:e|es|ing)|what time|until when|kab tak|kab band', 'कब तक|बंद|समय'),
  first: words('first|priority|most urgent|worst|neediest|needs? (?:help |things |it )?(?:the )?most|lowest|sabse (?:pehle|zyada|kam)', 'सबसे पहले|सबसे ज़्यादा|सबसे ज्यादा|सबसे कम|प्राथमिकता'),
  points: words('collection points?|where (?:do|can) (?:i|we) (?:collect|pick)|pick ?-?up points?|drop box', 'पिकअप पॉइंट|कहाँ से'),
  people: words('how many (?:people|children|kids|elderly|persons)|headcount|people|children|elderly|kitne log|log', 'कितने लोग|लोग|बच्चे|बुज़ुर्ग|बुजुर्ग'),
  deliveries: words('how many (?:are |were |have been )?(?:bundles|delivered|deliveries)|delivered|on the way|in transit|bundles?|progress|status of deliver\\w*|pahunch\\w*', 'पहुँच|पहुंच|रास्ते में|बंडल'),
  stock: words('stock|left|short|shortage|missing|needs?|enough|blankets?|jackets?|coverage|covered|kambal|jacket|kitna|chahiye|kam', 'कंबल|जैकेट|स्टॉक|कमी|कम|ज़रूरत|जरूरत|चाहिए|सामान|बचा'),
  plan: words('plan|tonight|summary|overview|situation|what.?s happening|yojana|aaj raat', 'योजना|आज रात|हाल|स्थिति'),
  hello: words('hi|hello|hey|namaste|thanks?|thank you|help|shukriya|dhanyavaad', 'नमस्ते|धन्यवाद|शुक्रिया|मदद'),
};
const HOW = words('how (?:do|can|to|does)|where (?:do|can|is)|kaise|kahan', 'कैसे|कहाँ');
/** Words that ask for a figure. Without one, "how do I donate blankets" is a how-to question. */
const FIGURE = words('how (?:many|much)|left|short|stock|kitn[aei]', 'कितन|कमी|बचा');

/* ---------- Facts ---------- */

interface Tonight {
  minTempC: number; peopleInTotal: number; short: Record<Item, number>;
  shelters: { id: string; name: string; sleeping: string; people: number; children: number; elderly: number; coveragePercent: number; openUntil?: string; items: { item: Item; need: number; planned: number; short: number; delivered: number }[] }[];
}
const facts = (ctx: DraftContext) => callTool('tonight', {}, ctx) as Promise<Tonight>;
const may = (ctx: AssistantContext, ...roles: string[]) => !ctx.actor || roles.includes(ctx.actor.role);

/** What a model may look up, on top of the night plan's read-only tools. */
export const ASSISTANT_TOOLS = [
  ...TOOLS.filter(t => t.name !== 'submit_plan'),
  { name: 'bundles', description: 'Every bundle: item, quantity, status, where it is picked up, which shelter it goes to and why. Also low-stock alerts and opening hours of the collection points. Volunteers are never named.', strict: true,
    input_schema: { type: 'object' as const, properties: {}, required: [], additionalProperties: false } },
  { name: 'answer', description: 'Gives the final answer to the person. Call it once, last.', strict: true,
    input_schema: { type: 'object' as const, required: ['text', 'pages'], additionalProperties: false, properties: {
      text: { type: 'string', description: 'One to four short, plain sentences. No Markdown and no links.' },
      pages: { type: 'array', items: { type: 'string', enum: [...PAGES] }, description: 'At most 2 pages of the app that help with this question, or none' },
    } } },
];

export async function assistantTool(name: string, input: Record<string, unknown>, ctx: AssistantContext): Promise<unknown> {
  if ((name === 'what_if' || name === 'demand') && !may(ctx, 'coordinator', 'viewer')) throw new Error('This person’s role may not see that.');
  if (name === 'routes' && !may(ctx, 'coordinator')) throw new Error('Only coordinators see every route.');
  if (name !== 'bundles') return callTool(name, input, ctx);
  const s = ctx.state;
  const place = new Map([...s.points, ...s.shelters].map(x => [x.id, x.name]));
  const why = new Map(s.allocations.map(a => [a.bundleId, a.reason]));
  return {
    bundles: s.bundles.map(b => ({ id: b.id, item: b.item, quantity: b.quantity, status: b.status, pickUpAt: place.get(b.pointId), goesTo: b.shelterId ? place.get(b.shelterId) : null, why: why.get(b.id) })),
    alerts: (s.alerts ?? []).slice(0, 5).map(a => ({ shelter: place.get(a.shelterId), item: a.item, covered: a.covered, need: a.need })),
    collectionPoints: s.points.map(p => ({ name: p.name, open: p.open })),
  };
}

export const assistantPrompt = (ctx: AssistantContext) => `You are the helper inside WarmRoute, an app that gets donated blankets and jackets to winter night shelters in ${ctx.state.tenant?.city ?? 'Ranchi'}, India. The person asking is a ${ctx.actor?.role ?? 'coordinator'}.
Answer in ${ctx.lang === 'hi' ? 'simple spoken Hindi, in Devanagari' : 'plain English'}, in one to four short sentences, for someone standing outside at night with a phone. Then call the answer tool once.
Look up anything about tonight with the tools, and take every number from a tool result. Do not work out new ones. If the tools and the notes below do not have the answer, say you don't know.
You can only read. You cannot claim, deliver, donate, approve or change anything, so say which page to use instead.
Only answer questions about WarmRoute and tonight's relief work. Do not give medical advice: if someone may be in danger, tell the person to call 112, or 108 for an ambulance.
How the app works:
${HELP.map(h => `- ${h.en}${h.pages.length ? ` (pages: ${h.pages.join(', ')})` : ''}`).join('\n')}`;

/** Numbers of 10 or more in an answer that neither the tools, the notes nor the question gave. */
export function unsupportedNumbers(text: string, sources: unknown[]): number[] {
  const read = (t: string) => (digits(t).match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  const known = new Set(read(sources.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')));
  return [...new Set(read(text).filter(n => n >= 10 && !known.has(n)))];
}

/* ---------- Answers from fixed rules ---------- */

export const rulesAnswer: Assistant = async (question, ctx) => {
  // "And jackets?" or "what about Kokar?" makes sense only with the question before it.
  const before = question.trim().split(/\s+/).length <= 6 ? [...ctx.history].reverse().find(x => x.role === 'user')?.text : undefined;
  const continues = !!before && /^\s*(?:and|also|what about|how about|aur|और)(?![\p{L}])/iu.test(question);
  const first = (continues && await answerOnce(question, ctx, before)) || await answerOnce(question, ctx);
  if (first) return first;
  const again = before && !continues ? await answerOnce(question, ctx, before) : undefined;
  return again ?? {
    source: 'rules', pages: [], tools: [],
    text: ctx.lang === 'hi'
      ? 'माफ़ कीजिए, इसका जवाब मुझे नहीं पता। आप किसी आश्रय का स्टॉक, आज रात का मौसम, B1 जैसा कोई बंडल, या ऐप इस्तेमाल करने का तरीका पूछ सकते हैं।'
      : 'Sorry, I don’t know that one. You can ask about a shelter’s stock, tonight’s weather, a bundle such as B1, or how to use the app.',
  };
};

async function answerOnce(question: string, ctx: AssistantContext, before?: string): Promise<Answer | undefined> {
  const { state, lang } = ctx;
  const hi = lang === 'hi';
  const q = digits(question);
  const city = state.tenant?.city ?? 'Ranchi';
  // The newest question decides the place and item; the one before only says what was being asked.
  const about = before ? digits(before) : q;
  const pick = <T,>(find: (text: string) => T | undefined) => find(q) ?? (before ? find(about) : undefined);
  const shelter = pick(t => state.shelters.find(x => x.code && new RegExp(`(?:shelter|code|आश्रय|कोड)\\s*(?:no\\.?|number)?\\s*${x.code}(?!\\d)`, 'i').test(t)) ?? placeIn(t, state.shelters, city));
  const point = pick(t => placeIn(t, state.points, city));
  const bundleId = pick(t => t.match(/(?<![\p{L}\p{N}])([bj]\d{1,3})(?![\p{L}\p{N}])/iu)?.[1].toUpperCase());
  const item = pick((t): Item | undefined => { const b = words('blankets?|kambal', 'कंबल|कम्बल').test(t), j = words('jackets?', 'जैकेट').test(t); return b === j ? undefined : b ? 'blanket' : 'jacket'; });
  const asks = (k: keyof typeof ASK) => ASK[k].test(about);
  const reply = (en: string, hindi: string, pages: Page[] = [], tools: string[] = ['tonight']): Answer => ({ source: 'rules', text: hi ? hindi : en, pages, tools });
  const one = (x: Item, n: number) => (hi ? (x === 'blanket' ? 'कंबल' : 'जैकेट') : n === 1 ? x : `${x}s`);
  const both = (n: Record<Item, number>) => `${n.blanket} ${one('blanket', n.blanket)} ${hi ? 'और' : 'and'} ${n.jacket} ${one('jacket', n.jacket)}`;
  const coordinators = () => reply('Only coordinators can see that.', 'यह सिर्फ़ समन्वयक देख सकते हैं।', ['platform'], []);

  if (before && !shelter && !point && !bundleId && !item && !words('why|kyun|kyon', 'क्यों').test(q)) return undefined;

  // One bundle.
  if (bundleId) {
    const b = state.bundles.find(x => x.id === bundleId);
    if (!b) return reply(`There is no bundle called ${bundleId} tonight.`, `आज रात ${bundleId} नाम का कोई बंडल नहीं है।`, ['labels'], ['bundles']);
    const to = state.shelters.find(x => x.id === b.shelterId)?.name;
    const from = state.points.find(x => x.id === b.pointId)?.name ?? '';
    const what = `${b.quantity} ${one(b.item, b.quantity)}`;
    if ((ASK.why.test(q) || asks('why')) && to) {
      const reason = state.allocations.find(a => a.bundleId === b.id)?.reason;
      return reply(`${b.id} goes to ${to}.${reason ? ` Reason: ${reason.replace(/\.?$/, '.')}` : ''} The shelter with the lowest coverage gets the next bundle, and children, older people and people sleeping outdoors break ties.`,
        `${b.id} ${to} जा रहा है। सबसे कम सामान वाले आश्रय को अगला बंडल मिलता है, और बराबरी होने पर बच्चों, बुज़ुर्गों और खुले में सोने वालों को पहले। सही कारण समन्वयक पेज पर लिखा है।`, ['coordinator'], ['bundles']);
    }
    if (b.status === 'delivered') return reply(`${b.id} (${what}) was delivered to ${to}.`, `${b.id} (${what}) ${to} पहुँच चुका है।`, ['labels'], ['bundles']);
    if (b.status === 'in_transit') return reply(`${b.id} (${what}) has been picked up and is on its way to ${to}.`, `${b.id} (${what}) उठा लिया गया है और ${to} के रास्ते में है।`, ['volunteer'], ['bundles']);
    if (b.status === 'claimed') return reply(`A volunteer has claimed ${b.id} (${what}) for ${to}. It is waiting at ${from}.`, `एक स्वयंसेवक ने ${to} के लिए ${b.id} (${what}) लिया है। वह ${from} पर है।`, ['volunteer'], ['bundles']);
    return to ? reply(`${b.id} (${what}) is free to claim. It is at ${from} and goes to ${to}.`, `${b.id} (${what}) अभी कोई भी ले सकता है। वह ${from} पर है और ${to} जाना है।`, ['volunteer'], ['bundles'])
      : reply(`${b.id} (${what}) is a spare at ${from}, because every shelter is covered.`, `${b.id} (${what}) ${from} पर अतिरिक्त रखा है, क्योंकि हर आश्रय का इंतज़ाम हो चुका है।`, ['coordinator'], ['bundles']);
  }

  // How-to questions come before figures, unless the question clearly wants a figure or names a shelter.
  const topic = HELP.find(h => h.match.test(q));
  if (topic && !before && (HOW.test(q) || (!FIGURE.test(q) && !shelter && !asks('whatif') && !asks('deliveries') && !asks('forecast')))) return { source: 'rules', text: hi ? topic.hi : topic.en, pages: topic.pages, tools: [] };

  const now = await facts(ctx);
  const ranked = [...now.shelters].filter(x => x.people > 0).sort((a, b) => a.coveragePercent - b.coveragePercent || Number(b.sleeping === 'outdoors') - Number(a.sleeping === 'outdoors'));
  const mine = shelter && now.shelters.find(x => x.id === shelter.id);

  const degrees = q.match(/(?:minus\s*|-)?\d+(?:\.\d+)?/i)?.[0];
  if (asks('whatif')) {
    if (!may(ctx, 'coordinator', 'viewer')) return coordinators();
    if (!degrees) return reply('Tell me a temperature, such as “What if it drops to 3 degrees?”, or try it on the What if page.', 'तापमान बताइए, जैसे “अगर 3 डिग्री हो जाए तो?”, या “अगर ऐसा हो तो…” पेज पर आज़माएँ।', ['whatif'], []);
    const t = Math.max(-10, Math.min(30, /^(minus|-)/i.test(degrees) ? -Number(degrees.replace(/^\D+/, '')) : Number(degrees)));
    const r = await callTool('what_if', { minTempC: t }, ctx) as { peopleWarmNow: number; peopleWarmThen: number; people: number; itemsShortOnAverage: number };
    return reply(`At ${t} °C, ${r.peopleWarmThen} of ${r.people} people would have the blankets they need (now ${r.peopleWarmNow}), and about ${r.itemsShortOnAverage} items would be missing. This is a test on a copy; the real plan has not changed.`,
      `${t} °C पर ${r.people} में से ${r.peopleWarmThen} लोगों के पास ज़रूरत के कंबल होंगे (अभी ${r.peopleWarmNow}), और लगभग ${r.itemsShortOnAverage} सामान कम पड़ेगा। यह सिर्फ़ एक नक़ल पर जाँच है; असली योजना नहीं बदली।`, ['whatif'], ['what_if']);
  }
  if (asks('forecast') && !words('temperature|weather|mausam|thand', 'मौसम|तापमान|ठंड').test(about)) {
    if (!may(ctx, 'coordinator', 'viewer')) return coordinators();
    const rows = (await callTool('demand', {}, ctx) as { id: string; name: string; low: number; middle: number; high: number }[]).filter(x => !mine || x.id === mine.id);
    return reply(`Expected tonight: ${rows.map(x => `${x.name} about ${x.middle} (${x.low} to ${x.high})`).join('; ')}. This is learned from sample data of past nights.`,
      `आज रात का अनुमान: ${rows.map(x => `${x.name} में लगभग ${x.middle} (${x.low} से ${x.high})`).join('; ')}। यह पिछली रातों के नमूना डेटा से सीखा गया है।`, ['insights'], ['demand']);
  }
  if (asks('alerts')) {
    const low = now.shelters.flatMap(x => x.items.filter(i => i.need > 0 && i.planned / i.need < 0.5).map(i => ({ x, i })));
    return low.length ? reply(`Under half of what they need: ${low.map(({ x, i }) => `${x.name} (${i.planned} of ${i.need} ${one(i.item, 2)})`).join('; ')}.`, `ज़रूरत के आधे से कम सामान: ${low.map(({ x, i }) => `${x.name} (${i.need} में से ${i.planned} ${one(i.item, 2)})`).join('; ')}।`, ['coordinator'])
      : reply('No shelter is running low right now.', 'अभी किसी आश्रय में सामान बहुत कम नहीं है।', ['coordinator']);
  }
  if (asks('routes')) {
    if (!may(ctx, 'coordinator')) return reply('Your own route is on the Tonight’s routes page.', 'आपका अपना रास्ता “आज रात के रास्ते” पेज पर है।', ['routes'], []);
    const r = await callTool('routes', {}, ctx) as { km: number; drivers: number; lastDelivery: string | null; bundlesWithoutARoute: number };
    return r.drivers ? reply(`${r.drivers} driver${r.drivers === 1 ? '' : 's'} can do tonight’s deliveries in ${Math.round(r.km)} km. The last one finishes at ${r.lastDelivery}.${r.bundlesWithoutARoute ? ` ${r.bundlesWithoutARoute} bundles do not fit on any route.` : ''}`,
      `${r.drivers} ड्राइवर आज रात की डिलीवरी ${Math.round(r.km)} किमी में कर सकते हैं। आख़िरी ${r.lastDelivery} पर पूरी होगी।${r.bundlesWithoutARoute ? ` ${r.bundlesWithoutARoute} बंडल किसी रास्ते में नहीं आते।` : ''}`, ['routes'], ['routes'])
      : reply('There is nothing left to deliver.', 'पहुँचाने को कुछ नहीं बचा है।', ['routes'], ['routes']);
  }
  if (asks('hours')) {
    const place = shelter ?? point;
    const list = place ? [place] : [...state.points, ...state.shelters];
    const row = (x: { name: string; open?: { from: string; to: string } }) => (x.open ? (hi ? `${x.name}: ${x.open.from} से ${x.open.to}` : `${x.name}: ${x.open.from} to ${x.open.to}`) : `${x.name}: ${hi ? 'समय नहीं पता' : 'hours not known'}`);
    return reply(`Opening hours tonight. ${list.map(row).join('; ')}.`, `आज रात खुलने का समय। ${list.map(row).join('; ')}।`, ['routes'], ['bundles']);
  }
  if (asks('points') || (point && !shelter)) {
    const rows = state.points.filter(p => !point || p.id === point.id).map(p => ({ p, n: state.bundles.filter(b => b.pointId === p.id && b.status === 'available' && (!item || b.item === item)).length }));
    return reply(`Bundles waiting to be claimed: ${rows.map(({ p, n }) => `${p.name} has ${n}`).join(', ')}.`, `इंतज़ार में बंडल: ${rows.map(({ p, n }) => `${p.name} पर ${n}`).join(', ')}।`, ['volunteer'], ['bundles']);
  }
  if (mine && asks('why')) {
    return reply(`${mine.name} has ${mine.coveragePercent}% of what it needs. The shelter with the lowest coverage gets the next bundle, and children, older people and people sleeping outdoors break ties.`,
      `${mine.name} में ज़रूरत का ${mine.coveragePercent}% सामान है। सबसे कम सामान वाले आश्रय को अगला बंडल मिलता है, और बराबरी होने पर बच्चों, बुज़ुर्गों और खुले में सोने वालों को पहले।`, ['coordinator']);
  }
  if (asks('why')) {
    return reply('The shelter with the lowest coverage gets the next bundle. If two are equal, children, older people and people sleeping outdoors come first. The reason for each bundle is on the Coordinator page.',
      'सबसे कम सामान वाले आश्रय को अगला बंडल मिलता है। बराबरी होने पर बच्चे, बुज़ुर्ग और खुले में सोने वाले पहले आते हैं। हर बंडल का कारण समन्वयक पेज पर है।', ['coordinator'], []);
  }
  if (asks('first') && !mine && ranked[0]) {
    const f = ranked[0];
    return reply(`${f.name} needs help most. It has ${f.coveragePercent}% of what it needs${f.sleeping === 'outdoors' ? ', and people there sleep outdoors' : ''}.`,
      `सबसे ज़्यादा ज़रूरत ${f.name} को है। वहाँ ज़रूरत का ${f.coveragePercent}% सामान है${f.sleeping === 'outdoors' ? ', और लोग खुले में सो रहे हैं' : ''}।`, ['coordinator']);
  }
  if (asks('weather')) {
    const two = now.minTempC < 5;
    const from = state.forecast.source === 'open-meteo' ? ['from Open-Meteo', 'Open-Meteo से'] : state.forecast.source === 'demo' ? ['set by hand in this demo', 'इस डेमो में हाथ से डाला गया'] : ['a typical night, because the forecast service did not answer', 'सामान्य रात का, क्योंकि मौसम सेवा से जवाब नहीं मिला'];
    return reply(`Tonight’s minimum is ${now.minTempC} °C (${from[0]}). ${two ? 'Below 5 °C, so everyone needs two of each item.' : 'Everyone needs one of each item; below 5 °C that becomes two.'}`,
      `आज रात का न्यूनतम तापमान ${now.minTempC} °C है (${from[1]})। ${two ? '5 °C से कम है, इसलिए हर व्यक्ति को हर चीज़ के दो चाहिए।' : 'हर व्यक्ति को हर चीज़ का एक चाहिए; 5 °C से कम पर दो।'}`, ['coordinator']);
  }
  if (asks('people') && !item && !asks('deliveries')) {
    return mine ? reply(`${mine.name} has ${mine.people} people tonight, including ${mine.children} children and ${mine.elderly} older people. They sleep ${mine.sleeping}.`, `${mine.name} में आज रात ${mine.people} लोग हैं, जिनमें ${mine.children} बच्चे और ${mine.elderly} बुज़ुर्ग हैं। वे ${mine.sleeping === 'outdoors' ? 'खुले में' : 'अंदर'} सोते हैं।`, ['coordinator'])
      : reply(`${now.peopleInTotal} people are in ${now.shelters.length} shelters tonight: ${now.shelters.map(x => `${x.name} ${x.people}`).join(', ')}.`, `आज रात ${now.shelters.length} आश्रयों में ${now.peopleInTotal} लोग हैं: ${now.shelters.map(x => `${x.name} ${x.people}`).join(', ')}।`, ['coordinator']);
  }
  if (mine && (asks('stock') || asks('deliveries') || asks('plan') || asks('first') || q.trim().split(/\s+/).length <= 4)) {
    const rows = mine.items.filter(x => !item || x.item === item);
    return reply(`${mine.name}: ${rows.map(x => `${x.planned} of ${x.need} ${one(x.item, 2)} are delivered or planned${x.short ? `, ${x.short} short` : ''} (${x.delivered} delivered so far)`).join('; ')}.`,
      `${mine.name}: ${rows.map(x => `${x.need} में से ${x.planned} ${one(x.item, 2)} पहुँच गए या तय हैं${x.short ? `, ${x.short} कम हैं` : ''} (अब तक ${x.delivered} पहुँचे)`).join('; ')}।`, ['coordinator']);
  }
  if (asks('deliveries') && !FIGURE_SHORT.test(about)) {
    const n = (s: string) => state.bundles.filter(b => b.status === s && b.shelterId && (!item || b.item === item)).length;
    return reply(`Bundles tonight: ${n('delivered')} delivered, ${n('in_transit')} on the way, ${n('claimed')} claimed and ${n('available')} still free to claim.`,
      `आज रात के बंडल: ${n('delivered')} पहुँच गए, ${n('in_transit')} रास्ते में, ${n('claimed')} लिए गए और ${n('available')} अभी ख़ाली हैं।`, ['volunteer'], ['bundles']);
  }
  if (asks('stock')) {
    const each = now.shelters.map(x => ({ name: x.name, n: x.items.filter(i => !item || i.item === item).reduce((n, i) => n + i.short, 0) })).filter(x => x.n);
    const sum = (x: Item, k: 'need' | 'planned') => now.shelters.flatMap(y => y.items).filter(i => i.item === x).reduce((n, i) => n + i[k], 0);
    const kinds: Item[] = item ? [item] : ['blanket', 'jacket'];
    const total = kinds.map(x => (hi ? `${sum(x, 'need')} ${one(x, 2)} चाहिए, ${sum(x, 'planned')} पहुँच गए या तय हैं, ${now.short[x]} कम हैं` : `${sum(x, 'need')} ${one(x, 2)} needed, ${sum(x, 'planned')} delivered or planned, ${now.short[x]} short`)).join('; ');
    return each.length ? reply(`Tonight: ${total}. Still short by shelter: ${each.map(x => `${x.name} ${x.n}`).join(', ')}.`, `आज रात: ${total}। आश्रय के हिसाब से कमी: ${each.map(x => `${x.name} ${x.n}`).join(', ')}।`, ['coordinator'])
      : reply('There is enough for everyone tonight.', 'आज रात सबके लिए सामान काफ़ी है।', ['coordinator']);
  }
  if (asks('plan') && ranked[0]) {
    const short = now.short.blanket + now.short.jacket;
    return reply(`Tonight falls to ${now.minTempC} °C, and ${now.peopleInTotal} people are in ${now.shelters.length} shelters. Serve ${ranked[0].name} first: it has ${ranked[0].coveragePercent}% of what it needs. ${short ? `Still short: ${both(now.short)}.` : 'There is enough for everyone.'}`,
      `आज रात तापमान ${now.minTempC} °C तक जाएगा, और ${now.shelters.length} आश्रयों में ${now.peopleInTotal} लोग हैं। सबसे पहले ${ranked[0].name} जाएँ: वहाँ ज़रूरत का ${ranked[0].coveragePercent}% सामान है। ${short ? `अभी कम है: ${both(now.short)}।` : 'सबके लिए सामान काफ़ी है।'}`, ['nightplan', 'coordinator']);
  }
  if (topic && !before) return { source: 'rules', text: hi ? topic.hi : topic.en, pages: topic.pages, tools: [] };
  if (asks('hello')) return reply('Hello! Ask me what a shelter needs, how cold it will be, where a bundle is, or how to do something in the app.', 'नमस्ते! पूछिए कि किसी आश्रय को क्या चाहिए, कितनी ठंड होगी, कोई बंडल कहाँ है, या ऐप में कुछ कैसे करें।', [], []);
  return undefined;
}
const FIGURE_SHORT = words('left|short|shortage|missing|enough|stock|kam', 'कमी|कम|बचा');
