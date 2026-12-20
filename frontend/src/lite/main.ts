import type { LiteView } from '../../../shared/contract';
import { enqueue, flushBatch, isOffline, OfflineError, queued, type QueuedKind } from '../offline';
import { identity, identityHeaders } from '../identity';
import { sandbox } from '../sandbox';

/*
 * The lightest volunteer page, for 2G: no React, map, fonts or photos. It reads GET /lite (about 1 KB) and
 * shares the offline queue with the full app, so a tap made here is safe without signal too.
 */
const API = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';
const HI: Record<string, string> = {
  'Your bundles': 'आपके बंडल', 'Near you': 'आपके पास', 'Nothing yet.': 'अभी कुछ नहीं।', 'Nothing open right now.': 'अभी कुछ खाली नहीं।', blankets: 'कंबल', jackets: 'जैकेट',
  'I take it': 'मैं लूँगा/लूँगी', 'Picked up': 'उठा लिया', Delivered: 'पहुँचा दिया', 'Can’t make it': 'नहीं आ सकते', Refresh: 'ताज़ा करें', 'Who are you?': 'आप कौन हैं?',
  'Saved. It will be sent when there is signal.': 'सहेजा गया। सिग्नल आने पर भेजा जाएगा।', 'Someone else took it first.': 'किसी और ने पहले ले लिया।', 'Done.': 'हो गया।',
  'No signal. Showing the last copy.': 'सिग्नल नहीं। पिछली जानकारी दिख रही है।', 'Tonight {n} °C': 'आज रात {n} °C', 'Waiting to be sent: {n}': 'भेजने का इंतज़ार: {n}', 'Full version': 'पूरा संस्करण',
  'Something went wrong. Try again.': 'कुछ गड़बड़ हुई। फिर कोशिश करें।', '{n} km away': '{n} किमी दूर',
};
let lang = localStorage.getItem('warmroute.lang') === 'hi' ? 'hi' : 'en';
const t = (s: string, n: string | number = '') => ((lang === 'hi' && HI[s]) || s).replace('{n}', String(n));
/** The demo's volunteers. With sign-in, the id comes from the token and this list is not shown. */
const PEOPLE: [string, string][] = JSON.parse(import.meta.env.VITE_LITE_PEOPLE ?? '[["vol-riya","Riya"],["vol-aman","Aman"],["vol-sana","Sana"],["vol-kabir","Kabir"]]');
const ME = 'warmroute.lite.me', SAVED = `warmroute.lite.${sandbox}`;
// Dhanbad's demo network has only the first two.
if (identity().tenant === 'dhanbad') PEOPLE.length = 2;
let me = identity().userId ?? localStorage.getItem(ME) ?? PEOPLE[0][0];
if (!identity().userId && !PEOPLE.some(([id]) => id === me)) me = PEOPLE[0][0];
let view: LiteView | null = JSON.parse(localStorage.getItem(SAVED) ?? 'null');
let note = '';
let busy = false;

async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  if (isOffline()) throw new OfflineError();
  const headers = { ...identityHeaders(), 'x-warmroute-role': 'volunteer', 'x-warmroute-user': me, 'x-warmroute-tenant': identity().tenant };
  if (!API) {
    const { mockRequest } = await import('../mock/mockApi');
    const r = await mockRequest(method, path, body ? JSON.stringify(body) : undefined, sandbox, headers);
    return { status: r.statusCode, data: JSON.parse(r.body) };
  }
  let r: Response;
  try {
    r = await fetch(API + path, { method, body: body ? JSON.stringify(body) : undefined, headers: { ...headers, 'x-warmroute-sandbox': sandbox, ...(body ? { 'Content-Type': 'application/json' } : {}) } });
  } catch {
    throw new OfflineError();
  }
  return { status: r.status, data: await r.json() };
}

