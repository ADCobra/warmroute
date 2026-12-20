/*
 * WCAG 2.1 A and AA checks with axe-core on every page, in both languages, on a desktop and a phone.
 *   npm run build && npm run a11y            (CHROME_PATH=… if Chrome is somewhere unusual)
 * Automated checks find only part of what can be wrong; docs/accessibility.md lists what was checked by hand.
 */
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import puppeteer from 'puppeteer-core';

const root = new URL('../dist', import.meta.url).pathname;
const chrome = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/opt/pw-browsers/chromium'].find((p) => p && existsSync(p));
if (!chrome) throw new Error('Chrome not found. Set CHROME_PATH.');
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const server = createServer((req, res) => {
  const path = normalize(new URL(req.url, 'http://x').pathname);
  const file = join(root, path === '/' ? 'index.html' : path);
  if (!file.startsWith(root) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const PAGES = ['#/', '#/coordinator', '#/coordinator!expert', '#/volunteer', '#/impact', '#/start', '#/race', '#/labels', '#/b/B1', '#/nightplan', '#/routes', '#/integrations', '#/whatif', '#/insights',
  '#/rewind', '#/platform', '#/privacy', '#/developers', '#/ops', '#/experiments', '#/costs', '#/status', '#/coordinator!low', '#/volunteer!chat', 'lite.html'];
const only = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
let bad = 0, unsure = 0, views = 0;

async function check(name, lang, width) {
  const [path, mode] = name.split('!');
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`script error: ${e}`));
  await page.setViewport({ width, height: 850 });
  await page.evaluateOnNewDocument((l, m) => {
    localStorage.setItem('warmroute.lang', l);
    localStorage.setItem('warmroute.snow', 'off');
    localStorage.setItem('warmroute.map', '2d');
    if (m === 'expert') localStorage.setItem('warmroute.viewMode', 'expert');
    if (m === 'low') localStorage.setItem('warmroute.lowData', 'on');
  }, lang, mode);
  await page.goto(`${base}/${path.startsWith('#') ? '?demo=a11y' + path : path + '?demo=a11y'}`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('main') && !document.querySelector('.loading'), { timeout: 15_000 });
  if (path === '#/nightplan') {
    await page.click('.plan-actions .btn');
    await page.waitForSelector('.plan-headline');
  }
  if (mode === 'chat') {
    await page.click('.asker-open');
    await page.waitForSelector('.asker-examples .pill');
    await page.click('.asker-examples .pill');
    await page.waitForSelector('.asker-source');
  }
  // Let late content arrive. Then use the darkest part of the sky as a flat background, the worst case for contrast.
  await new Promise((r) => setTimeout(r, 900));
  await page.addStyleTag({ content: 'body { background: #bcd9f2 !important } *, *::before { animation: none !important; transition: none !important; backdrop-filter: none !important } .snowy::before, .snow-title::before { display: none !important } .topbar { position: static !important }' });
  await page.evaluate(axe);
  const result = await page.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }));
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 1) problems.push(`page scrolls sideways by ${wide}px`);
  for (const v of result.violations) problems.push(`${v.impact} ${v.id}: ${v.nodes.slice(0, 4).map((n) => `${n.target.join(' ')}${v.id === 'color-contrast' ? ' ' + (n.any[0]?.data?.contrastRatio ?? '') : ''}`).join(' | ')}${v.nodes.length > 4 ? ` (+${v.nodes.length - 4})` : ''}`);
  views++;
  bad += problems.length;
  unsure += result.incomplete.reduce((n, x) => n + x.nodes.length, 0);
  if (problems.length) console.log(`✗ ${name} ${lang} ${width}px\n    ${problems.join('\n    ')}`);
  if (process.env.SHOW_UNSURE) for (const x of result.incomplete) console.log(`? ${name} ${lang} ${width}px ${x.id}: ${x.nodes.slice(0, 5).map((n) => n.target.join(' ')).join(' | ')}`);
  await context.close();
}

const jobs = PAGES.filter((p) => !only.length || only.includes(p)).flatMap((p) => ['en', 'hi'].flatMap((l) => [1280, 375].map((w) => [p, l, w])));
await Promise.all(Array.from({ length: 4 }, async () => { for (let j; (j = jobs.shift());) await check(...j).catch((e) => { bad++; console.log(`✗ ${j.join(' ')}\n    ${e}`); }); }));
await browser.close();
server.close();
console.log(`${views} views checked: ${bad} problems, ${unsure} spots axe could not judge by itself`);
process.exit(bad ? 1 : 0);
