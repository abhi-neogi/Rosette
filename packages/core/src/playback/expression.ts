// How a guitarist would shape the notes: loudness from the score's dynamics and the beat, melody over
// accompaniment, rolled chords, slurs, and stretched time at fermatas, rit. and the final bars.
// Pure functions: the web app turns the result into sound (Web Audio).

import type { Placement } from '../fingering/engine';
import type { Measure, Note, Part } from '../musicxml/types';

export interface ExpressionStyle {
  range: number;
  voice: number;
  metric: number;
  roll: number;
  arp: number;
  jitterT: number;
  jitterV: number;
  fermata: number;
  rit: number;
  ending: number;
  legato: boolean;
  room: number;
}

/** 'plain' is even and strict; 'natural' and 'expressive' shape the music more. */
export const EXPRESSION = {
  plain: { range: 0, voice: 0, metric: 0, roll: 0, arp: 0.03, jitterT: 0, jitterV: 0, fermata: 1, rit: 1, ending: 1, legato: false, room: 0.12 },
  natural: { range: 0.8, voice: 1, metric: 1, roll: 0.011, arp: 0.035, jitterT: 0.006, jitterV: 0.04, fermata: 1.5, rit: 1.25, ending: 1.15, legato: true, room: 0.2 },
  expressive: { range: 1, voice: 1.4, metric: 1.3, roll: 0.017, arp: 0.045, jitterT: 0.011, jitterV: 0.06, fermata: 1.8, rit: 1.45, ending: 1.3, legato: true, room: 0.26 },
} satisfies Record<string, ExpressionStyle>; // prettier-ignore
export type ExpressionName = keyof typeof EXPRESSION;

const DYN: Record<string, number> = { pppp: 0.18, ppp: 0.22, pp: 0.32, p: 0.45, mp: 0.57, mf: 0.68, f: 0.8, ff: 0.9, fff: 0.97, ffff: 1 };
const ACCENTS: Record<string, number> = { sf: 0.2, sfz: 0.22, sffz: 0.26, fz: 0.2, rf: 0.15, rfz: 0.18, sfp: 0.2, fp: 0.18 };
const RIT = /^(rit|rall|ritard|riten|allarg|calando|smorz|slentando)/i;
const ATEMPO = /a tempo|tempo i\b|tempo primo|^tempo\b/i;
const CRESC = /^cresc/i;
const DIM = /^(dim|decresc)/i;

/** Dynamic level over time for one part: marks, hairpins and "cresc."/"dim." words. */
export function dynamicsOf(p: Pick<Part, 'expr'>): (t: number) => { level: number; accent: number } {
  const ex = p.expr || { dyn: [], wedges: [], words: [] };
  const marks: { t: number; v: number }[] = [],
    accents: { t: number; v: number }[] = [];
  for (const d of ex.dyn) {
    if (d.pct != null) {
      marks.push({ t: d.t, v: Math.max(0.15, Math.min(1, (d.pct / 100) * 0.8)) });
      continue;
    }
    const k = (d.mark || '').toLowerCase();
    if (DYN[k] != null) marks.push({ t: d.t, v: DYN[k] });
    if (ACCENTS[k] != null) accents.push({ t: d.t, v: ACCENTS[k] });
    if (k === 'fp' || k === 'sfp') marks.push({ t: d.t + 0.01, v: DYN.p });
  }
  marks.sort((a, b) => a.t - b.t);
  const base = (t: number) => {
    let v = 0.66;
    for (const m of marks) {
      if (m.t <= t + 1e-6) v = m.v;
      else break;
    }
    return v;
  };
  const nextMark = (t: number) => marks.find((m) => m.t > t + 1e-6);
  // hairpins: start..stop, rising (or falling) to the next marked level, or by a step if there is none
  const ramps: { a: number; b: number; up: boolean }[] = [];
  const ws = ex.wedges.slice().sort((a, b) => a.t - b.t);
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    if (w.type !== 'crescendo' && w.type !== 'diminuendo') continue;
    const stop = ws.slice(i + 1).find((x) => x.type === 'stop');
    ramps.push({ a: w.t, b: stop ? stop.t : w.t + 4, up: w.type === 'crescendo' });
  }
  for (const w of ex.words) {
    if (CRESC.test(w.text)) ramps.push({ a: w.t, b: (nextMark(w.t) || { t: w.t + 8 }).t, up: true });
    else if (DIM.test(w.text)) ramps.push({ a: w.t, b: (nextMark(w.t) || { t: w.t + 8 }).t, up: false });
  }
  return (t) => {
    let v = base(t);
    for (const r of ramps) {
      if (t <= r.a || t >= r.b + 1e-6) continue;
      const from = base(r.a),
        nm = nextMark(r.a);
      const to = nm && nm.t <= r.b + 2 ? nm.v : Math.max(0.15, Math.min(1, from + (r.up ? 0.16 : -0.16)));
      if (nm && nm.t <= r.b + 2 && t >= nm.t) continue; // the mark itself takes over
      v = from + ((to - from) * (t - r.a)) / Math.max(0.01, r.b - r.a);
    }
    const ac = accents.find((a) => Math.abs(a.t - t) < 1e-3);
    return { level: v, accent: ac ? ac.v : 0 };
  };
}

