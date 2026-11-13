// Guitar fingering engine.
// Finds the cheapest sequence of (string, fret, hand position) choices for a part using dynamic
// programming over "events" (moments where at least one note starts). Each event's state covers every
// note sounding at that moment, so a held bass note keeps its string while the melody moves around it.
// Strings are numbered from 0 = high e to 5 = low E.

import type { Note } from '../musicxml/types';

const EPS = 1e-6;

/** The notes the engine needs (a parsed Note has all of these). */
export type EngineNote = Pick<Note, 'id' | 'midi' | 'start' | 'end' | 'measure'> &
  Partial<Pick<Note, 'deleted' | 'unison' | 'effEnd' | 'grace' | 'segs' | 'flat' | 'edit' | 'added'>>;
export interface EnginePart {
  notes: EngineNote[];
}

/** Open-string pitches as MIDI numbers, string 1 (high e) first. */
export const TUNINGS = {
  standard: { label: 'Standard (E A D G B E)', strings: [64, 59, 55, 50, 45, 40] },
  dropD: { label: 'Drop D (D A D G B E)', strings: [64, 59, 55, 50, 45, 38] },
  halfDown: { label: 'Half step down', strings: [63, 58, 54, 49, 44, 39] },
  dadgad: { label: 'DADGAD', strings: [62, 57, 55, 50, 45, 38] },
  openG: { label: 'Open G (D G D G B D)', strings: [62, 59, 55, 50, 43, 38] },
  openD: { label: 'Open D (D A D F# A D)', strings: [62, 57, 54, 50, 45, 38] },
} as const;
export type TuningName = keyof typeof TUNINGS;

/**
 * A style is a set of weights for the cost function.
 *  wPos: cost per fret of hand position (higher = prefer the low frets)
 *  wOpen: cost per open-string note (negative = prefer open strings)
 *  shift / shiftFixed: cost per fret moved / per position change
 *  wString: cost per string number (negative = prefer thicker strings, warmer tone)
 */
export interface Style {
  label: string;
  hint: string;
  wPos: number;
  ring: number;
  wOpen: number;
  shift: number;
  shiftFixed: number;
  bigJump: number;
  stretch: number;
  barre: number;
  cross: number;
  wString: number;
  wHigh12: number;
}

export const STYLES = {
  balanced: { label: 'Balanced', hint: 'A sensible mix of low positions, few shifts and comfortable stretches.',
    wPos: 0.25, ring: 0.5, wOpen: -0.4, shift: 0.6, shiftFixed: 1.2, bigJump: 0.5, stretch: 2, barre: 1.5, cross: 0.6, wString: 0, wHigh12: 0.3 },
  easy: { label: 'Easiest', hint: 'Lowest frets and open strings wherever possible. Best for beginners.',
    wPos: 0.55, ring: 0.3, wOpen: -1.0, shift: 0.5, shiftFixed: 1.0, bigJump: 0.5, stretch: 3.5, barre: 3, cross: 0.6, wString: 0, wHigh12: 0.6 },
  position: { label: 'Fewest shifts', hint: 'Stays in one hand position as long as it can, even if that means higher frets.',
    wPos: 0.1, ring: 0.4, wOpen: -0.2, shift: 1.6, shiftFixed: 3.5, bigJump: 1, stretch: 1.5, barre: 1.2, cross: 0.4, wString: 0, wHigh12: 0.2 },
  warm: { label: 'Warm tone', hint: 'Avoids open strings and favours thicker strings, for a rounder, singing sound.',
    wPos: 0.06, ring: 0.5, wOpen: 1.2, shift: 0.7, shiftFixed: 1.2, bigJump: 0.5, stretch: 2, barre: 1.5, cross: 0.3, wString: -0.25, wHigh12: 0.25 },
} satisfies Record<string, Style>; // prettier-ignore
export type StyleName = keyof typeof STYLES;

const SPAN_COST = [0, 0, 0.1, 0.4, 1.5, 4, 9];
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
/** "C#4"; flat: spell black keys as flats (when the score writes them that way). */
export function noteName(midi: number, flat?: boolean): string {
  return (flat ? FLATS : NAMES)[midi % 12] + (Math.floor(midi / 12) - 1);
}

