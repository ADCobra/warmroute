// Joins the scenes and makes the sound: voice, effects and music. The music and effects are computed here,
// note by note, so nothing in the film needs a licence or a download.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SR = 48000, TAU = Math.PI * 2, hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
let seed = 7; const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
const stereo = (n) => [new Float32Array(n), new Float32Array(n)];
const rms = (a) => { let s = 0, c = 0; for (const v of a) if (Math.abs(v) > 0.003) { s += v * v; c++; } return Math.sqrt(s / Math.max(1, c)); };

/** A small hall: eight combs and four all-passes a side (Freeverb's shape). */
function hall([L, R], room = .84, damp = .35) {
  return [L, R].map((x, side) => {
    const out = new Float32Array(x.length), mono = new Float32Array(x.length); for (let i = 0; i < x.length; i++) mono[i] = (L[i] + R[i]) * .5 * .7 + x[i] * .3;
    for (const d of [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]) {
      const b = new Float32Array(Math.round((d + side * 23) * SR / 44100)); let p = 0, lp = 0;
      for (let i = 0; i < x.length; i++) { const y = b[p]; lp = y * (1 - damp) + lp * damp; b[p] = mono[i] + lp * room; p = p + 1 === b.length ? 0 : p + 1; out[i] += y * .125; }
    }
    for (const d of [556, 441, 341, 225]) { const b = new Float32Array(Math.round((d + side * 23) * SR / 44100)); let p = 0; for (let i = 0; i < x.length; i++) { const y = b[p], v = out[i]; b[p] = v + y * .5; out[i] = y - v; p = p + 1 === b.length ? 0 : p + 1; } }
    return out;
  });
}

