/*
 * Exhaustive model check of the claim protocol: the same state machine as formal/ClaimProtocol.tla,
 * explored breadth-first over EVERY interleaving of N phones with up to `maxLost` lost
 * acknowledgements. Runs in the tests and, on the Reliability page, in the browser.
 */

type Pc = 'read' | 'write' | 'won' | 'lost';
interface S { revision: number; owner: number; receipts: number; pc: Pc[]; seen: number[]; lost: number }

export interface ModelResult {
  ok: boolean;
  states: number;
  terminal: number;
  transitions: number;
  violation?: string;
  trace?: string[];
}

export function modelCheck({ phones = 3, maxLost = 2, checkRevision = true } = {}): ModelResult {
  const has = (s: S, p: number) => (s.receipts >> p) & 1;
  const next = (s: S): [S, string][] => {
    const out: [S, string][] = [];
    for (let p = 0; p < phones; p++) {
      const set = (patch: Partial<S>, pc: Pc, label: string, seen = s.seen) =>
        out.push([{ ...s, ...patch, pc: s.pc.map((x, i) => (i === p ? pc : x)), seen }, `phone ${p + 1}: ${label}`]);
      if (s.pc[p] === 'read') {
        const seen = s.seen.map((x, i) => (i === p ? s.revision : x));
        if (has(s, p)) set({}, s.owner === p ? 'won' : 'lost', 'reads its receipt', seen);
        else if (s.owner >= 0) set({}, 'lost', 'reads: already claimed', seen);
        else set({}, 'write', `reads revision ${s.revision}`, seen);
      } else if (s.pc[p] === 'write') {
        const ok = (!checkRevision || s.seen[p] === s.revision) && !has(s, p);
        if (ok) {
          const commit = { revision: s.revision + 1, owner: p, receipts: s.receipts | (1 << p) };
          set(commit, 'won', 'conditional write succeeds');
          if (s.lost < maxLost) set({ ...commit, lost: s.lost + 1 }, 'read', 'write commits, reply lost, retries');
        } else set({}, 'read', 'condition fails, re-reads');
      }
    }
    return out;
  };
  const init: S = { revision: 0, owner: -1, receipts: 0, pc: Array(phones).fill('read'), seen: Array(phones).fill(0), lost: 0 };
  const key = (s: S) => `${s.revision}|${s.owner}|${s.receipts}|${s.pc.join(',')}|${s.seen.join(',')}|${s.lost}`;
  const parent = new Map<string, [string, string] | null>([[key(init), null]]);
  const queue = [init];
  let terminal = 0;
  let transitions = 0;
  const traceTo = (k: string) => {
    const t: string[] = [];
    for (let p = parent.get(k); p; p = parent.get(p[0])) t.unshift(p[1]);
    return t;
  };
  while (queue.length) {
    const s = queue.shift()!;
    const k = key(s);
    const winners = s.pc.flatMap((x, i) => (x === 'won' ? [i] : []));
    const violation = winners.length > 1 ? 'Two phones were told they won (double claim)'
      : winners.some(w => w !== s.owner) ? 'A phone was told it won but is not the owner'
      : s.revision > 1 ? 'The claim was written twice' : undefined;
    if (violation) return { ok: false, states: parent.size, terminal, transitions, violation, trace: traceTo(k) };
    const ns = next(s);
    transitions += ns.length;
    if (!ns.length) {
      terminal++;
      if (!s.pc.every(x => x === 'won' || x === 'lost')) return { ok: false, states: parent.size, terminal, transitions, violation: 'Deadlock: a phone never got an answer', trace: traceTo(k) };
    }
    for (const [n, label] of ns) {
      const nk = key(n);
      if (!parent.has(nk)) { parent.set(nk, [k, label]); queue.push(n); }
    }
  }
  return { ok: true, states: parent.size, terminal, transitions };
}
