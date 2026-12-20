// Lists interface text that has no Hindi yet.  npm run hindi
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = new URL('../src', import.meta.url).pathname;
const files = (d) => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(d, f.name)) : /\.tsx?$/.test(f.name) && !/i18n|main\.ts$|impact\.ts$/.test(f.name) ? [join(d, f.name)] : []));
const str = String.raw`'((?:[^'\\\n]|\\.)+)'|"((?:[^"\\\n]|\\.)+)"`;
const clean = (m) => (m[1] ?? m[2]).replace(/\\(['"])/g, '$1');
// Vite's own loader reads the two dictionaries, so every way of writing a key counts. It has its own cache
// folder: sharing the dev server's would empty it and break the pages that are open.
const { createServer } = await import('vite');
const vite = await createServer({ root: join(src, '..'), cacheDir: join(src, '../node_modules/.vite-hindi'), server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'silent', optimizeDeps: { noDiscovery: true } });
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.document = { documentElement: {} };
const known = new Set([...Object.keys((await vite.ssrLoadModule('/src/i18n.ts')).HI), ...Object.keys((await vite.ssrLoadModule('/src/i18nMore.ts')).HI_MORE)]);
await vite.close();
const used = new Map();
const add = (text, file) => /[a-z]{2}/.test(text) && !/^(Ranchi Winter Relief Network|Dhanbad Sewa Samiti)$/.test(text) && !known.has(text) && used.set(text, file.slice(src.length + 1));
for (const f of files(src)) {
  // The folded "How it works on AWS" notes are for engineers and may stay in English.
  const code = readFileSync(f, 'utf8').replace(/<HowItWorks>[\s\S]*?<\/HowItWorks>/g, '');
  for (const call of code.matchAll(/\btr?\(((?:[^()]|\([^()]*\))*)\)/g)) for (const m of call[1].split(/,\s*\{/)[0].matchAll(new RegExp(str, 'g'))) add(clean(m), f);
  // Text kept in constants and passed to t() later.
  for (const m of code.matchAll(new RegExp(`\\b(?:title|text|blurb|can|label):\\s*(?:${str})`, 'g'))) add(clean(m), f);
  for (const m of code.matchAll(/<(?:PageHead|Flag)\s[^>]*>/g)) for (const a of m[0].matchAll(/\b(?:label|title|text)="([^"]+)"/g)) add(a[1], f);
  if (/(PlatformView|PrivacyView|errors|NightPlanView|ExperimentsView|DevelopersView|CostView)\.tsx?$/.test(f)) for (const b of code.matchAll(/^(?:export )?const [A-Z]\w*[^=]*= [[{][\s\S]*?^[\]}];/gm)) for (const m of b[0].matchAll(new RegExp(str, 'g'))) if (/ /.test(clean(m))) add(clean(m), f);
}
for (const [text, file] of used) console.log(`${file}\t${text}`);
console.log(`${used.size} without Hindi`);
process.exit(used.size ? 1 : 0);
