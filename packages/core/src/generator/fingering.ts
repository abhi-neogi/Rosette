// Fingerings for a generated exercise: the shapes methods teach (Segovia 2-3-4-3-3, three per string, your own
// counts), one hand position, or what the fingering solver finds in a few styles. Ported from the original app.

import { STYLES, finger, solve, type StyleName } from '../fingering/engine';
import { OPEN, applyPlacement, byCounts, inPosition, positions, rootStrings, type Fingered, type Placed } from './patterns';
import type { GenExercise } from './theory';

/** Solver styles offered for exercises; duplicates are dropped (one line of notes often lands the same). */
export const SOLVER_FINGERINGS: Partial<Record<StyleName, string>> = {
  easy: 'Open position (low frets, open strings)',
  position: 'One position, no open strings (automatic)',
  balanced: 'Balanced',
  warm: 'Warm tone (no open strings)',
};
export const SHAPES = {
  segovia: { label: 'Segovia shape: 2-3-4-3-3 notes per string', counts: [2, 3, 4, 3, 3] },
  three: { label: 'Three notes per string', counts: [3, 3, 3, 3, 3, 3] },
  custom: { label: 'My own: notes per string…', counts: [] as number[] },
};
const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV'];

export interface FingeringChoice {
  /** 'shape:segovia' | 'shape:three' | 'shape:custom' | 'pos:5' | a solver style */
  fingering: string;
  /** 'auto' or the string (6, 5, 4) the root starts on, for shapes */
  rootString: string;
  /** custom shape: "2-3-4-3-3" */
  counts: string;
}
export interface FingeringOption {
  value: string;
  label: string;
  /** the shape doesn't fit this exercise */
  off?: boolean;
}
export interface ExerciseFingering {
  options: FingeringOption[];
  /** the fingering used (the one asked for, or the first that works) */
  fingering: string;
  /** per event, per note: string, fret, left-hand finger */
  assign: (Fingered | null)[][];
  /** where a shape put the root */
  placed: { string: number; fret: number } | null;
}

export const parseCounts = (s: string) =>
  (s || '')
    .split('-')
    .map(Number)
    .filter((n) => n > 0 && n < 9);

/** The scale going up, as MIDI notes (a shape is defined on the way up; coming down reuses it). */
function ascending(ex: GenExercise): number[] {
  const out: number[] = [];
  for (const evt of ex.events) {
    const m = evt[0].midi;
    if (out.length && m < out[out.length - 1]) break;
    out.push(m);
  }
  return out;
}

function solveWith(ex: GenExercise, k: StyleName): (Fingered | null)[][] {
  const notes = ex.events.flatMap((evt, i) => evt.map((n, j) => ({ id: i + '_' + j, start: i, end: i + 1, midi: n.midi, measure: 0 })));
  // "One position" avoids open strings in the middle of a position, the way scales are usually fingered
  const style = k === 'position' ? { ...STYLES.position, wOpen: 3 } : STYLES[k] || STYLES.balanced;
  const res = solve({ notes }, { style, maxFret: 20, sustain: false });
  return ex.events.map((evt, i) =>
    evt.map((_n, j) => {
      const a = res.assign.get(i + '_' + j);
      if (!a) return null;
      const ev = res.events.find((e) => e.on.some((x) => x.id === i + '_' + j));
      return { s: a.s, f: a.f, fg: a.f ? finger(a.f, ev ? ev.h : null) : 0 };
    }),
  );
}

function shapePlace(ex: GenExercise, counts: number[], rootString: string): { placed: Placed[]; string: number; fret: number } | null {
  const asc = ascending(ex),
    strings = rootStrings(asc[0]).map((r) => r.string);
  const order = rootString === 'auto' ? [5, 6, 4].filter((n) => strings.includes(n)) : [+rootString];
  for (const n of order) {
    const placed = byCounts(asc, n, counts);
    if (placed) return { placed, string: n, fret: asc[0] - OPEN[n - 1] };
  }
  return null;
}

export function fingerExercise(ex: GenExercise, c: FingeringChoice): ExerciseFingering {
  const st = ex.settings;
  const single = (st.type === 'scale' || st.type === 'mode') && ex.events.every((e) => e.length === 1);
  const options: FingeringOption[] = [];
  const solved: Partial<Record<StyleName, (Fingered | null)[][]>> = {};
  const addSolver = (keys: StyleName[]) => {
    const seen = new Set<string>();
    for (const k of keys) {
      const a = solveWith(ex, k),
        sig = JSON.stringify(a.map((e) => e.map((x) => x && [x.s, x.f])));
      if (seen.has(sig)) continue;
      seen.add(sig);
      solved[k] = a;
      options.push({ value: k, label: SOLVER_FINGERINGS[k]! });
    }
  };
  if (single) {
    for (const [k, sh] of Object.entries(SHAPES)) {
      const counts = k === 'custom' ? parseCounts(c.counts) : sh.counts;
      options.push({ value: 'shape:' + k, label: sh.label, off: k !== 'custom' && !shapePlace(ex, counts, c.rootString) });
    }
    for (const h of positions(ascending(ex))) options.push({ value: 'pos:' + h, label: 'Position ' + ROMAN[h] + ' (one finger per fret)' });
    addSolver(['easy', 'position']);
  } else addSolver(Object.keys(SOLVER_FINGERINGS) as StyleName[]);
  let fingering = c.fingering;
  if (!options.some((o) => o.value === fingering && !o.off)) fingering = (options.find((o) => !o.off) || options[0]).value;

  let placed: ExerciseFingering['placed'] = null;
  let assign: (Fingered | null)[][] = ex.events.map((evt) => evt.map(() => null));
  if (fingering.startsWith('shape:')) {
    const k = fingering.slice(6) as keyof typeof SHAPES;
    const r = shapePlace(ex, k === 'custom' ? parseCounts(c.counts) : SHAPES[k].counts, c.rootString);
    if (r) {
      placed = { string: r.string, fret: r.fret };
      assign = applyPlacement(ex.events, r.placed);
    }
  } else if (fingering.startsWith('pos:')) {
    const p = inPosition(ascending(ex), +fingering.slice(4));
    if (p) assign = applyPlacement(ex.events, p);
  } else assign = solved[fingering as StyleName] || solveWith(ex, fingering as StyleName);
  return { options, fingering, assign, placed };
}