export interface Placement {
  s: number;
  f: number;
}
export interface EventInfo {
  open?: boolean;
  barre?: boolean;
  stretch?: boolean;
  span?: number;
  relaxed?: boolean;
}
export interface FingerEvent {
  t: number;
  /** Notes plucked at this moment, highest first. */
  on: EngineNote[];
  /** Notes still ringing from earlier moments. */
  held: EngineNote[];
  sounding: EngineNote[];
  /** Time to the next moment, and since the previous one (quarters). */
  gap: number;
  dt: number;
  /** Hand position (index finger fret) chosen here, null for open strings only. */
  h?: number | null;
  info?: EventInfo;
  empty?: boolean;
  relaxed?: boolean;
  released?: boolean;
}

// ---------- events ----------
export function buildEvents(part: EnginePart, { sustain = true }: { sustain?: boolean } = {}): FingerEvent[] {
  const notes = part.notes
    .filter((n) => !n.deleted)
    .slice()
    .sort((a, b) => a.start - b.start || b.midi - a.midi);
  // A re-struck pitch cuts off the earlier copy of that pitch.
  const lastByMidi = new Map<number, EngineNote>();
  for (const n of notes) {
    n.effEnd = n.end;
    const prev = lastByMidi.get(n.midi);
    if (prev && prev.effEnd! > n.start + EPS) prev.effEnd = Math.max(prev.start + EPS, n.start);
    lastByMidi.set(n.midi, n);
  }
  const events: FingerEvent[] = [];
  let i = 0;
  while (i < notes.length) {
    const t = notes[i].start;
    const onset: EngineNote[] = [];
    while (i < notes.length && Math.abs(notes[i].start - t) < EPS) onset.push(notes[i++]);
    // de-duplicate unisons (the same pitch in two voices): keep the longest
    const byMidi = new Map<number, EngineNote>();
    for (const n of onset) {
      const k = byMidi.get(n.midi);
      if (!k || n.end > k.end) byMidi.set(n.midi, n);
    }
    for (const n of onset) {
      if (byMidi.get(n.midi) !== n) n.unison = byMidi.get(n.midi)!.id;
      else delete n.unison;
    }
    const on = [...byMidi.values()].sort((a, b) => b.midi - a.midi);
    const onM = new Set(on.map((n) => n.midi));
    const held: EngineNote[] = [];
    if (sustain) {
      for (const e of events.length ? events[events.length - 1].sounding : []) {
        if (e.effEnd! > t + EPS && !onM.has(e.midi)) held.push(e);
      }
    }
    events.push({ t, on, held, sounding: on.concat(held), gap: 0, dt: 0 });
  }
  // next-onset gap, used for rhythm display and shift timing
  for (let k = 0; k < events.length; k++) {
    const e = events[k];
    e.gap = k + 1 < events.length ? events[k + 1].t - e.t : Math.max(...e.on.map((n) => n.end - n.start), 0.25);
    e.dt = k > 0 ? e.t - events[k - 1].t : 4;
  }
  return events;
}

// ---------- candidates ----------
export function candidates(midi: number, tuning: readonly number[], capo: number, maxFret: number): Placement[] {
  const out: Placement[] = [];
  tuning.forEach((open, s) => {
    const f = midi - (open + capo);
    if (f >= 0 && f <= maxFret - capo) out.push({ s, f });
  });
  return out;
}

interface Ctx {
  tuning: readonly number[];
  capo: number;
  maxFret: number;
  style: Style;
  locks: Map<string, number>;
  penalties: Map<string, number>;
}
interface Assignment {
  strings: number[];
  frets: number[];
}
interface State {
  strings: number[];
  frets: number[];
  h: number | null;
  hand?: number | null;
  cost: number;
  back: State | null;
  info?: EventInfo;
  ev: number;
  strOf: Map<string, number>;
  plucked?: (number | null)[];
  sig?: string;
}

// ---------- static (per-moment) cost ----------
function handRange(frets: number[]) {
  let minF = 99,
    maxF = -1,
    n = 0;
  for (const f of frets)
    if (f > 0) {
      n++;
      if (f < minF) minF = f;
      if (f > maxF) maxF = f;
    }
  if (!n) return null;
  return { minF, maxF, n };
}

function fingersOk(frets: number[], minF: number): { ok: boolean; barre?: boolean } {
  let count = 0,
    atMin = 0;
  for (const f of frets)
    if (f > 0) {
      count++;
      if (f === minF) atMin++;
    }
  if (count <= 4) return { ok: true, barre: false };
  if (count - atMin + 1 <= 4 && atMin >= 2) return { ok: true, barre: true };
  return { ok: false };
}