export interface TimeWarp {
  /** score position (quarters) -> seconds from the start of the piece */
  secs(q: number): number;
  /** seconds -> score position (the inverse) */
  quarters(sec: number): number;
}

/** Tempo stretch over the score (fermatas, rit., the final bars). strict: none, just the tempo. */
export function timeWarp(parts: Pick<Part, 'notes' | 'expr'>[], ms: Measure[], spq: number, X: ExpressionStyle, strict: boolean): TimeWarp {
  const total = ms.length ? ms[ms.length - 1].start + ms[ms.length - 1].length : 0;
  const g = 1 / 8,
    n = Math.ceil(total / g) + 2,
    F = new Float32Array(n).fill(1);
  const bump = (a: number, b: number, f0: number, f1: number) => {
    // linear ramp of the stretch from f0 to f1 over [a, b)
    const i0 = Math.max(0, Math.floor(a / g)),
      i1 = Math.min(n, Math.ceil(b / g));
    for (let i = i0; i < i1; i++) {
      const x = (i * g - a) / Math.max(g, b - a);
      F[i] = Math.max(F[i], f0 + (f1 - f0) * Math.min(1, Math.max(0, x)));
    }
  };
  if (!strict) {
    const words = parts.flatMap((p) => (p.expr || { words: [] }).words).sort((a, b) => a.t - b.t);
    let ritNearEnd = false;
    for (const w of words) {
      if (!RIT.test(w.text)) continue;
      const back = words.find((x) => x.t > w.t && ATEMPO.test(x.text));
      const end = back ? Math.min(back.t, w.t + 16) : Math.min(total, w.t + 6);
      bump(w.t, end, 1, X.rit);
      if ((!back && end >= total - 1e-6) || total - w.t < 8) ritNearEnd = true;
    }
    for (const p of parts)
      for (const nt of p.notes) if (nt.art && nt.art.fermata && !nt.deleted) bump(nt.start, nt.end, X.fermata, X.fermata);
    if (!ritNearEnd && ms.length) {
      const last = ms[ms.length - 1];
      bump(last.start, total, 1, X.ending);
    }
  }
  const C = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) C[i + 1] = C[i] + F[i] * g * spq;
  const secs = (q: number) => {
    q = Math.max(0, q);
    const i = Math.min(n - 1, Math.floor(q / g));
    return C[i] + (q - i * g) * F[i] * spq;
  };
  const quarters = (sec: number) => {
    let lo = 0,
      hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (C[mid + 1] <= sec) lo = mid + 1;
      else hi = mid;
    }
    const i = Math.min(n - 1, lo);
    return i * g + (sec - C[i]) / (F[i] * spq);
  };
  return { secs, quarters };
}

export interface ShapedNote {
  start: number;
  end: number;
  midi: number;
  vel: number;
  /** In the part shown (the others play softer). */
  mine: boolean;
  /** Delay (seconds) for rolled chords, bass first. */
  roll: number;
  jitter: number;
  legato: boolean;
  string: number | null;
  fret: number | null;
  grace: boolean;
  /** The last notes, which ring on. */
  final?: boolean;
}

export interface ShapeOptions {
  /** The part shown, whose fingering (assign) gives each note its string. */
  current: Part;
  assign: Map<string, Placement>;
  capo?: number;
  /** Strict time and no rolls (practising with a click). */
  practice?: boolean;
  random?: () => number;
}

