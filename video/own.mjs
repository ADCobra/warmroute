// node video/own.mjs <recording>   Cuts one recording of the whole script into video/own/<scene>-<line>.wav.
// Read the lines in order, with about two seconds of silence after each. Then: OWN_VOICE=1 node video/make.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { SCENES, GAP } from './script.mjs';
const DIR = join(import.meta.dirname, 'own'), file = process.argv[2], full = join(DIR, '_all.wav');
rmSync(DIR, { recursive: true, force: true }); mkdirSync(DIR, { recursive: true });
// Rumble and hiss down, then an even loudness, so that one silence level fits any microphone.
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vn', '-ac', '1', '-af', 'highpass=f=75,afftdn=nr=12,loudnorm=I=-18:TP=-2:LRA=7,aresample=48000', full]);
const total = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', full]);
const cuts = (db, gap) => {
  const log = spawnSync('ffmpeg', ['-hide_banner', '-i', full, '-af', `silencedetect=n=${db}dB:d=${gap}`, '-f', 'null', '-']).stderr.toString();
  const s = [...log.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => +m[1]), e = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]);
  const out = []; let from = 0; s.forEach((x, i) => { if (x - from > .35) out.push([from, x]); from = e[i] ?? total; }); if (total - from > .35) out.push([from, total]); return out;
};
const want = SCENES.flatMap((s) => s.lines.map((l, i) => ({ id: `${s.id}-${i + 1}`, cap: l.cap }))); let best;
for (const db of [-38, -34, -42, -30]) for (const gap of [1.3, 1.1, 1.5, .9, 1.8, .7]) { const c = cuts(db, gap); if (!best || Math.abs(c.length - want.length) < Math.abs(best.length - want.length)) best = c; }
if (best.length !== want.length) { best.forEach(([a, b], i) => console.log(`${a.toFixed(1)}-${b.toFixed(1)} s`, want[i]?.cap ?? '?')); throw new Error(`Heard ${best.length} lines, the script has ${want.length}. Cut or join the recording where the list above goes wrong.`); }
const speech = best.reduce((n, [a, b]) => n + b - a + .12, 0), room = 178.8 - SCENES.reduce((n, s) => n + s.lead + s.tail + (s.lines.length - 1) * (GAP - .1) + .04, 0);
const speed = Math.max(1, speech / room); // a slow reading is sped up a little, at the same pitch, to stay under three minutes
if (speed > 1.15) throw new Error(`${speech.toFixed(0)} s of speech, but the film has room for ${room.toFixed(0)} s. Read it again a little faster, or shorten the script`);
best.forEach(([a, b], i) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(Math.max(0, a - .04)), '-to', String(b + .08), '-i', full, '-af', `atempo=${speed.toFixed(4)}`, join(DIR, want[i].id + '.wav')]));
console.log(`${want.length} lines, ${best.reduce((n, [a, b]) => n + b - a, 0).toFixed(1)} s of speech, room for ${room.toFixed(1)} s, speed ${speed.toFixed(2)}`);