function music(timing) {
  const N = Math.ceil(timing.total * SR), dry = stereo(N), send = stereo(N);
  const S = Object.fromEntries(timing.scenes.map((s) => [s.id, s])), from = (id) => S[id]?.at ?? timing.total, end = timing.total;
  const beat = 60 / 76, bar = beat * 4, first = from('title') - Math.floor(from('title') / bar) * bar; // a bar starts exactly on the title
  const chords = { Am: [45, 57, 60, 64, 67], F: [41, 57, 60, 64, 65], C: [48, 55, 60, 64, 67], G: [43, 55, 59, 62, 67], Em: [40, 55, 59, 64, 67], Dm: [38, 57, 60, 62, 65] };
  const dark = ['Am', 'F', 'Am', 'Em'], hope = ['C', 'G', 'Am', 'F'], lift = ['F', 'G', 'Em', 'Am', 'F', 'G', 'C', 'C'];
  // How full the music is, by scene: pad, arpeggio, beat.
  const level = (t) => {
    const at = (id) => S[id] && t >= S[id].at - .01 && t < S[id].at + S[id].duration;
    if (at('cold')) return [.85, 0, 0]; if (at('title')) return [1, .8, 0]; if (at('fair')) return [.9, .8, .45]; if (at('race')) return [.9, 1, .9];
    if (at('gift')) return [.9, .8, .6]; if (at('snap')) return [1, .55, .75]; if (at('checkin')) return [.95, .8, .4]; if (at('ask')) return [.95, .9, .55]; if (at('offline')) return [.9, .5, .55];
    if (at('routes')) return [.9, 1, .8]; if (at('aws')) return [.9, 1, 1]; if (at('live')) return [.95, 1, 1]; if (at('features')) return [1, .9, .9]; if (at('proof')) return [1, .6, .6]; return [1.1, .7, 0];
  };
  const put = (i, l, r, wet) => { if (i < 0 || i >= N) return; dry[0][i] += l; dry[1][i] += r; send[0][i] += l * wet; send[1][i] += r * wet; };
  const pad = (t, len, notes, g, bright) => {
    const a = Math.round(t * SR), n = Math.round((len + 1.6) * SR), at = 1.1 * SR, rel = 1.6 * SR;
    notes.forEach((m, k) => {
      const f = hz(m), low = k === 0; const osc = [[f * .9985, -.5], [f * 1.0015, .5], [f * .9996, .12]];
      for (const [fr, pan] of osc) {
        const w = fr / SR, gl = g * (low ? .5 : .3) * (1 - pan) * .5, gr = g * (low ? .5 : .3) * (1 + pan) * .5, ph = (k * .37 + pan) % 1;
        for (let i = 0; i < n; i++) {
          const env = Math.min(1, i / at) * Math.min(1, (n - i) / rel); if (env <= 0) continue;
          const p = TAU * (i * w + ph), s = Math.sin(p) + bright * (.42 * Math.sin(2 * p) + .2 * Math.sin(3 * p) + .1 * Math.sin(4 * p)), v = s * env * env * (3 - 2 * env) * .05; put(a + i, v * gl * 2, v * gr * 2, low ? .1 : .55);
        }
      }
    });
  };
  const pluck = (t, m, g, pan) => {
    const a = Math.round(t * SR), n = Math.round(1.5 * SR), w = hz(m) / SR;
    for (let i = 0; i < n; i++) { const x = i / SR, env = Math.min(1, i / 120) * Math.exp(-x * 4.2) * Math.min(1, (n - i) / 2000), s = Math.sin(TAU * i * w + 1.1 * Math.exp(-x * 14) * Math.sin(TAU * 2 * i * w)) + .22 * Math.exp(-x * 9) * Math.sin(TAU * 3 * i * w), v = s * env * g * .075; put(a + i, v * (1 - pan), v * (1 + pan), .6); }
  };
  const bass = (t, m, g) => { const a = Math.round(t * SR), n = Math.round(1.25 * SR), w = hz(m) / SR; for (let i = 0; i < n; i++) { const x = i / SR, v = (Math.sin(TAU * i * w) + .3 * Math.sin(TAU * 2 * i * w)) * Math.min(1, i / 500) * Math.exp(-x * 2.1) * Math.min(1, (n - i) / 3000) * g * .13; put(a + i, v, v, .03); } };
  const kick = (t, g) => { const a = Math.round(t * SR), n = Math.round(.26 * SR); let p = 0; for (let i = 0; i < n; i++) { const x = i / SR; p += (46 + 70 * Math.exp(-x * 32)) / SR; const v = Math.sin(TAU * p) * Math.min(1, i / 60) * Math.exp(-x * 13) * Math.min(1, (n - i) / 800) * g * .22; put(a + i, v, v, .05); } };
  const shaker = (t, g, pan) => { const a = Math.round(t * SR), n = Math.round(.07 * SR); let h = 0, q = 0; for (let i = 0; i < n; i++) { const z = noise(); h = .72 * (h + z - q); q = z; const v = h * Math.min(1, i / 200) * Math.exp(-i / SR * 55) * g * .022; put(a + i, v * (1 - pan), v * (1 + pan), .25); } };

  const close = S.close, logoAt = close.at + close.lines.at(-1).start;
  for (let b = -1, t = first - bar; t < end; b++, t += bar) {
    const T = Math.max(0, t), [p, ar, dr] = level(t + .05), k = Math.round((t - from('title')) / bar);
    if (t > logoAt - bar * .6) { pad(Math.max(t, logoAt - .4), Math.max(.5, end - t - 2.2), [36, 48, 55, 60, 64, 67], 1.25, .9); [60, 64, 67, 72, 76, 79].forEach((m, i) => pluck(logoAt + i * .13, m, 1.1 - i * .08, (i % 2 ? .4 : -.4))); bass(logoAt, 36, 1.2); break; }
    const c = chords[k < 0 ? dark[(k + 400) % 4] : t >= from('aws') - .1 && t < from('close') - .1 ? lift[((k % 8) + 8) % 8] : hope[k % 4]];
    pad(T, bar - (T - t), c, p, k < 0 ? .25 : .75);
    if (k < 0) { if (k % 2 === 0 && t > 1) { pluck(t, c[3] + 12, .55, .3); pluck(t + beat * 2.5, c[2] + 12, .4, -.3); } continue; }
    const up = [c[1], c[2], c[3], c[4], c[2] + 12, c[4], c[3], c[2]];
    up.forEach((m, i) => { const at = t + i * beat / 2, g = level(at)[1]; if (g) pluck(at, m + 12, g * (i % 4 === 0 ? .85 : .58), (i % 2 ? .45 : -.45)); });
    for (let i = 0; i < 4; i++) { const at = t + i * beat, g = level(at)[2]; if (!g) continue; if (i % 2 === 0) { kick(at, g); bass(at, c[0], g * (i ? .7 : 1)); } shaker(at + beat / 2, g, .3); shaker(at + beat / 4, g * .4, -.3); shaker(at + beat * .75, g * .4, -.2); }
  }
  const wet = hall(send); for (const s of [0, 1]) for (let i = 0; i < N; i++) dry[s][i] += wet[s][i] * .5;
  return dry;
}

