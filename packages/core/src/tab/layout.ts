// Laying out tab: how wide each bar is, where each moment sits in it, how bars wrap into lines
// ("systems"), and the rhythm marks under the tab. Pure geometry; the web app draws it as SVG.

import type { FingerEvent, Solution } from '../fingering/engine';
import type { Measure, Note, Part } from '../musicxml/types';

export interface BarLayout {
  m: Measure;
  index: number;
  /** Moments where notes start in this bar. */
  events: FingerEvent[];
  /** Tied notes carried into this bar: drawn as "(fret)". */
  ties: { n: Note; t: number }[];
  /** Natural width in px before a line is stretched to fit. */
  width: number;
  /** x (px from the bar's start) of each moment, keyed by rounded time. */
  xs: Map<number, number>;
}

/** Times are rounded to 1/10000 of a quarter so floating-point noise doesn't split one moment in two. */
export const timeKey = (t: number) => Math.round(t * 1e4) / 1e4;

const QW = 30; // px per quarter note
const MIN_GAP = 24; // smallest gap between two moments, so fret numbers never overlap

export function layoutBars(part: Part, res: Solution): BarLayout[] {
  const bars: BarLayout[] = part.measures.map((m, index) => ({ m, index, events: [], ties: [], width: 0, xs: new Map() }));
  const times = bars.map(() => new Set<number>());
  for (const ev of res.events) {
    if (ev.empty || !ev.on.length) continue;
    const mi = ev.on[0].measure;
    if (!bars[mi]) continue;
    times[mi].add(timeKey(ev.t));
    bars[mi].events.push(ev);
  }
  for (const n of part.notes) {
    if (n.deleted || n.segs.length < 2 || !res.assign.has(n.id)) continue;
    for (const sg of n.segs.slice(1)) {
      if (!bars[sg.measure]) continue;
      times[sg.measure].add(timeKey(sg.start));
      bars[sg.measure].ties.push({ n, t: sg.start });
    }
  }
  bars.forEach((B, i) => {
    const ts = [...times[i]].sort((a, b) => a - b);
    let x = 16;
    const mStart = B.m.start,
      mEnd = B.m.start + B.m.length;
    ts.forEach((t, k) => {
      if (k === 0) x = 16 + Math.min(14, Math.max(0, (t - mStart) * QW));
      else x += Math.max(MIN_GAP, (t - ts[k - 1]) * QW);
      B.xs.set(t, x);
    });
    const last = ts.length ? ts[ts.length - 1] : mStart;
    B.width = Math.max(70, x + Math.max(18, (mEnd - last) * QW * 0.6));
    B.events.sort((a, b) => a.t - b.t);
  });
  return bars;
}

/** Pack bars into lines no wider than `width`. -> lists of bar indexes. */
export function packSystems(widths: number[], width: number, lead: number): number[][] {
  const systems: number[][] = [];
  let cur: number[] = [],
    w = lead;
  widths.forEach((bw, i) => {
    if (cur.length && w + bw > width - 4) {
      systems.push(cur);
      cur = [];
      w = lead;
    }
    cur.push(i);
    w += bw;
  });
  if (cur.length) systems.push(cur);
  return systems;
}

export interface RhythmMark {
  t: number;
  /** Note value in quarters (4 = whole, 0.5 = eighth, 1/3 = triplet eighth...). */
  len: number;
  flags: number;
  dot: boolean;
  grace: boolean;
}

const VALUES: [number, number, boolean][] = [
  [4, 0, false], [3, 0, true], [2, 0, false], [1.5, 0, true], [1, 0, false], [0.75, 1, true], [0.5, 1, false],
  [0.375, 2, true], [0.25, 2, false], [1 / 3, 1, false], [1 / 6, 2, false], [0.125, 3, false],
]; // prettier-ignore

/** The rhythm of a bar's moments: each lasts until the next (or its shortest note), shown as the nearest note value. */
export function rhythmMarks(bar: BarLayout): RhythmMark[] {
  const mEnd = bar.m.start + bar.m.length;
  return bar.events.map((ev, i) => {
    const next = i + 1 < bar.events.length ? bar.events[i + 1].t : mEnd;
    const minDur = Math.min(...ev.on.map((n) => n.segs![0].end - n.segs![0].start || 0.25));
    const grace = ev.on.every((n) => n.grace);
    const d = grace ? 0.125 : Math.min(next - ev.t, minDur);
    let best = VALUES[0],
      bd = 9;
    for (const v of VALUES) {
      const dd = Math.abs(Math.log(v[0] / d));
      if (dd < bd) {
        bd = dd;
        best = v;
      }
    }
    return { t: ev.t, len: best[0], flags: best[1], dot: best[2], grace };
  });
}

/** Group flagged notes that share a beat, so they can be beamed together. -> [first, last] index pairs. */
export function beamGroups(bar: BarLayout, marks: RhythmMark[]): [number, number][] {
  const m = bar.m;
  const beat = m.beatType === 8 && m.beats % 3 === 0 ? 1.5 : 4 / m.beatType;
  const out: [number, number][] = [];
  let i = 0;
  while (i < marks.length) {
    if (!marks[i].flags) {
      i++;
      continue;
    }
    const b = Math.floor((marks[i].t - m.start + 1e-6) / beat);
    let j = i;
    while (j + 1 < marks.length && marks[j + 1].flags && Math.floor((marks[j + 1].t - m.start + 1e-6) / beat) === b) j++;
    out.push([i, j]);
    i = j + 1;
  }
  return out;
}

export const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI', 'XXII']; // prettier-ignore
