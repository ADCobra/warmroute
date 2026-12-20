// node video/make.mjs [scene scene …]   Makes the whole film: voice, pictures, music, captions.
// With scene names, only those are drawn again, plus any scene that has not been drawn on this machine yet.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clipOf, FPS } from './script.mjs';
import { voice } from './voice.mjs';
import { mix } from './mix.mjs';

const HERE = import.meta.dirname, WORK = (process.env.FILM_WORK ||= join(HERE, 'work'));
if (!existsSync(join(HERE, '../frontend/dist/index.html'))) throw new Error('Build the app first: npm run build --prefix frontend');
mkdirSync(join(WORK, 'clips'), { recursive: true });
const timing = voice(WORK), only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (timing.total >= 180) throw new Error(`The film would be ${timing.total.toFixed(1)} s; it has to stay under 180`);

const forecast = join(WORK, 'forecast.json');
if (!existsSync(forecast) || (!only.length && !process.argv.includes('--mix'))) {
  const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=23.3441&longitude=85.3096&daily=temperature_2m_min&timezone=Asia%2FKolkata&forecast_days=1');
  if (!r.ok) throw new Error(`No forecast: ${r.status}`); writeFileSync(forecast, await r.text());
}
const run = (c, a) => new Promise((ok, no) => spawn(c, a, { stdio: 'inherit', env: process.env }).on('close', (n) => (n ? no(new Error(`${a[1] ?? c} failed`)) : ok())));
const queue = timing.scenes.filter((s) => !only.length || only.includes(s.id) || !existsSync(join(WORK, 'clips', `${s.id}.mp4`)));
if (!process.argv.includes('--mix')) await Promise.all(Array.from({ length: 3 }, async () => {
  for (let s; (s = queue.shift());) {
    const out = join(WORK, 'clips', `${s.id}.mp4`), own = clipOf(s.id);
    if (!existsSync(own)) { await run(process.execPath, [join(HERE, 'render.mjs'), s.id]); continue; }
    // Your own footage: shown in a window on the same sky, held on its last frame if it is too short.
    await run(process.execPath, [join(HERE, 'render.mjs'), s.id, '--plain']);
    const tmp = out.replace('.mp4', '.own.mp4'), d = s.duration, fit = 'scale=1540:866:force_original_aspect_ratio=decrease:force_divisible_by=2';
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', out, '-i', own, '-filter_complex',
      `[1:v]fps=${FPS},${fit},tpad=stop_mode=clone:stop_duration=${d},trim=0:${d},setpts=PTS-STARTPTS,format=yuva420p,fade=in:0:10:alpha=1,fade=out:st=${(d - .4).toFixed(2)}:d=0.35:alpha=1[w];[0:v][w]overlay=(W-w)/2:84+(866-h)/2,format=yuv420p[v]`,
      '-map', '[v]', '-t', String(d), '-r', String(FPS), '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', tmp]);
    renameSync(tmp, out);
  }
}));
await mix(WORK, timing, HERE);