const EFFECTS = {
  tap: (x, i) => (Math.sin(TAU * 1750 * x) * Math.exp(-x * 130) + .5 * Math.sin(TAU * 620 * x) * Math.exp(-x * 70)) * Math.min(1, i / 20) * .2,
  pop: (x) => Math.sin(TAU * (430 * x + 900 * x * x)) * Math.min(1, x / .004) * Math.exp(-x * 17) * .17,
  chime: (x) => [[1046.5, 1, 3.2], [1568, .6, 3.8], [2093, .32, 5.5], [3136, .12, 8]].reduce((s, [f, g, d], k) => s + (x > k * .035 ? g * Math.sin(TAU * f * (x - k * .035)) * Math.exp(-(x - k * .035) * d) * Math.min(1, (x - k * .035) / .003) : 0), 0) * .085,
  low: (x) => Math.sin(TAU * (62 * x + 10 * (1 - Math.exp(-x * 6)))) * Math.min(1, x / .01) * Math.exp(-x * 3.4) * .34,
};
function effects(timing, WORK, bus, wet) {
  for (const s of timing.scenes) {
    const f = join(WORK, 'clips', `${s.id}.sfx.json`); if (!existsSync(f)) continue;
    for (const e of JSON.parse(readFileSync(f, 'utf8'))) {
      const a = Math.round((s.at + e.t) * SR), n = Math.round((e.name === 'whoosh' ? .75 : 1.8) * SR); let l = 0, l2 = 0, r = 0, r2 = 0;
      for (let i = 0; i < n && a + i < bus[0].length; i++) {
        const x = i / SR; let L, R;
        if (e.name === 'whoosh') { const k = x / .75, c = .02 + .1 * Math.sin(Math.PI * k), env = Math.sin(Math.PI * k) ** 2; l += c * (noise() - l); l2 += c * (l - l2); r += c * (noise() - r); r2 += c * (r - r2); L = l2 * env * .5 * (1.2 - k * .5); R = r2 * env * .5 * (.7 + k * .5); } else L = R = EFFECTS[e.name](x, i) * Math.min(1, (n - i) / 2000);
        bus[0][a + i] += L * e.gain; bus[1][a + i] += R * e.gain; wet[0][a + i] += L * e.gain * .25; wet[1][a + i] += R * e.gain * .25;
      }
    }
  }
}

const stamp = (t) => { const ms = Math.round(t * 1000), p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };

export async function mix(WORK, timing, OUT) {
  const N = Math.ceil(timing.total * SR), M = music(timing), bus = stereo(N), wet = stereo(N), duck = new Float32Array(N).fill(1);
  const bed = .062 / rms(M[0]); // the music sits about 24 dB under full scale
  effects(timing, WORK, bus, wet);
  const lines = timing.scenes.flatMap((s) => s.lines.map((l) => ({ ...l, from: s.at + l.start, to: s.at + l.end })));
  if (!process.argv.includes('--no-voice')) for (const l of lines) {
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', l.file, '-af', 'highpass=f=75,equalizer=f=240:t=q:w=1:g=-1.5,equalizer=f=3000:t=q:w=1.2:g=2,acompressor=threshold=-22dB:ratio=2.5:attack=8:release=120', '-f', 'f32le', '-ac', '1', '-ar', String(SR), '-'], { maxBuffer: 1 << 28 });
    const v = new Float32Array(raw.buffer, raw.byteOffset, raw.length >> 2), g = .125 / rms(v), a = Math.round(l.from * SR);
    for (let i = 0; i < v.length && a + i < N; i++) { const k = v[i] * g; for (const c of [0, 1]) { bus[c][a + i] += k; wet[c][a + i] += k * .035; } }
    const on = Math.round((l.from - .25) * SR), off = Math.round((l.to + .45) * SR); for (let i = Math.max(0, on); i < Math.min(N, off); i++) duck[i] = .42;
  }
  const room = hall(wet, .78, .4); let d = 1; const step = 1 / (.16 * SR), slow = 1 / (.7 * SR), pcm = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) {
    d += (duck[i] - d) * (duck[i] < d ? step : slow) * 3;
    const t = i / SR, fade = Math.min(1, t / 1.2) * Math.min(1, Math.max(0, (timing.total - t) / 1.6));
    for (const c of [0, 1]) pcm[i * 2 + c] = M[c][i] * bed * d * fade + bus[c][i] + room[c][i] * .6;
  }
  const rawf = join(WORK, 'mix.f32'); writeFileSync(rawf, Buffer.from(pcm.buffer));
  const src = ['-f', 'f32le', '-ar', String(SR), '-ac', '2', '-i', rawf], aim = 'loudnorm=I=-14:TP=-1.5:LRA=11';
  const probe = spawnSync('ffmpeg', ['-hide_banner', ...src, '-af', `${aim}:print_format=json`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr, m = JSON.parse(probe.slice(probe.lastIndexOf('{'), probe.lastIndexOf('}') + 1));
  const loud = `${aim}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,alimiter=limit=0.84:level=false,aresample=${SR}`;

  const list = join(WORK, 'list.txt'); writeFileSync(list, timing.scenes.map((s) => `file '${join(WORK, 'clips', `${s.id}.mp4`)}'`).join('\n'));
  const out = join(OUT, process.argv.includes('--no-voice') ? 'warmroute-film-no-voice.mp4' : 'warmroute-film.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, ...src, '-map', '0:v', '-map', '1:a', '-af', loud, '-c:v', 'libx264', '-preset', 'slow', '-crf', process.env.CRF || '19', '-tune', 'animation', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-metadata', 'title=WarmRoute', '-t', String(timing.total), out], { stdio: ['ignore', 'inherit', 'inherit'] });
  unlinkSync(rawf);
  writeFileSync(join(OUT, 'warmroute-film.srt'), lines.map((l, i) => `${i + 1}\n${stamp(l.from)} --> ${stamp(l.to + .15)}\n${l.cap}\n`).join('\n'));
  console.log(`${out}  ${timing.total.toFixed(1)} s`);
}
