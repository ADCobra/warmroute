/*
 * Hybrid logical clocks (HLC) for offline-first sync. A timestamp is "<wall ms, 13 digits>:<counter,
 * 4 digits>:<device id>", so plain string comparison orders them, ties are broken by device, and a
 * phone whose clock runs behind still produces timestamps after everything it has already seen.
 */

export type Hlc = string;

export function formatHlc(ms: number, counter: number, device: string): Hlc {
  return `${String(Math.max(0, Math.floor(ms))).padStart(13, '0')}:${String(counter).padStart(4, '0')}:${device}`;
}

export function parseHlc(h: Hlc) {
  const [ms, counter, ...rest] = h.split(':');
  return { ms: Number(ms), counter: Number(counter), device: rest.join(':') };
}

export function compareHlc(a: Hlc, b: Hlc) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A clock for one device. `now` is the next local event; `receive` merges a timestamp seen from elsewhere. */
export function hlcClock(device: string, wall: () => number = Date.now) {
  let last = { ms: 0, counter: 0 };
  return {
    now(): Hlc {
      const w = wall();
      last = w > last.ms ? { ms: w, counter: 0 } : { ms: last.ms, counter: last.counter + 1 };
      return formatHlc(last.ms, last.counter, device);
    },
    receive(remote: Hlc): Hlc {
      const r = parseHlc(remote);
      const w = wall();
      const ms = Math.max(w, last.ms, r.ms);
      const counter = ms === last.ms && ms === r.ms ? Math.max(last.counter, r.counter) + 1
        : ms === last.ms ? last.counter + 1 : ms === r.ms ? r.counter + 1 : 0;
      last = { ms, counter };
      return formatHlc(ms, counter, device);
    },
  };
}

/** Last-writer-wins register: the value with the greatest clock wins, in any merge order. */
export function lwwMerge<T>(a: { value: T; clock: Hlc }, b: { value: T; clock: Hlc }) {
  return compareHlc(a.clock, b.clock) >= 0 ? a : b;
}