/** Every note to play, with its loudness, length, string and pluck timing. */
export function shapeNotes(parts: Part[], ms: Measure[], X: ExpressionStyle, o: ShapeOptions): ShapedNote[] {
  const rnd = o.random || Math.random;
  const out: ShapedNote[] = [];
  const barOf = (t: number) => {
    let k = 0;
    for (let i = 0; i < ms.length; i++) {
      if (ms[i].start <= t + 1e-6) k = i;
      else break;
    }
    return ms[k];
  };
  for (const p of parts) {
    const dyn = dynamicsOf(p),
      mine = p === o.current;
    const notes = p.notes.filter((n) => !n.deleted);
    // notes struck together: melody on top a little louder, inner voices softer, bass solid
    const groups = new Map<number, Note[]>();
    for (const n of notes) {
      const k = Math.round(n.start * 960);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(n);
    }
    for (const grp of groups.values()) {
      grp.sort((a, b) => a.midi - b.midi);
      const arp = grp.some((n) => n.art && n.art.arp);
      grp.forEach((n, i) => {
        const d = dyn(n.start),
          m = barOf(n.start);
        let vel = 0.66 + (d.level - 0.66) * X.range;
        if (grp.length > 1) vel += X.voice * (i === grp.length - 1 ? 0.1 : i === 0 ? 0.03 : -0.08);
        const bq = m.beatType === 8 && m.beats % 3 === 0 ? 1.5 : 4 / m.beatType,
          at = n.start - m.start;
        if (Math.abs(at) < 1e-3) vel += 0.05 * X.metric;
        else if (Math.abs(at / bq - Math.round(at / bq)) > 1e-3) vel -= 0.03 * X.metric;
        const a = n.art || ({} as Partial<NonNullable<Note['art']>>);
        if (X.range) vel += (a.accent ? 0.14 : 0) + (a.strong ? 0.2 : 0) + d.accent + (a.ten ? 0.03 : 0);
        if (!mine) vel *= 0.7;
        vel += (rnd() * 2 - 1) * X.jitterV;
        let end = n.end;
        if (a.stacc && X.range) end = n.start + Math.max(0.12, (n.end - n.start) * 0.45);
        // rolled chords: bass first, a few milliseconds apart (more if the score asks for an arpeggio)
        const roll = o.practice ? 0 : (arp ? X.arp : grp.length >= 3 ? X.roll : grp.length === 2 ? X.roll * 0.4 : 0) * i;
        const pos = mine ? o.assign.get(n.id) : null;
        out.push({
          start: n.start,
          end,
          midi: n.midi,
          vel: Math.max(0.12, Math.min(1, vel)),
          mine,
          roll,
          jitter: o.practice ? 0 : (rnd() * 2 - 1) * X.jitterT,
          legato: X.legato && !!n.slurred && !n.grace,
          string: pos ? pos.s : null,
          fret: pos ? pos.f + (o.capo || 0) : null,
          grace: n.grace,
        });
      });
    }
  }
  out.sort((a, b) => a.start - b.start || a.midi - b.midi);
  // the same pitch struck at the same moment by two voices (a melody note shared with an arpeggio) is one pluck
  for (let i = out.length - 1; i > 0; i--) {
    const a = out[i - 1],
      b = out[i];
    if (a.midi === b.midi && Math.abs(a.start - b.start) < 1e-6 && a.mine === b.mine) {
      a.end = Math.max(a.end, b.end);
      a.vel = Math.max(a.vel, b.vel);
      a.roll = Math.min(a.roll, b.roll);
      if (a.string == null) {
        a.string = b.string;
        a.fret = b.fret;
      }
      out.splice(i, 1);
    }
  }
  // a new note on a string stops the one ringing on it
  const onString: Record<number, ShapedNote> = {};
  for (const n of out) {
    if (n.string == null) continue;
    const prev = onString[n.string];
    if (prev && prev.end > n.start + 1e-6) prev.end = Math.max(prev.start + 0.05, n.start);
    onString[n.string] = n;
  }
  // the last notes ring on
  const last = out.length ? Math.max(...out.map((n) => n.end)) : 0;
  for (const n of out) if (n.end >= last - 1e-6) n.final = true;
  return out;
}
