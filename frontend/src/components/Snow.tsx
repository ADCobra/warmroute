import { useEffect, useRef } from 'react';

/**
 * Falling pixel snow behind the app. Square "pixel" flakes plus a few drifting snowflake glyphs.
 * Stops when the tab is hidden, and draws one still frame for people who prefer reduced motion.
 */
export function Snow({ enabled = true }: { enabled?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !enabled) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = 0, h = 0, raf = 0, last = performance.now();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    type Flake = { x: number; y: number; s: number; v: number; drift: number; a: number; glyph: boolean };
    let flakes: Flake[] = [];
    const make = (top = false): Flake => {
      const glyph = Math.random() < 0.025;
      return {
        x: Math.random() * w, y: top ? -20 : Math.random() * h,
        s: glyph ? 18 + Math.random() * 18 : [2, 3, 3, 4, 5][Math.floor(Math.random() * 5)],
        v: glyph ? 12 + Math.random() * 10 : 14 + Math.random() * 38, drift: Math.random() * Math.PI * 2,
        a: glyph ? 0.85 : 0.55 + Math.random() * 0.45, glyph,
      };
    };
    const resize = () => {
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.round(Math.min(160, (w * h) / 9000));
      flakes = Array.from({ length: n }, () => make());
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        ctx.globalAlpha = f.a;
        if (f.glyph) {
          ctx.fillStyle = '#3d6fd6';
          ctx.font = `${f.s}px system-ui`;
          ctx.fillText('❄', Math.round(f.x), Math.round(f.y));
        } else {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(Math.round(f.x), Math.round(f.y), f.s, f.s);
        }
      }
      ctx.globalAlpha = 1;
    };
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.drift += dt * 0.8;
        f.y += f.v * dt;
        f.x += Math.sin(f.drift) * 12 * dt;
        if (f.y > h + 20) flakes[i] = make(true);
      }
      draw();
      raf = requestAnimationFrame(tick);
    };
    const vis = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden && !still) { last = performance.now(); raf = requestAnimationFrame(tick); }
    };
    resize();
    draw();
    if (!still) raf = requestAnimationFrame(tick);
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', vis);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [enabled]);
  if (!enabled) return null;
  return <canvas ref={ref} className="snow-canvas" aria-hidden />;
}