// Enumerate playable assignments for the notes sounding at one event.
function enumerate(ev: FingerEvent, ctx: Ctx, relax: boolean): Assignment[] {
  const notes = ev.sounding;
  const cands = notes.map((n) => {
    let c = candidates(n.midi, ctx.tuning, ctx.capo, ctx.maxFret);
    const lock = ctx.locks.get(n.id);
    if (lock != null) {
      const l = c.filter((x) => x.s === lock);
      if (l.length) c = l;
    }
    return c;
  });
  const out: Assignment[] = [];
  const used = new Array<boolean>(6).fill(false);
  const strings = new Array<number>(notes.length),
    frets = new Array<number>(notes.length);
  const LIMIT = 6000;
  (function rec(k: number, minF: number, maxF: number) {
    if (out.length >= LIMIT) return;
    if (k === notes.length) {
      out.push({ strings: strings.slice(), frets: frets.slice() });
      return;
    }
    for (const c of cands[k]) {
      if (used[c.s]) continue;
      let mn = minF,
        mx = maxF;
      if (c.f > 0) {
        mn = Math.min(mn, c.f);
        mx = Math.max(mx, c.f);
      }
      if (!relax && mx >= 0 && mx - mn > 6) continue;
      used[c.s] = true;
      strings[k] = c.s;
      frets[k] = c.f;
      rec(k + 1, mn, mx);
      used[c.s] = false;
    }
  })(0, 99, -1);
  return out;
}

// For an assignment, list the hand positions (index-finger fret) that can play it, with costs.
function positionsFor(a: Assignment, ev: FingerEvent, ctx: Ctx, relax: boolean): { h: number | null; cost: number; info: EventInfo }[] {
  const P = ctx.style;
  const r = handRange(a.frets);
  let base = 0;
  // open strings and string preference count only for notes plucked now
  for (let k = 0; k < ev.on.length; k++) {
    const s = a.strings[k],
      f = a.frets[k],
      n = ev.on[k];
    if (f === 0) base += P.wOpen;
    base += P.wString * s;
    const pen = ctx.penalties.get(n.id + ':' + s);
    if (pen) base += pen;
  }
  // crossed strings: a higher note on a thicker string than a lower note
  const ns = ev.sounding;
  for (let x = 0; x < ns.length; x++)
    for (let y = x + 1; y < ns.length; y++) {
      if (ns[x].midi !== ns[y].midi && ns[x].midi > ns[y].midi !== a.strings[x] < a.strings[y]) base += P.cross;
    }
  if (!r) return [{ h: null, cost: base, info: { open: true } }];
  const span = r.maxF - r.minF;
  const fo = fingersOk(a.frets, r.minF);
  let infeasible = 0;
  if (!fo.ok) {
    if (!relax) return [];
    infeasible += 40;
  }
  const maxSpan = r.minF >= 7 ? 5 : 4;
  if (span > maxSpan) {
    if (!relax) return [];
    infeasible += 40;
  }
  base += (SPAN_COST[span] ?? 15) + infeasible;
  if (fo.barre) base += P.barre;
  if (r.maxF > 12) base += P.wHigh12 * (r.maxF - 12);
  base += P.wPos * r.minF;
  const res: { h: number | null; cost: number; info: EventInfo }[] = [];
  // index finger can sit anywhere from (top fret - 4) up to the lowest fretted note
  for (let h = Math.max(1, r.maxF - 4); h <= r.minF; h++) {
    let c = base;
    const stretch = r.maxF - h >= 4;
    if (stretch) c += P.stretch * (h <= 4 ? 1.5 : 1);
    res.push({ h, cost: c, info: { barre: fo.barre, stretch, span, relaxed: infeasible > 0 } });
  }
  if (!res.length) res.push({ h: r.minF, cost: base + P.stretch * 2, info: { stretch: true, span, relaxed: true } });
  return res;
}

function moveCost(hp: number | null, h: number | null, dt: number, P: Style): number {
  if (hp == null || h == null) return 0;
  const d = Math.abs(h - hp);
  if (!d) return 0;
  let c = P.shiftFixed + P.shift * d + (d > 4 ? P.bigJump * (d - 4) : 0);
  if (dt < 0.5 - EPS) c *= 1.5;
  return c;
}

