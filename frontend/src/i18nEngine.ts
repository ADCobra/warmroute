/*
 * Hindi for the sentences the engine writes (activity log, allocation reasons, re-plan triggers).
 * The engine stays English-only so Lambda, tests and the stored demo never change; the screen
 * translates each known sentence pattern. Names of people, shelters and places stay as they are.
 * Anything that matches no pattern is shown in English.
 */

const ITEM: Record<string, string> = { blanket: 'कंबल', jacket: 'जैकेट', blankets: 'कंबल', jackets: 'जैकेट' };
const item = (w: string) => ITEM[w] ?? w;
const CITY: Record<string, string> = { Ranchi: 'रांची', Dhanbad: 'धनबाद' };
const city = (w: string) => CITY[w] ?? w;

type Rule = [RegExp, (...m: string[]) => string];

// Fragments used inside larger sentences. Applied first.
const PARTS: Rule[] = [
  // "12/40 blankets" coverage
  [/(\d+)\/(\d+) (blanket|jacket)s/g, (_, c, n, i) => `${n} में से ${c} ${item(i)}`],
  // "B3 (5 blankets)"
  [/\b([BJ]\d+) \((\d+) (blanket|jacket)s\)/g, (_, id, q, i) => `${id} (${q} ${item(i)})`],
  // describe(): "6 children and 4 older adults, sleeping outdoors. 3.0 km from Doranda collection point."
  [/(\d+) children and (\d+) older adults, (sleeping outdoors|indoors)\. ([\d.]+) km from ([^.]+)\./g,
    (_, c, e, k, km, p) => `${c} बच्चे और ${e} बुज़ुर्ग, ${k === 'indoors' ? 'अंदर' : 'खुले में सो रहे'}। ${p} से ${km} किमी।`],
  // check-in summary: "30 people (6 children, 4 older adults, 20 other adults), sleeping outdoors."
  [/(\d+) people \((\d+) children, (\d+) older adults, (\d+) other adults\), (sleeping outdoors|indoors)\./g,
    (_, t, c, e, a, k) => `${t} लोग (${c} बच्चे, ${e} बुज़ुर्ग, ${a} अन्य वयस्क), ${k === 'indoors' ? 'अंदर' : 'खुले में सो रहे'}।`],
];

