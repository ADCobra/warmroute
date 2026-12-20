/* The film's stage: the real app runs inside windows and phones, and this file moves the camera and the pointer. */
const P = window.__SCENE, FACTS = window.__FACTS, W = 1920, H = 1080;
const $ = (s, r = document) => r.querySelector(s);
const set = $('#set'), cursor = $('#cursor');
const film = window.__film = { ready: false, done: false, error: '', sfx: [], start };
const vt = window.__vt;
let t0 = 0;
const now = () => (vt.clock.t - t0) / 1000;
const raf = () => new Promise((r) => requestAnimationFrame(r));
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
const until = async (f, what, s = 40) => { const hold = window.__LIVE && film.started; if (hold) holds++; try { return await reach(f, what, s); } finally { if (hold) holds--; } };
const reach = async (f, what, s) => { const end = vt.clock.t + s * 1000; for (;;) { const v = f(); if (v) return v; if (vt.clock.t > end) throw new Error('Waited too long for ' + what); await raf(); } };
const at = async (s) => { while (now() < s - 0.001) await raf(); };
const line = (i, plus = 0) => at(P.lines[i].start + plus);
const sfx = (name, gain = 1) => film.sfx.push({ name, gain, t: Math.max(0, now()) });

const ease = { io: (x) => (x < .5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2), out: (x) => 1 - (1 - x) ** 4, in: (x) => x ** 3, lin: (x) => x, back: (x) => 1 + 2.1 * (x - 1) ** 3 + 1.1 * (x - 1) ** 2 };
async function tween(s, f, e = ease.io) { const a = vt.clock.t; for (;;) { const x = Math.min(1, (vt.clock.t - a) / (s * 1000)); f(e(x), x); if (x >= 1) return; await raf(); } }
const mix = (a, b, x) => a + (b - a) * x;

function el(html, parent = set) { const d = document.createElement('div'); d.innerHTML = html.trim(); const n = d.firstElementChild; parent.append(n); return n; }
/** Fade and rise in; `out` does the opposite. */
const show = (n, s = .6, dy = 26, e = ease.out) => tween(s, (x) => { n.style.opacity = x; n.style.translate = `0 ${(1 - x) * dy}px`; }, e);
const hide = (n, s = .4, dy = -18) => tween(s, (x) => { n.style.opacity = 1 - x; n.style.translate = `0 ${x * dy}px`; }, ease.in);

/** The recorder holds a frame while a map is still fetching tiles, so the film never shows a hole in the map. */
const maps = new Set();
/* On the live site the recorder stands still while AWS answers, so waits take less film time than they did for real. */
let holds = 0;
film.busy = () => holds > 0 || [...maps].some((m) => { try { return !m.areTilesLoaded(); } catch { return false; } });

