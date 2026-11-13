// Scale fingering patterns for single-line exercises (scales, modes): the shapes guitar methods teach, rather
// than whatever the fingering solver finds cheapest. Ported from the original app.
//
//   byCounts(asc, rootString, counts)  notes per string, e.g. Segovia's C major 2-3-4-3-3 from string 5
//   inPosition(asc, h)                 everything inside one hand position (one finger per fret)
//   positions(asc)                     the positions a scale fits in
//   applyPlacement(events, placed)     -> per event [{ s, f, fg }] (string, fret, left-hand finger)
//
// asc: the ascending notes as MIDI numbers. Strings: index 0 = string 1 (high e) ... 5 = string 6 (low E).

export const OPEN = [64, 59, 55, 50, 45, 40]; // standard tuning
const MAXF = 20;

export interface Placed {
  midi: number;
  s: number;
  f: number;
  /** left-hand finger, 0 = open */
  fg?: number;
}
export interface Fingered {
  s: number;
  f: number;
  fg: number;
}

/** From the root's string upward: the first counts[0] notes on it, the next counts[1] on the next string...
 * Notes left over when the counts run out go on the last string used. */
export function byCounts(asc: number[], rootString: number, counts: number[]): Placed[] | null {
  let s = rootString - 1,
    k = 0,
    used = 0;
  const out: Placed[] = [];
  for (const m of asc) {
    while (k < counts.length && used >= counts[k] && s > 0) {
      s--;
      k++;
      used = 0;
    }
    const f = m - OPEN[s];
    if (f < 0 || f > MAXF) return null; // doesn't fit on the neck this way
    out.push({ midi: m, s, f });
    used++;
  }
  // frets on one string must rise with the scale
  for (let i = 1; i < out.length; i++) if (out[i].s === out[i - 1].s && out[i].f <= out[i - 1].f) return null;
  return fingers(out);
}

/** Index finger at fret h, one finger per fret (h .. h+3), reaching one fret either side when needed.
 * Each note goes on the lowest string that can still reach it, walking up the strings. */
export function inPosition(asc: number[], h: number): Placed[] | null {
  let s = 5;
  const out: Placed[] = [];
  const reach = (f: number) => (h === 0 ? f >= 0 && f <= 4 : f >= h - 1 && f <= h + 4);
  for (const m of asc) {
    while (s >= 0 && !(reach(m - OPEN[s]) && (h === 0 || m - OPEN[s] > 0))) {
      if (m - OPEN[s] < (h === 0 ? 0 : h - 1)) return null; // already below the position on this string
      s--;
    }
    if (s < 0) return null;
    out.push({ midi: m, s, f: m - OPEN[s] });
  }
  // a stretch backward and forward on the same string is too much
  for (let st = 0; st < 6; st++) {
    const fs = out.filter((p) => p.s === st && p.f > 0).map((p) => p.f);
    if (fs.length && Math.max(...fs) - Math.min(...fs) > 4) return null;
  }
  out.forEach((p) => {
    p.fg = p.f === 0 ? 0 : Math.max(1, Math.min(4, p.f - Math.max(1, h) + 1));
  });
  return out;
}

export function positions(asc: number[]): number[] {
  const found: number[] = [];
  for (let h = 1; h <= 14; h++) if (inPosition(asc, h)) found.push(h);
  return found;
}

/** Left-hand fingers for a notes-per-string pattern. Working from the top string down: a string whose notes fit
 * in four frets keeps one hand position. A string that needs more shifts on it, and the shift lands in the
 * position the next string uses (Segovia's C major: G string 2 4 | 5 7, fingers 1 3 | 1 3). */
function fingers(out: Placed[]): Placed[] {
  const byString = new Map<number, Placed[]>();
  out.forEach((p) => {
    if (!byString.has(p.s)) byString.set(p.s, []);
    byString.get(p.s)!.push(p);
  });
  const order = [...byString.keys()].sort((a, b) => a - b); // top string first
  let nextH: number | null = null;
  for (const s of order) {
    const ps = byString.get(s)!,
      fr = ps.filter((p) => p.f > 0);
    if (!fr.length) {
      ps.forEach((p) => (p.fg = 0));
      continue;
    }
    const lo = Math.min(...fr.map((p) => p.f)),
      hi = Math.max(...fr.map((p) => p.f));
    let h: number | null;
    if (nextH != null && lo >= nextH && hi <= nextH + 3) h = nextH; // the next string's position fits
    else if (hi - lo <= 4) h = lo; // its own position (a stretch at most)
    else h = null;
    if (h != null) {
      const hh = h;
      ps.forEach((p) => (p.fg = p.f === 0 ? 0 : clampF(p.f - hh + 1, p.f, lo, hi)));
      nextH = h;
      continue;
    }
    // more than four frets on one string: split it, the upper notes in the next string's position
    const target: number = nextH != null ? nextH : hi - 3;
    const tail: Placed[] = fr.filter((p) => p.f >= target),
      head: Placed[] = fr.filter((p) => p.f < target);
    const h1: number = head.length ? Math.min(...head.map((p) => p.f)) : target;
    head.forEach((p) => (p.fg = clampF(p.f - h1 + 1, p.f, h1, Math.max(...head.map((q) => q.f)))));
    const tlo = Math.min(...tail.map((p) => p.f)),
      thi = Math.max(...tail.map((p) => p.f));
    tail.forEach((p) => (p.fg = clampF(p.f - tlo + 1, p.f, tlo, thi)));
    ps.filter((p) => p.f === 0).forEach((p) => (p.fg = 0));
    nextH = h1;
  }
  return out;
}
/** A four-fret stretch (e.g. 3 5 7) is fingered 1 · 4 with the middle note on 2 or 3. */
function clampF(fg: number, f: number, lo: number, hi: number) {
  if (hi - lo >= 4) return f === lo ? 1 : f === hi ? 4 : Math.max(2, Math.min(3, f - lo));
  return Math.max(1, Math.min(4, fg));
}

/** Map a placement of the ascending notes onto the whole exercise. Coming down uses the same places; a note only
 * in the descending form (melodic minor) goes where it's closest to its neighbour. */
export function applyPlacement(events: { midi: number }[][], placed: Placed[]): (Fingered | null)[][] {
  const at = new Map(placed.map((p) => [p.midi, p]));
  let prev: Placed = placed[0];
  return events.map((evt) =>
    evt.map((n) => {
      let p: Placed | null | undefined = at.get(n.midi);
      if (!p) {
        let best: { s: number; f: number; cost: number } | null = null;
        for (let s = 0; s < 6; s++) {
          const f = n.midi - OPEN[s];
          if (f < 0 || f > MAXF) continue;
          const cost = Math.abs(f - prev.f) + Math.abs(s - prev.s) * 0.5;
          if (!best || cost < best.cost) best = { s, f, cost };
        }
        p = best
          ? { midi: n.midi, s: best.s, f: best.f, fg: best.f === 0 ? 0 : Math.max(1, Math.min(4, best.f - (prev.f - (prev.fg || 1) + 1) + 1)) }
          : null;
      }
      if (p) prev = p;
      return p ? { s: p.s, f: p.f, fg: p.fg ?? 0 } : null;
    }),
  );
}

/** The strings a scale's root can start on. */
export function rootStrings(rootMidi: number): { string: number; fret: number }[] {
  const out: { string: number; fret: number }[] = [];
  for (const n of [6, 5, 4]) {
    const f = rootMidi - OPEN[n - 1];
    if (f >= 0 && f <= 14) out.push({ string: n, fret: f });
  }
  return out;
}