// Whole sentences.
const SENTENCES: Rule[] = [
  [/^(\w+) demo started with (\d+) blankets and (\d+) jackets\.$/, (_, c, b, j) => `${city(c)} डेमो ${b} कंबल और ${j} जैकेट के साथ शुरू हुआ।`],
  [/^(.+) claimed ([BJ]\d+ \(.+?\)) for (.+)\. Pick-up window: (\d+) minutes\.$/, (_, v, b, s, m) => `${v} ने ${s} के लिए ${b} लिया। उठाने का समय: ${m} मिनट।`],
  [/^(.+) picked up ([BJ]\d+ \(.+?\)), heading to (.+)\.$/, (_, v, b, s) => `${v} ने ${b} उठाया, ${s} की ओर जा रहे हैं।`],
  [/^(.+) delivered (\d+) (blanket|jacket)s to (.+)\.$/, (_, v, q, i, s) => `${v} ने ${s} पर ${q} ${item(i)} पहुँचाए।`],
  [/^(.+) cancelled ([BJ]\d+ \(.+?\)) mid-route; it goes back to its pick-up point\. It is open for another volunteer\.$/,
    (_, v, b) => `${v} ने रास्ते में ${b} रद्द किया; यह वापस पिकअप पॉइंट जाएगा। अब कोई और स्वयंसेवक इसे ले सकता है।`],
  [/^(.+) cancelled ([BJ]\d+ \(.+?\))\. It is open for another volunteer\.$/, (_, v, b) => `${v} ने ${b} रद्द किया। अब कोई और स्वयंसेवक इसे ले सकता है।`],
  [/^(.+) received (\d+) (blanket|jacket)s from another group\.$/, (_, s, q, i) => `${s} को दूसरे समूह से ${q} ${item(i)} मिले।`],
  [/^(.+) checked in: (.+)$/, (_, s, rest) => `${s} का चेक-इन: ${rest}`],
  [/^Tonight's forecast changed from (-?[\d.]+) °C to (-?[\d.]+) °C\.( Below 5 °C everyone needs 2 of each item\.)?$/,
    (_, a, b, cold) => `आज रात का पूर्वानुमान ${a} °C से बदलकर ${b} °C हुआ।${cold ? ' 5 °C से कम पर हर व्यक्ति को हर चीज़ के 2 चाहिए।' : ''}`],
  [/^Scheduled forecast check: tonight's minimum in (\w+) is (-?[\d.]+) °C \(was (-?[\d.]+) °C, ([\w-]+)\)\.(.*)$/,
    (_, c, now, was, src, rest) => `तय समय पर मौसम जाँच: आज रात ${city(c)} का न्यूनतम ${now} °C (पहले ${was} °C, ${src})।` +
      (rest.includes('Below 5') ? ' 5 °C से कम पर हर व्यक्ति को हर चीज़ के 2 चाहिए, इसलिए रात से पहले योजना बदल दी गई।' : ' रात से पहले योजना जाँच ली गई।')],
  [/^Nobody picked up ([BJ]\d+ \(.+?\)) within (\d+) minutes, so it is open again\.$/, (_, b, m) => `${m} मिनट में किसी ने ${b} नहीं उठाया, इसलिए यह फिर से खुला है।`],
  [/^A plan for tonight is drafted and waiting for a coordinator\.$/, () => 'आज रात की योजना लिख दी गई है और समन्वयक का इंतज़ार है।'],
  [/^A coordinator (approved|rejected) the plan for tonight\.$/, (_, d) => `समन्वयक ने आज रात की योजना ${d === 'approved' ? 'स्वीकार' : 'अस्वीकार'} की।`],
  [/^A volunteer’s name and location were erased at their request\.$/, () => 'एक स्वयंसेवक का नाम और जगह उनके कहने पर मिटा दिए गए।'],
  [/^Night plan (requested|drafted by AI|drafted by rules|approved|rejected)$/, (_, d) => ({ requested: 'रात की योजना माँगी गई', 'drafted by AI': 'AI ने रात की योजना लिखी', 'drafted by rules': 'नियमों ने रात की योजना लिखी', approved: 'रात की योजना स्वीकार हुई', rejected: 'रात की योजना अस्वीकार हुई' }[d]!)],
  [/^(\w+) minimum tonight: (-?[\d.]+) °C \(([\w-]+)\)\.$/, (_, c, t, src) => `आज रात ${city(c)} का न्यूनतम: ${t} °C (${src})।`],
  [/^Re-planned: moved (\d+) bundles? \((.+)\), kept (\d+) as they were\.$/,
    (_, n, list, k) => `योजना बदली: ${n} बंडल बदले (${list.replace(/is now spare/g, 'अब अतिरिक्त है')}), ${k} वैसे ही रहे।`],
  [/^Low stock: (.+) has only (\d+) of (\d+) (blanket|jacket)s covered\. Coordinators alerted( through Amazon SNS)?\.$/,
    (_, s, c, n, i, sns) => `कम स्टॉक: ${s} में ${n} में से सिर्फ़ ${c} ${item(i)} का इंतज़ाम है। समन्वयकों को${sns ? ' Amazon SNS से' : ''} सूचना भेजी गई।`],
  [/^(.+) added a delivery photo for ([BJ]\d+) at (.+)\.$/, (_, v, b, s) => `${v} ने ${s} पर ${b} की डिलीवरी फ़ोटो जोड़ी।`],
  // Allocation reasons
  [/^(.+) no longer needs it \((.+) after help from elsewhere\)\.$/, (_, s, cov) => `${s} को अब इसकी ज़रूरत नहीं (दूसरों की मदद के बाद ${cov})।`],
  [/^(Redirected: .+? after help from elsewhere\)\. )?(.+?) had the lowest coverage \((.+?)\)\. (.+)$/,
    (_, red, s, cov, d) => `${red ? 'रास्ता बदला: ' + translateEngine(red.replace(/^Redirected: /, '').trim()) + ' ' : ''}${s} का कवरेज सबसे कम था (${cov})। ${d}`],
  [/^Redirected from (.+?) \((.+?) without it\) to (.+?), which was further behind \((.+?)\)\. (.+)$/,
    (_, a, ca, b, cb, d) => `${a} (इसके बिना ${ca}) से ${b} भेजा गया, जो ज़्यादा पीछे था (${cb})। ${d}`],
  [/^Optimised plan: (.+?) gets it to raise the lowest coverage tonight \((.+?) planned\)\. (.+)$/,
    (_, s, cov, d) => `अनुकूलित योजना: ${s} को मिला ताकि आज रात का सबसे कम कवरेज बढ़े (${cov} तय)। ${d}`],
  // Planner summaries
  [/^Min-cost-flow optimiser found a fairer plan than the greedy rules\.$/, () => 'मिन-कॉस्ट-फ़्लो ऑप्टिमाइज़र ने सरल नियमों से ज़्यादा न्यायसंगत योजना खोजी।'],
  [/^Min-cost-flow optimiser: same fairness as the greedy rules with ([\d.]+) km less driving\.$/,
    (_, km) => `मिन-कॉस्ट-फ़्लो ऑप्टिमाइज़र: सरल नियमों जितनी ही न्यायसंगत, ${km} किमी कम ड्राइविंग।`],
  [/^Min-cost-flow optimiser improved priority tie-breaks at the same fairness\.$/, () => 'मिन-कॉस्ट-फ़्लो ऑप्टिमाइज़र ने उसी न्याय के साथ प्राथमिकता बेहतर की।'],
  [/^Min-cost-flow optimiser checked the plan: the greedy rules were already optimal\.$/, () => 'मिन-कॉस्ट-फ़्लो ऑप्टिमाइज़र ने जाँचा: सरल नियम पहले से सबसे अच्छे थे।'],
  [/^Greedy plan \(optimiser unavailable\)\.$/, () => 'सरल नियमों की योजना (ऑप्टिमाइज़र उपलब्ध नहीं)।'],
  [/^Still going to (.+?) \((.+?) planned\)\. (.+)$/, (_, s, cov, d) => `अब भी ${s} जा रहा है (${cov} तय)। ${d}`],
  // What if
  [/^Planning for a bad night moves (\d+) bundles? and cuts the bad-night shortfall from (\d+) to (\d+) items\.$/, (_, n, a, b) => `बुरी रात के लिए योजना बनाने पर ${n} बंडल बदलते हैं और बुरी रात की कमी ${a} से घटकर ${b} रह जाती है।`],
  [/^Planning for a bad night would move (\d+) bundles? without lowering the bad-night shortfall, so the current plan stands\.$/, (_, n) => `बुरी रात के लिए योजना बनाने पर ${n} बंडल बदलेंगे पर कमी नहीं घटेगी, इसलिए मौजूदा योजना ही रहेगी।`],
  [/^The current plan is already the robust one\.$/, () => 'मौजूदा योजना बुरी रात के लिए भी सबसे अच्छी है।'],
  // Status page
  [/^Working$/, () => 'काम कर रहा है'],
  [/^Not responding$/, () => 'जवाब नहीं मिल रहा'],
  [/^Up to date$/, () => 'ताज़ा है'],
  [/^Newest change waiting (\d+) s$/, (_, n) => `सबसे नया बदलाव ${n} सेकंड से इंतज़ार में`],
  [/^Updated (\d+) min ago$/, (_, n) => `${n} मिनट पहले अपडेट हुआ`],
  [/^Forecast service unreachable; using a typical night$/, () => 'मौसम सेवा नहीं मिली; सामान्य रात मानी गई है'],
  // Re-plan triggers
  [/^Outside donation of (\d+) (blanket|jacket)s to (.+)$/, (_, q, i, s) => `${s} को बाहर से ${q} ${item(i)} का दान`],
  [/^Forecast changed to (-?[\d.]+) °C$/, (_, t) => `पूर्वानुमान ${t} °C हुआ`],
  [/^Evening forecast check: tonight (-?[\d.]+) °C$/, (_, t) => `शाम की मौसम जाँच: आज रात ${t} °C`],
  [/^Check-in from (.+)$/, (_, s) => `${s} से चेक-इन`],
  [/^Claim on ([BJ]\d+) expired$/, (_, b) => `${b} का क्लेम समाप्त हुआ`],
  [/^Hourly forecast update$/, () => 'हर घंटे का मौसम अपडेट'],
  [/^(.+) (claimed|picked up|delivered|cancelled) ([BJ]\d+)( mid-route)?$/,
    (_, v, verb, b, mid) => `${v} ने ${b} ${{ claimed: 'लिया', 'picked up': 'उठाया', delivered: 'पहुँचाया', cancelled: mid ? 'रास्ते में रद्द किया' : 'रद्द किया' }[verb]}`],
];

/** Hindi version of an engine sentence, or the sentence unchanged when no pattern fits. */
export function translateEngine(text: string): string {
  let out = text;
  for (const [re, fn] of PARTS) out = out.replace(re, (...m) => fn(...(m.slice(0, -2) as string[])));
  for (const [re, fn] of SENTENCES) {
    const m = out.match(re);
    if (m) return fn(...(m as unknown as string[]));
  }
  return out;
}