/* ---------- Windows with the real app inside ---------- */
class View {
  constructor(kind, w, h) {
    this.w = w; this.h = h; this.pad = kind === 'phone' ? 14 : 0;
    this.node = el(`<div class="${kind}"><div><iframe width="${w}" height="${h}"></iframe></div></div>`);
    this.frame = $('iframe', this.node); this.cam = { x: 0, y: 0, s: 1 }; this.node.style.opacity = 0;
  }
  async open(hash, css = '', demo = P.id) {
    this.frame.src = `/index.html?demo=film${window.__RUN || ''}-${demo}#/${hash}`;
    await until(() => this.doc?.querySelector('#root > *') && this.doc.styleSheets.length, 'the app');
    this.css(css); return this;
  }
  get win() { return this.frame.contentWindow; }
  get doc() { try { return this.win.document; } catch { return null; } }
  css(t) { const s = this.doc.createElement('style'); s.textContent = t; this.doc.head.append(s); }
  place(c) { this.cam = { ...this.cam, ...c }; const { x, y, s } = this.cam; this.node.style.transform = `translate(${x}px,${y}px) scale(${s})`; }
  to(c, s = 1.2, e = ease.io) { const a = { ...this.cam }, b = { ...this.cam, ...c }; return tween(s, (x) => this.place({ x: mix(a.x, b.x, x), y: mix(a.y, b.y, x), s: a.s * (b.s / a.s) ** x }), e); }
  /** Camera position that puts this part of the page at (px, py) on screen. */
  aim(target, s, px = W / 2, py = 480) { const r = this.rect(target); return { s, x: px - (r.left + r.width / 2 + this.pad) * s, y: py - (r.top + r.height / 2 + this.pad) * s }; }
  q(target) {
    if (typeof target !== 'string') return target;
    const [sel, text] = target.split(' :: ');
    const all = [...this.doc.querySelectorAll(sel)].filter((n) => n.getClientRects().length);
    return text ? all.find((n) => n.textContent.trim() === text) ?? all.find((n) => n.textContent.includes(text)) : all[0];
  }
  find(target, s) { return until(() => this.q(target), target, s); }
  rect(target) { const r = target.left !== undefined ? target : this.q(target)?.getBoundingClientRect(); if (!r) throw new Error('Not on the page: ' + target); return r; }
  point(target, fx = .5, fy = .5) { const r = this.rect(target), { x, y, s } = this.cam; return [x + (r.left + r.width * fx + this.pad) * s, y + (r.top + r.height * fy + this.pad) * s]; }
  /** Scroll a part of the page into the middle, smoothly. */
  async scroll(target, s = .9, share = .45) {
    const n = this.q(target); let box = n.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(this.win.getComputedStyle(box).overflowY))) box = box.parentElement;
    box ??= this.doc.scrollingElement;
    const top = box === this.doc.scrollingElement ? 0 : box.getBoundingClientRect().top, r = n.getBoundingClientRect();
    const a = box.scrollTop, b = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, a + r.top - top - (box.clientHeight - r.height) * share));
    if (s) await tween(s, (x) => { box.scrollTop = mix(a, b, x); }); else box.scrollTop = b;
  }
  /** Where a part of the page will be once `scroll` has finished. */
  peek(target, share = .45) {
    const n = this.q(target), saved = []; for (let b = n.parentElement; b; b = b.parentElement) saved.push([b, b.scrollTop]);
    this.scroll(n, 0, share); const r = n.getBoundingClientRect(), out = { left: r.left, top: r.top, width: r.width, height: r.height }; for (const [b, t] of saved) b.scrollTop = t; return out;
  }
  async tap(target, { move = .7, touch = false, fx = .5, fy = .5 } = {}) {
    const n = await this.find(target);
    const [x, y] = this.point(n, fx, fy);
    if (!touch) await point(x, y, move);
    ripple(x, y); sfx('tap'); n.focus?.({ preventScroll: true }); n.click();
  }
  async type(target, text, s) {
    const n = await this.find(target), proto = n.tagName === 'TEXTAREA' ? this.win.HTMLTextAreaElement : this.win.HTMLInputElement;
    const put = Object.getOwnPropertyDescriptor(proto.prototype, 'value').set; let shown = -1;
    await tween(s, (x) => { const k = Math.round(x * text.length); if (k !== shown) { shown = k; put.call(n, text.slice(0, k)); n.dispatchEvent(new this.win.Event('input', { bubbles: true })); } }, ease.lin);
  }
  set(target, value) { const n = this.q(target); Object.getOwnPropertyDescriptor(this.win.HTMLInputElement.prototype, 'value').set.call(n, value); n.dispatchEvent(new this.win.Event('input', { bubbles: true })); }
  text(sel = 'body') { return this.q(sel)?.innerText ?? ''; }
  state() { const ls = this.win.localStorage; const k = Object.keys(ls).find((k) => k.startsWith('warmroute.v2.') && k.includes(`film-${P.id}`) && !k.includes('.r.') && !k.includes('evening')); return k ? JSON.parse(ls.getItem(k)).state : null; }
  /** The MapLibre map behind the 3D view, for camera moves. */
  map() {
    let n = this.doc?.querySelector('.map'); if (!n) return null;
    let f = n[Object.keys(n).find((k) => k.startsWith('__reactFiber$'))];
    for (; f; f = f.return) for (let h = f.memoizedState; h; h = h.next) { const m = h.memoizedState?.current; if (m?.easeTo && m.getBearing) return m; }
    return null;
  }
  async mapReady() { const m = await until(() => this.map(), 'the map'); maps.add(m); m.on('webglcontextlost', () => { film.error = `${P.id}: the map lost its graphics context`; }); await until(() => m.getLayer('wr-columns') || m.getSource('wr-lines'), 'map layers'); await until(() => m.areTilesLoaded(), 'map tiles', 150); await wait(1.2); await until(() => m.areTilesLoaded(), 'map tiles', 150); return m; }
}
let cur = [1500, 900];
async function point(x, y, s = .7) {
  const [a, b] = cur; const bend = Math.min(60, Math.hypot(x - a, y - b) * .12);
  if (cursor.style.opacity !== '1') tween(.25, (k) => { cursor.style.opacity = k; });
  await tween(s, (k) => { const m = Math.sin(k * Math.PI) * bend; cursor.style.transform = `translate(${mix(a, x, k) - 4}px,${mix(b, y, k) - m - 2}px)`; });
  cur = [x, y];
}
const noCursor = async () => +cursor.style.opacity > 0 && tween(.3, (k) => { cursor.style.opacity = 1 - k; });
function ripple(x, y) { const n = el(`<div class="ripple" style="left:${x}px;top:${y}px"></div>`, document.body); tween(.55, (k) => { n.style.scale = mix(.25, 1.25, k); n.style.opacity = 1 - k; }, ease.out).then(() => n.remove()); }
/** An orange frame around part of a page that follows the camera. */
function ring(view, target, pad = 8) {
  const n = el('<div class="abs ring" style="border:5px solid #f08c2e;border-radius:18px;box-shadow:0 0 0 6px rgba(240,140,46,.22);opacity:0"></div>'); let on = true;
  (async () => { while (on && n.isConnected) { const q = view.q(target); if (q) { const r = q.getBoundingClientRect(), { x, y, s } = view.cam; Object.assign(n.style, { left: x + (r.left - pad + view.pad) * s + 'px', top: y + (r.top - pad + view.pad) * s + 'px', width: (r.width + 2 * pad) * s + 'px', height: (r.height + 2 * pad) * s + 'px' }); } await raf(); } })();
  tween(.35, (k) => { n.style.opacity = k; });
  return () => tween(.3, (k) => { n.style.opacity = 1 - k; }).then(() => { on = false; n.remove(); });
}

