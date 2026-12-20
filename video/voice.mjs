// Reads the script aloud with a macOS voice and works out when every line, scene and caption starts.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { SCENES, FACTS, GAP, FPS } from './script.mjs';

export function voice(WORK, name = process.env.VOICE || 'Tara (English (India))') {
  mkdirSync(join(WORK, 'voice'), { recursive: true });
  let at = 0;
  const fill = (t) => t.replace(/\{(\w+)\}/g, (_, k) => FACTS[k]);
  const scenes = SCENES.map((s) => {
    let t = s.lead;
    const lines = s.lines.map((l) => {
      const cap = fill(l.cap), say = fill(l.say ?? l.cap).replace(/’/g, "'");
      const file = join(WORK, 'voice', createHash('sha1').update(name + say).digest('hex').slice(0, 12) + '.wav');
      if (!existsSync(file)) {
        execFileSync('say', ['-v', name, '-o', file + '.aiff', say]);
        // Trim the silence the voice adds at both ends, so the gaps are ours.
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file + '.aiff', '-af', 'silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse,aresample=48000', '-ac', '1', file]);
      }
      const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());
      const line = { cap, file, start: t, end: t + dur };
      t += dur + GAP;
      return line;
    });
    const duration = Math.ceil((t - GAP + s.tail) * FPS) / FPS;
    const scene = { id: s.id, chapter: s.chapter, at, duration, lines };
    at += duration;
    return scene;
  });
  const timing = { total: at, facts: FACTS, scenes };
  writeFileSync(join(WORK, 'timing.json'), JSON.stringify(timing, null, 1));
  return timing;
}
if (process.argv[1].endsWith('voice.mjs')) {
  const t = voice(process.env.FILM_WORK);
  for (const s of t.scenes) console.log(s.id.padEnd(9), s.at.toFixed(1).padStart(6), s.duration.toFixed(1).padStart(5), s.lines.map((l) => l.start.toFixed(1)).join(' '));
  console.log('total', t.total.toFixed(1));
}
