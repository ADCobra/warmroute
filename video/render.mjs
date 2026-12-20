// node video/render.mjs <scene> [--still t,t,…] [--out file]
// Draws one scene frame by frame in Chrome and pipes the frames to ffmpeg.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FPS } from './script.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)), REPO = join(HERE, '..');
const WORK = process.env.FILM_WORK || join(HERE, 'work');
const req = createRequire(join(REPO, 'frontend/'));
const pp = req('puppeteer-core'); const puppeteer = pp.default ?? pp;
const scene = process.argv[2];
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const still = arg('--still')?.split(',').map(Number);
const timing = JSON.parse(readFileSync(join(WORK, 'timing.json'), 'utf8'));
const plan = timing.scenes.find((s) => s.id === scene);
if (!plan) throw new Error(`No scene called ${scene}`);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.png': 'image/png', '.ts': 'text/plain' };
/** The film shows the deployed site. FILM_SITE= (empty) uses the local build in frontend/dist instead. */
const PREVIEW = process.argv[2] === 'ask' && process.env.FILM_PREVIEW; // Claude scene: a build that talks to scripts/local.ts with CLAUDE_REPLIES
const DIST = PREVIEW || process.env.FILM_DIST; // a build of the app made with the live API's address, for a fix that is not on the site yet
const SITE = process.env.FILM_SITE ?? 'https://main.d1b4iaenv35567.amplifyapp.com';
const files = new Map();
const fromSite = (p) => { if (!files.has(p)) files.set(p, fetch(SITE + p).then(async (r) => ({ status: r.status, type: r.headers.get('content-type') ?? '', body: Buffer.from(await r.arrayBuffer()) }))); return files.get(p); };
const ROOTS = [['/stage/', join(HERE, 'stage')], ['/fs/', join(REPO, 'frontend/node_modules')], ['/code/', join(REPO, 'backend/src')], ['/work/', WORK], ['/', DIST || join(REPO, 'frontend/dist')]];
const server = createServer(async (q, s) => {
  const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  const [prefix, root] = ROOTS.find(([x]) => p.startsWith(x));
  if (SITE && !DIST && prefix === '/' && p !== '/sw.js') { const r = await fromSite(p).catch(() => null); s.writeHead(r?.status ?? 502, { 'content-type': r?.type ?? '' }); return s.end(r?.body); }
  const f = join(root, p === '/' ? 'index.html' : p.slice(prefix.length) || 'index.html');
  if (p === '/sw.js' || !existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://localhost:${server.address().port}`;

const browser = await puppeteer.launch({ userDataDir: join(WORK, 'chrome', scene), executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--force-color-profile=srgb'] });
let failed = '';
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log(`[${scene}] page error: ${String(e.message ?? e).split('\n')[0]}`));
  page.on('console', (m) => { const t = m.text(); if (t.startsWith('FILM')) console.log(`[${scene}] ${t}`); else if (m.type() === 'error' && !/Failed to load|ServiceWorker|404/.test(t)) console.log(`[${scene}] console: ${t.slice(0, 200)}`); });
  // The live site uses the real time. A local film starts at 7 PM today, when volunteers are free and every shelter is open.
  const base = new Date(); if (!SITE) base.setHours(19, 0, 0, 0);
  await page.evaluateOnNewDocument((b) => { window.__FILM_BASE = b; if (!localStorage.getItem('film')) { for (const [k, v] of Object.entries({ film: '1', 'warmroute.snow': 'off', 'warmroute.map': '3d', 'warmroute.viewMode': 'simple' })) localStorage.setItem(k, v); } }, base.getTime());
  await page.evaluateOnNewDocument(readFileSync(join(HERE, 'clock.js'), 'utf8'));
  await page.evaluateOnNewDocument((p, f, plain, live, run, preview) => { window.__PREVIEW = preview; window.__SCENE = p; window.__FACTS = f; window.__PLAIN = plain; window.__LIVE = live; window.__RUN = run; }, plan, timing.facts, process.argv.includes('--plain'), !!SITE, SITE ? Date.now().toString(36) : '', !!PREVIEW);
  // One real forecast for the whole film (make.mjs fetched it), so scenes drawn at different times agree.
  const forecast = join(WORK, 'forecast.json');
  if (!SITE && existsSync(forecast)) await page.evaluateOnNewDocument((body) => { const real = window.fetch.bind(window); window.fetch = (u, o) => (String(u).startsWith('https://api.open-meteo.com/') ? Promise.resolve(new Response(body, { headers: { 'content-type': 'application/json' } })) : real(u, o)); }, readFileSync(forecast, 'utf8'));
  await page.goto(`${origin}/stage/index.html`);
  await page.waitForFunction(() => window.__film, { polling: 50 });
  // Get everything in place, at about real speed so that map tiles can arrive.
  const t0 = Date.now();
  for (;;) {
    const s = await page.evaluate(async () => { const at = performance.timeOrigin; await window.__vt.step(33.34); await new Promise((r) => window.__vt.real.setTimeout(r, 12)); return window.__film.ready || window.__film.error || ''; });
    if (s === true) break;
    if (s) throw new Error(s);
    if (Date.now() - t0 > 180000) throw new Error('The scene never got ready');
  }
  const cdp = await page.createCDPSession();
  const shot = async () => Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 96, optimizeForSpeed: true })).data, 'base64');
  const frames = Math.round(plan.duration * FPS);
  await page.evaluate(() => window.__film.start());
  const wanted = new Map(still?.map((t) => [Math.min(frames - 1, Math.round(t * FPS)), t]));
  let ff;
  if (!still) {
    const out = arg('--out') ?? join(WORK, 'clips', `${scene}.mp4`); mkdirSync(dirname(out), { recursive: true });
    ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-', '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  }
  const { writeFileSync } = await import('node:fs');
  for (let i = 0; i < frames; i++) {
    await page.evaluate(async (dt) => { await window.__vt.step(dt); for (let n = 0; n < 60 && window.__film.busy(); n++) { await new Promise((r) => window.__vt.real.setTimeout(r, 12)); await window.__vt.step(0); } }, 1000 / FPS);
    const err = await page.evaluate(() => window.__film.error); if (err) { failed = err; break; }
    if (wanted.has(i)) { mkdirSync(join(WORK, 'stills'), { recursive: true }); await shot(); writeFileSync(join(WORK, 'stills', `${scene}-${String(wanted.get(i)).padStart(5, '0')}.jpg`), await shot()); }
    if (ff && !ff.stdin.write(await shot())) await new Promise((r) => ff.stdin.once('drain', r));
  }
  const end = await page.evaluate(() => ({ done: window.__film.done, sfx: window.__film.sfx }));
  if (!failed && !end.done) console.log(`[${scene}] warning: the action was still running when the scene ended`);
  if (ff) { ff.stdin.end(); await new Promise((r, j) => ff.on('close', (c) => (c ? j(new Error('ffmpeg ' + c)) : r()))); writeFileSync(join(WORK, 'clips', `${scene}.sfx.json`), JSON.stringify(end.sfx)); }
  console.log(`[${scene}] ${failed ? 'FAILED: ' + failed : 'ok'} ${frames} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
} finally { await browser.close(); server.close(); }
process.exit(failed ? 1 : 0);