const unring = () => document.querySelectorAll('.ring').forEach((n) => { n.classList.remove('ring'); const o = +n.style.opacity || 1; tween(.2, (k) => { n.style.opacity = o * (1 - k); }).then(() => n.remove()); });

/* ---------- Always there: snow, captions, chapter ---------- */
const flakes = Array.from({ length: 150 }, (_, i) => { const r = (n) => { const v = Math.sin(i * 127.1 + n * 311.7) * 43758.5453; return v - Math.floor(v); }; return { x: r(1) * W, y: r(2) * H, r: 1 + r(3) * 3.2, v: 28 + r(3) * 60 + r(4) * 25, w: 10 + r(5) * 26, p: r(6) * 6.28 }; });
let snowLevel = 1;
(async () => {
  const g = $('#snow').getContext('2d');
  for (;;) {
    const t = P.at + Math.max(0, now()); g.clearRect(0, 0, W, H); g.fillStyle = '#e8f1ff';
    for (const f of flakes) { g.globalAlpha = (.16 + f.r * .12) * snowLevel; g.beginPath(); g.arc((f.x + Math.sin(t * .6 + f.p) * f.w + W) % W, (f.y + t * f.v) % (H + 20) - 10, f.r, 0, 7); g.fill(); }
    await raf();
  }
})();
function words() {
  const box = $('#caption');
  (async () => { for (const l of P.lines) { await at(l.start - .08); box.style.width = 'max-content'; box.textContent = l.cap; { const r = document.createRange(); r.selectNodeContents(box); box.style.width = Math.ceil(Math.max(...[...r.getClientRects()].map((q) => q.width))) + 62 + 'px'; } tween(.18, (k) => { box.style.opacity = k; }); await at(l.end + .16); if (P.lines.indexOf(l) === P.lines.length - 1) await tween(.25, (k) => { box.style.opacity = 1 - k; }); } })();
  if (P.chapter) { const c = $('#chapter'); c.innerHTML = '<i></i>' + P.chapter; tween(.5, (k) => { c.style.opacity = k; c.style.translate = `${(1 - k) * -30}px 0`; }, ease.out); (async () => { await at(P.duration - .35); tween(.3, (k) => { c.style.opacity = 1 - k; }); })(); }
}
const note = (t, s = 4.5) => { const n = $('#note'); n.textContent = t; tween(.4, (k) => { n.style.opacity = k; }); (async () => { await wait(s); tween(.4, (k) => { n.style.opacity = 1 - k; }); })(); };

/** Window flies in from below; every scene ends with it leaving, so cuts are invisible. */
const HOME = { x: 190, y: 84, s: 1540 / 1440 };
async function enter(v, c = HOME, s = .7) { v.place(c); sfx('whoosh', .5); await tween(s, (k) => { v.node.style.opacity = Math.min(1, k * 1.6); v.place({ ...c, y: c.y + (1 - k) * 90 }); }, ease.out); }
async function leave(...vs) { await at(P.duration - .42); noCursor(); await Promise.all(vs.map((v) => tween(.34, (k) => { (v.node ?? v).style.opacity = 1 - k; }, ease.in))); }

const APP = '.asker-open,.skip,.next-step{display:none!important}';
const PHONE = APP + '.topbar,.persona{display:none!important} body{padding-bottom:0!important}';
const skipTour = () => localStorage.setItem('warmroute.tourStep', '99');

const scenes = {};
window.__scenes = scenes;
async function start() { film.started = true; t0 = vt.clock.t; words(); scenes[P.id].play().then(() => { film.done = true; }, (e) => { film.error = `${P.id}: ${e.message}`; }); }
const load = async () => {
  await document.fonts.ready; await Promise.all(["400 20px 'Archivo Black'", "600 20px 'Inter V'", "400 20px 'JB Mono'", "700 20px 'JB Mono'"].map((f) => document.fonts.load(f)));
  Object.assign(scenes, (await import('/stage/scenes.js')).default({ P, FACTS, W, H, $, set, el, show, hide, tween, ease, mix, wait, until, at, line, now, raf, sfx, View, point, noCursor, ripple, ring, unring, note, enter, leave, HOME, APP, PHONE, skipTour, film, snow: (v) => { snowLevel = v; } }));
  if (window.__PLAIN) scenes[P.id] = { async play() {} }; // someone else's footage goes on top: only sky, chapter and captions here
  await scenes[P.id].prep?.(); film.ready = true;
};
load().catch((e) => { film.error = `${P.id}: ${e.message}`; });