// ---------- solver ----------
export interface SolveOptions {
  tuning?: readonly number[];
  capo?: number;
  maxFret?: number;
  style?: Style;
  /** note id -> string the user chose (or a pin keeping an earlier choice) */
  locks?: Map<string, number>;
  /** "noteId:string" -> extra cost (pushes away from earlier versions) */
  penalties?: Map<string, number>;
  /** Keep held notes ringing on their strings (default true). */
  sustain?: boolean;
}
export interface Stats {
  shifts: number;
  bigShifts: number;
  stretches: number;
  barres: number;
  open: number;
  maxFret: number;
  avgFret: number;
  notes: number;
}
export interface Solution {
  assign: Map<string, Placement>;
  events: FingerEvent[];
  cost: number;
  unplayable: Set<string>;
  stats: Stats;
}

export function solve(part: EnginePart, opts: SolveOptions = {}): Solution {
  const ctx: Ctx = {
    tuning: opts.tuning || TUNINGS.standard.strings,
    capo: opts.capo || 0,
    maxFret: opts.maxFret || 19,
    style: opts.style || STYLES.balanced,
    locks: opts.locks || new Map(),
    penalties: opts.penalties || new Map(),
  };
  const events = buildEvents(part, { sustain: opts.sustain !== false });
  const unplayable = new Set<string>();

  let layer: State[] = [{ strings: [], frets: [], h: null, cost: 0, back: null, ev: -1, strOf: new Map() }];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    // drop notes that no string can reach
    const fil = (n: EngineNote) => {
      if (candidates(n.midi, ctx.tuning, ctx.capo, ctx.maxFret).length) return true;
      unplayable.add(n.id);
      return false;
    };
    ev.on = ev.on.filter(fil);
    ev.held = ev.held.filter(fil);
    // more than six notes: release held notes first, then the lowest onsets
    while (ev.on.length + ev.held.length > 6) {
      if (ev.held.length) ev.held.pop();
      else unplayable.add(ev.on.pop()!.id);
    }
    ev.sounding = ev.on.concat(ev.held);
    ev.released = false;
    if (!ev.sounding.length) {
      ev.empty = true;
      continue;
    }

    let next = step(layer, ev, ctx, false, true);
    if (!next.length && ev.held.length) {
      // can't keep the held notes ringing here; let them go
      ev.held = [];
      ev.sounding = ev.on.slice();
      ev.released = true;
      next = step(layer, ev, ctx, false, false);
    }
    if (!next.length) {
      ev.relaxed = true;
      next = step(layer, ev, ctx, true, false);
    }
    if (!next.length) {
      ev.on.forEach((n) => unplayable.add(n.id));
      ev.empty = true;
      continue;
    }
    next.forEach((s) => (s.ev = i));
    layer = next;
  }

  // backtrack
  let best: State | null = null;
  for (const s of layer) if (!best || s.cost < best.cost) best = s;
  const assign = new Map<string, Placement>();
  const evState = new Array<State | null>(events.length).fill(null);
  for (let s = best; s && s.ev >= 0; s = s.back) evState[s.ev] = s;
  events.forEach((ev, i) => {
    const s = evState[i];
    if (!s) return;
    ev.h = s.h;
    ev.info = s.info;
    ev.on.forEach((n, k) => assign.set(n.id, { s: s.strings[k], f: s.frets[k] }));
  });
  // unison duplicates follow the note they double
  for (const n of part.notes) if (n.unison && assign.has(n.unison)) assign.set(n.id, assign.get(n.unison)!);
  return { assign, events, cost: best ? best.cost : 0, unplayable, stats: stats(events, assign) };
}