async function load() {
  try {
    const r = await call<LiteView>('GET', '/lite');
    if (r.status !== 200) throw new Error();
    view = r.data;
    localStorage.setItem(SAVED, JSON.stringify(view));
  } catch (e) {
    note = e instanceof OfflineError ? t('No signal. Showing the last copy.') : t('Something went wrong. Try again.');
  }
}
async function tap(kind: QueuedKind, bundleId: string) {
  if (busy) return;
  busy = true;
  draw();
  const requestId = crypto.randomUUID();
  try {
    const r = await call('POST', `/bundles/${bundleId}/${kind}`, { volunteerId: me, requestId });
    note = r.status === 200 ? t('Done.') : r.status === 409 ? t('Someone else took it first.') : t('Something went wrong. Try again.');
    await load();
  } catch (e) {
    if (e instanceof OfflineError) {
      enqueue({ kind, bundleId, volunteerId: me, requestId });
      note = t('Saved. It will be sent when there is signal.');
    } else note = t('Something went wrong. Try again.');
  }
  busy = false;
  draw();
}
async function send() {
  if (isOffline() || !queued().length) return;
  await flushBatch(async (ops) => {
    const r = await call<Awaited<ReturnType<Parameters<typeof flushBatch>[0]>>>('POST', '/sync', { deviceId: 'lite', ops: ops.map(({ kind, bundleId, volunteerId, requestId, hlc }) => ({ kind, bundleId, volunteerId, requestId, hlc })) });
    if (r.status !== 200) throw new Error('SYNC');
    return r.data;
  }).catch(() => {});
  await load();
  draw();
}

function el(tag: string, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
const button = (label: string, kind: QueuedKind, id: string, go = true) =>
  el('button', { className: go ? 'go' : '', disabled: busy, onclick: () => void tap(kind, id), ariaLabel: `${label}: ${id}` }, label);

function row(b: LiteView['b'][number]) {
  const [id, item, n, from, to, status] = b;
  const place = (x: string) => view!.p[x]?.[0] ?? x;
  const li = el('li', {}, el('b', {}, `${n} ${t(item === 'b' ? 'blankets' : 'jackets')}`), ` (${id})`, el('div', {}, `${place(from)} → ${place(to)}`));
  const waiting = queued().some((a) => a.bundleId === id);
  if (waiting) li.append(el('div', { className: 's' }, t('Saved. It will be sent when there is signal.')));
  else if (status === 'a') li.append(button(t('I take it'), 'claim', id));
  else li.append(status === 'c' ? button(t('Picked up'), 'pickup', id) : button(t('Delivered'), 'deliver', id), ' ', button(t('Can’t make it'), 'release', id, false));
  return li;
}

function draw() {
  document.documentElement.lang = lang;
  const mine = view?.b.filter((b) => view!.mine.includes(b[0])) ?? [];
  const open = view?.b.filter((b) => b[5] === 'a') ?? [];
  const who = el('select', { onchange: (e: Event) => { me = (e.target as HTMLSelectElement).value; localStorage.setItem(ME, me); void load().then(draw); } },
    ...PEOPLE.map(([id, name]) => el('option', { value: id, selected: id === me }, name)));
  const list = (bs: LiteView['b'], none: string) => (bs.length ? el('ul', {}, ...bs.map(row)) : el('p', { className: 's' }, t(none)));
  document.getElementById('app')!.replaceChildren(
    el('header', {}, el('h1', {}, 'WarmRoute'), el('button', { lang: lang === 'hi' ? 'en' : 'hi', onclick: () => { lang = lang === 'hi' ? 'en' : 'hi'; localStorage.setItem('warmroute.lang', lang); note = ''; draw(); } }, lang === 'hi' ? 'English' : 'हिंदी')),
    el('main', {},
      ...(identity().userId ? [] : [el('p', {}, el('label', {}, t('Who are you?') + ' ', who))]),
      el('p', { id: 'msg', role: 'status' }, note),
      ...(view ? [el('p', { className: 's' }, t('Tonight {n} °C', view.t))] : []),
      ...(queued().length ? [el('p', { className: 's' }, t('Waiting to be sent: {n}', queued().length))] : []),
      el('h2', {}, t('Your bundles')), list(mine, 'Nothing yet.'),
      el('h2', {}, t('Near you')), list(open, 'Nothing open right now.'),
      el('p', {}, el('button', { disabled: busy, onclick: () => { note = ''; void load().then(draw); } }, t('Refresh'))),
      el('p', { className: 's' }, el('a', { href: `./?demo=${sandbox}#/volunteer` }, t('Full version')))),
  );
}

draw();
void load().then(draw).then(send);
window.addEventListener('online', () => void send());
setInterval(() => void send(), 15_000);
