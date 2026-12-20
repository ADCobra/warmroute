// node video/stills.mjs 9 scene scene …   contact sheets for checking a scene without recording it
import { spawn } from 'node:child_process'; import { readFileSync, rmSync } from 'node:fs'; import { join } from 'node:path';
const W = process.env.FILM_WORK, [n, ...ids] = process.argv.slice(2), T = JSON.parse(readFileSync(join(W, 'timing.json')));
const run = (c, a) => new Promise((r) => spawn(c, a, { stdio: 'inherit' }).on('close', r)); const queue = [...ids];
await Promise.all(Array.from({ length: 4 }, async () => { for (let id; (id = queue.shift());) {
  const d = T.scenes.find((s) => s.id === id).duration, ts = Array.from({ length: +n }, (_, i) => ((i + .5) * d / n).toFixed(2));
  for (const f of ts) rmSync(join(W, 'stills', `${id}-${f.padStart(5, '0')}.jpg`), { force: true });
  await run('node', [join(import.meta.dirname, 'render.mjs'), id, '--still', ts.join()]);
  const cols = 3; await run('ffmpeg', ['-v', 'error', '-y', ...ts.flatMap((t) => ['-i', join(W, 'stills', `${id}-${String(+t).padStart(5, '0')}.jpg`)]), '-filter_complex', ts.map((_, i) => `[${i}]scale=800:-1[a${i}]`).join(';') + ';' + ts.map((_, i) => `[a${i}]`).join('') + `xstack=inputs=${n}:layout=${ts.map((_, i) => `${(i % cols) * 806}_${Math.floor(i / cols) * 456}`).join('|')}`, '-frames:v', '1', '-update', '1', join(W, `sheet-${id}.jpg`)]);
} }));