// One DP step. keepHeld: held notes must stay on the string chosen earlier.
function step(layer: State[], ev: FingerEvent, ctx: Ctx, relax: boolean, keepHeld: boolean): State[] {
  const P = ctx.style;
  // group previous states by the strings they used for this event's held notes
  const heldIds = keepHeld ? ev.held.map((n) => n.id) : [];
  const buckets = new Map<string, Map<string, State>>();
  for (const ps of layer) {
    let key = '';
    if (heldIds.length) {
      let bad = false;
      key = heldIds
        .map((id) => {
          const v = ps.strOf.get(id);
          if (v == null) bad = true;
          return v;
        })
        .join(',');
      if (bad) continue;
    }
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = new Map()));
    const sk = ps.h + '|' + (ps.sig || '');
    const cur = b.get(sk);
    if (!cur || ps.cost < cur.cost) b.set(sk, ps);
  }
  if (!buckets.size) return [];
  const assigns = enumerate(ev, ctx, relax);
  const nOn = ev.on.length;
  const out = new Map<string, State>();
  for (const a of assigns) {
    let key = '';
    if (heldIds.length) key = a.strings.slice(nOn).join(',');
    const b = buckets.get(key);
    if (!b) continue;
    const pos = positionsFor(a, ev, ctx, relax);
    for (const p of pos) {
      for (const ps of b.values()) {
        const hp = ps.h;
        const h = p.h == null ? hp : p.h; // open-only moments carry the hand position
        let c = ps.cost + p.cost + moveCost(hp, h, ev.dt, P);
        // re-using a string that just played a different note cuts it short
        if (ps.plucked)
          for (let k = 0; k < nOn; k++) {
            const prevMidi = ps.plucked[a.strings[k]];
            if (prevMidi != null && prevMidi !== ev.on[k].midi) c += P.ring;
          }
        const k = a.strings.join(',') + '|' + h;
        const cur = out.get(k);
        if (!cur || c < cur.cost) {
          out.set(k, { strings: a.strings, frets: a.frets, h, hand: p.h, cost: c, back: ps, info: p.info, ev: -1, strOf: new Map() });
        }
      }
    }
  }
  const res = [...out.values()];
  for (const s of res) {
    s.strOf = new Map();
    ev.sounding.forEach((n, k) => s.strOf.set(n.id, s.strings[k]));
    s.plucked = new Array<number | null>(6).fill(null);
    const sig: string[] = [];
    for (let k = 0; k < nOn; k++) {
      s.plucked[s.strings[k]] = ev.on[k].midi;
      sig.push(s.strings[k] + ':' + ev.on[k].midi);
    }
    s.sig = sig.join(',');
  }
  // keep the layer small
  if (res.length > 600) {
    res.sort((x, y) => x.cost - y.cost);
    res.length = 600;
  }
  return res;
}

function stats(events: FingerEvent[], assign: Map<string, Placement>): Stats {
  let shifts = 0,
    bigShifts = 0,
    stretches = 0,
    barres = 0,
    open = 0,
    maxFret = 0,
    lastH: number | null = null,
    fretted = 0,
    posSum = 0;
  for (const ev of events) {
    if (ev.empty || ev.h === undefined) continue;
    if (ev.info && ev.info.stretch) stretches++;
    if (ev.info && ev.info.barre) barres++;
    for (const n of ev.on) {
      const a = assign.get(n.id);
      if (!a) continue;
      if (a.f === 0) open++;
      else {
        fretted++;
        posSum += a.f;
      }
      maxFret = Math.max(maxFret, a.f);
    }
    const hand = ev.info && !ev.info.open ? ev.h : null;
    if (hand != null) {
      if (lastH != null && hand !== lastH) {
        shifts++;
        if (Math.abs(hand - lastH) > 4) bigShifts++;
      }
      lastH = hand;
    }
  }
  return { shifts, bigShifts, stretches, barres, open, maxFret, avgFret: fretted ? posSum / fretted : 0, notes: assign.size };
}

/** Penalties that push the solver away from earlier versions. */
export function penaltiesFrom(
  assigns: Map<string, Placement>[],
  weight: number,
  filter?: (id: string) => boolean,
): Map<string, number> {
  const p = new Map<string, number>();
  for (const a of assigns)
    for (const [id, v] of a) {
      if (filter && !filter(id)) continue;
      const k = id + ':' + v.s;
      p.set(k, (p.get(k) || 0) + weight);
    }
  return p;
}

export function sameAssign(a: Map<string, Placement>, b: Map<string, Placement>, ids: string[]): boolean {
  for (const id of ids) {
    const x = a.get(id),
      y = b.get(id);
    if (!x || !y || x.s !== y.s) return false;
  }
  return true;
}

/** Suggested left-hand finger (0 = open) for a note at fret f with the hand at position h. */
export function finger(f: number, h: number | null | undefined): number {
  if (!f) return 0;
  if (h == null) return 1;
  return Math.max(1, Math.min(4, f - h + 1));
}
