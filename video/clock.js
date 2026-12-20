/*
 * Film clock: injected into the stage and into every app frame before anything else runs. Time only moves when the
 * recorder says so, one film frame at a time, so every frame is sharp and nothing stutters however slow a frame is to draw.
 */
(() => {
  if (window.__vt) return;
  const real = { setTimeout: window.setTimeout.bind(window), Date, now: performance.now.bind(performance) };
  let top;
  try { top = window.top.__vt; } catch { /* other origin */ }
  const clock = top ? top.clock : { t: 0, base: window.__FILM_BASE ?? Date.now() };
  let id = 1;
  const timers = new Map();
  let rafs = new Map();
  window.setTimeout = (f, ms = 0, ...a) => { timers.set(++id, { at: clock.t + Math.max(0, +ms || 0), f, a }); return id; };
  window.setInterval = (f, ms = 0, ...a) => { const every = Math.max(4, +ms || 0); timers.set(++id, { at: clock.t + every, every, f, a }); return id; };
  window.clearTimeout = window.clearInterval = (n) => { timers.delete(n); };
  window.requestAnimationFrame = (f) => { rafs.set(++id, f); return id; };
  window.cancelAnimationFrame = (n) => { rafs.delete(n); };
  window.requestIdleCallback = (f) => window.setTimeout(() => f({ didTimeout: false, timeRemaining: () => 10 }), 1);
  window.cancelIdleCallback = window.clearTimeout;
  performance.now = () => clock.t;
  window.Date = class extends real.Date {
    constructor(...a) { if (a.length) super(...a); else super(clock.base + clock.t); }
    static now() { return Math.round(clock.base + clock.t); }
  };
  const call = (f, ...a) => { try { if (typeof f === 'function') f(...a); } catch (e) { console.error(e); } };
  const seen = new WeakSet();
  const kids = () => [...document.querySelectorAll('iframe')].map((f) => { try { return f.contentWindow.__vt; } catch { return null; } }).filter(Boolean);
  const vt = window.__vt = {
    clock, real,
    timers() {
      for (let i = 0; i < 200; i++) {
        const due = [...timers].filter(([, x]) => x.at <= clock.t).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [n, x] = due;
        if (x.every) x.at = Math.max(x.at + x.every, clock.t - x.every); else timers.delete(n);
        call(x.f, ...x.a);
      }
      for (const k of kids()) k.timers();
    },
    frames() {
      const now = rafs; rafs = new Map();
      for (const f of now.values()) call(f, clock.t);
      for (const k of kids()) k.frames();
    },
    styles(dt) {
      for (const a of document.getAnimations()) {
        if (a.playState === 'finished' && !seen.has(a)) continue;
        const end = Number(a.effect?.getComputedTiming().endTime ?? 0);
        if (!seen.has(a)) { seen.add(a); a.pause(); a.currentTime = 0; }
        else if (a.playState !== 'finished') { const t = Number(a.currentTime ?? 0) + dt; if (t >= end) a.finish(); else a.currentTime = t; }
      }
      for (const k of kids()) k.styles(dt);
    },
    async step(dt) {
      clock.t += dt;
      vt.timers();
      vt.frames();
      // Let promises, React and map workers finish what this frame started.
      for (let i = 0; i < 3; i++) await new Promise((r) => real.setTimeout(r, 0));
      vt.styles(dt);
    },
  };
})();
