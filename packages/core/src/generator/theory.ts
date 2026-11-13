// Music theory for the practice generator: scales, modes, intervals, triads and 7th-chord exercises as note
// sequences, spelled correctly for the key (F major uses B♭, not A♯). Ported from the original app.

export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
export const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
export const ROOTS = ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
/** E2 (the open low E) to C6 (fret 20 on the high e string) */
const LOWEST = 40,
  HIGHEST = 84;

/** A scale tone: [letter steps above the root, semitones above the root]. */
export type Tone = [number, number];
const hepta = (semis: number[]): Tone[] => semis.map((s, i) => [i, s]);

export interface OptionDef {
  label: string;
  short?: string;
  tones?: Tone[];
  /** melodic minor's way down */
  down?: Tone[];
  /** key signature to use: 'major' | 'minor' | 'none' */
  sig?: 'major' | 'minor' | 'none';
  chromatic?: boolean;
  diatonic?: 'major' | 'minor';
}

export const SCALES: Record<string, OptionDef> = {
  major: { label: 'Major', tones: hepta([0, 2, 4, 5, 7, 9, 11]) },
  minor: { label: 'Natural minor', tones: hepta([0, 2, 3, 5, 7, 8, 10]) },
  harmonic: { label: 'Harmonic minor', tones: hepta([0, 2, 3, 5, 7, 8, 11]), sig: 'minor' },
  melodic: { label: 'Melodic minor (up raised, down natural)', short: 'Melodic minor', tones: hepta([0, 2, 3, 5, 7, 9, 11]), down: hepta([0, 2, 3, 5, 7, 8, 10]), sig: 'minor' },
  pentMajor: { label: 'Major pentatonic', tones: [[0, 0], [1, 2], [2, 4], [4, 7], [5, 9]], sig: 'major' },
  pentMinor: { label: 'Minor pentatonic', tones: [[0, 0], [2, 3], [3, 5], [4, 7], [6, 10]], sig: 'minor' },
  blues: { label: 'Blues', tones: [[0, 0], [2, 3], [3, 5], [4, 6], [4, 7], [6, 10]], sig: 'minor' },
  wholeTone: { label: 'Whole tone', tones: [[0, 0], [1, 2], [2, 4], [3, 6], [4, 8], [5, 10]], sig: 'none' },
  chromatic: { label: 'Chromatic', chromatic: true, sig: 'none' },
}; // prettier-ignore
export const MODES: Record<string, OptionDef> = {
  ionian: { label: 'Ionian (major)', tones: hepta([0, 2, 4, 5, 7, 9, 11]) },
  dorian: { label: 'Dorian', tones: hepta([0, 2, 3, 5, 7, 9, 10]) },
  phrygian: { label: 'Phrygian', tones: hepta([0, 1, 3, 5, 7, 8, 10]) },
  lydian: { label: 'Lydian', tones: hepta([0, 2, 4, 6, 7, 9, 11]) },
  mixolydian: { label: 'Mixolydian', tones: hepta([0, 2, 4, 5, 7, 9, 10]) },
  aeolian: { label: 'Aeolian (natural minor)', tones: hepta([0, 2, 3, 5, 7, 8, 10]) },
  locrian: { label: 'Locrian', tones: hepta([0, 1, 3, 5, 6, 8, 10]) },
};
export const INTERVALS: Record<string, OptionDef> = {
  3: { label: 'Thirds', short: '3rds' }, 4: { label: 'Fourths', short: '4ths' }, 5: { label: 'Fifths', short: '5ths' },
  6: { label: 'Sixths', short: '6ths' }, 8: { label: 'Octaves', short: 'octaves' }, 10: { label: 'Tenths', short: '10ths' },
}; // prettier-ignore
export const TRIADS: Record<string, OptionDef> = {
  diatonicMajor: { label: 'Diatonic triads in a major key', diatonic: 'major' },
  diatonicMinor: { label: 'Diatonic triads in a minor key', diatonic: 'minor' },
  major: { label: 'Major', tones: [[0, 0], [2, 4], [4, 7]] },
  minor: { label: 'Minor', tones: [[0, 0], [2, 3], [4, 7]], sig: 'minor' },
  dim: { label: 'Diminished', tones: [[0, 0], [2, 3], [4, 6]], sig: 'minor' },
  aug: { label: 'Augmented', tones: [[0, 0], [2, 4], [4, 8]] },
};
export const SEVENTHS: Record<string, OptionDef> = {
  diatonicMajor: { label: 'Diatonic 7th chords in a major key', diatonic: 'major' },
  diatonicMinor: { label: 'Diatonic 7th chords in a minor key', diatonic: 'minor' },
  maj7: { label: 'Major 7th', tones: [[0, 0], [2, 4], [4, 7], [6, 11]] },
  dom7: { label: 'Dominant 7th', tones: [[0, 0], [2, 4], [4, 7], [6, 10]] },
  m7: { label: 'Minor 7th', tones: [[0, 0], [2, 3], [4, 7], [6, 10]], sig: 'minor' },
  m7b5: { label: 'Half-diminished (m7♭5)', tones: [[0, 0], [2, 3], [4, 6], [6, 10]], sig: 'minor' },
  dim7: { label: 'Diminished 7th', tones: [[0, 0], [2, 3], [4, 6], [6, 9]], sig: 'minor' },
};
export const TYPES = {
  scale: { label: 'Scales', options: SCALES },
  mode: { label: 'Modes', options: MODES },
  interval: { label: 'Intervals', options: INTERVALS },
  triad: { label: 'Triads', options: TRIADS },
  seventh: { label: '7th chords', options: SEVENTHS },
};
export type ExerciseType = keyof typeof TYPES;

export interface Root {
  L: number;
  acc: number;
  pc: number;
}
/** A spelled pitch: letter index, accidental (-2..2), octave, MIDI. */
export interface Spelled {
  L: number;
  acc: number;
  oct: number;
  midi: number;
}

export function parseRoot(name: string): Root {
  const L = LETTERS.indexOf(name[0]);
  const acc = name.slice(1) === '#' ? 1 : name.slice(1) === 'b' ? -1 : 0;
  return { L, acc, pc: (LETTER_PC[L] + acc + 12) % 12 };
}
/** Spell a pitch on a given letter. */
export function spellOn(midi: number, L: number): Spelled {
  let acc = (((midi - LETTER_PC[L]) % 12) + 12) % 12;
  if (acc > 6) acc -= 12;
  const oct = (midi - acc - LETTER_PC[L]) / 12 - 1;
  return { L, acc, oct, midi };
}
const tone = (rootMidi: number, root: Root, [deg, semis]: Tone, octave = 0) => spellOn(rootMidi + semis + 12 * octave, (root.L + deg) % 7);
export const accName = (a: number) => ({ '-2': '𝄫', '-1': '♭', 0: '', 1: '♯', 2: '𝄪' })[String(a)] ?? '';
export const nameOf = (L: number, acc: number) => LETTERS[L] + accName(acc);
/** "C#" -> "C♯", "Bb" -> "B♭" */
export const niceRoot = (r: string) => r.replace('#', '♯').replace(/^(.)b$/, '$1♭');

/** Key signature for a root and a major or minor key: +sharps / -flats, null when it isn't a real key. */
export function keySig(root: Root, kind: 'major' | 'minor' | 'none'): number | null {
  if (kind === 'none') return 0;
  const semis = kind === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  let sharps = 0,
    flats = 0;
  semis.forEach((s, i) => {
    const a = spellOn(60 + root.pc + s, (root.L + i) % 7).acc;
    if (a > 0) sharps += a;
    if (a < 0) flats -= a;
  });
  if (sharps && flats) return null;
  const n = sharps || -flats;
  return Math.abs(n) <= 7 ? n : null;
}
/** A mode's key signature: that of its parent major scale (from its own tones). */
export function toneSig(root: Root, tones: Tone[]): number | null {
  let sharps = 0,
    flats = 0;
  tones.forEach(([deg, s]) => {
    const a = spellOn(60 + root.pc + s, (root.L + deg) % 7).acc;
    if (a > 0) sharps += a;
    if (a < 0) flats -= a;
  });
  if (sharps && flats) return null;
  const n = sharps || -flats;
  return Math.abs(n) <= 7 ? n : null;
}

/** Lowest root at or above the low E, raised an octave for a higher start. */
function rootMidi(root: Root, start: string) {
  let m = LOWEST + (((root.pc - (LOWEST % 12)) + 12) % 12);
  if (start === 'middle') m += 12;
  return m;
}
function spellSharpFlat(midi: number, sharp: boolean): Spelled {
  const pc = ((midi % 12) + 12) % 12;
  const nat = LETTER_PC.indexOf(pc);
  if (nat >= 0) return spellOn(midi, nat);
  return spellOn(midi, sharp ? LETTER_PC.indexOf(pc - 1) : LETTER_PC.indexOf(pc + 1));
}

export interface GenSettings {
  type: ExerciseType;
  option: string;
  root: string;
  /** 1-3 */
  octaves: number;
  start: 'low' | 'middle';
  /** intervals: both notes together */
  together: boolean;
  direction: 'updown' | 'up';
}
export const DEFAULT_GEN: GenSettings = { type: 'scale', option: 'major', root: 'C', octaves: 2, start: 'low', together: false, direction: 'updown' };

export interface GenExercise {
  settings: GenSettings;
  octaves: number;
  /** each event: the notes struck together */
  events: Spelled[][];
  /** key signature: +sharps / -flats */
  sig: number;
  /** pitch classes used (for rating wrong notes) */
  pcs: Set<number>;
  kind: 'scale' | 'arpeggio';
  label: string;
  /** what makes two exercises the same (for the practice log) */
  key: string;
}

export function buildExercise(settings: Partial<GenSettings>): GenExercise {
  const st: GenSettings = { ...DEFAULT_GEN, ...settings };
  const T = TYPES[st.type] || TYPES.scale;
  if (!T.options[st.option]) st.option = Object.keys(T.options)[0];
  const opt = T.options[st.option];
  const root = parseRoot(st.root);
  let octaves = Math.max(1, Math.min(3, st.octaves | 0));
  let base = rootMidi(root, st.start);
  // how far above the top root the exercise reaches
  const reach =
    st.type === 'interval'
      ? [0, 0, 0, 4, 5, 7, 9, 0, 0, 0, 16][+st.option] || 0
      : st.type === 'triad' && opt.diatonic
        ? 7
        : st.type === 'seventh' && opt.diatonic
          ? 11
          : 0;
  while (base + 12 * octaves + reach > HIGHEST && octaves > 1) octaves--;
  while (base + 12 * octaves + reach > HIGHEST && base - 12 >= LOWEST) base -= 12;
  const fitNote = octaves < st.octaves ? ` (${st.octaves} won't fit on the neck)` : '';

  let events: Spelled[][] = [],
    sig: number | null = 0,
    kind: GenExercise["kind"] = "scale",
    label = '';
  const updown = <X>(ascending: X[], descending: X[]) => (st.direction === 'up' ? ascending : ascending.concat(descending));
  // all tones of a scale from the root over n octaves, plus the top root
  const run = (tones: Tone[], n: number) => {
    const out: Spelled[] = [];
    for (let o = 0; o < n; o++) tones.forEach((t) => out.push(tone(base, root, t, o)));
    out.push(tone(base, root, [0, 0], n));
    return out;
  };

  if (st.type === 'scale' && opt.chromatic) {
    // the usual spelling: sharps going up, flats coming down
    const asc: Spelled[] = [],
      desc: Spelled[] = [];
    for (let m = base; m <= base + 12 * octaves; m++) asc.push(spellSharpFlat(m, true));
    for (let m = base + 12 * octaves - 1; m >= base; m--) desc.push(spellSharpFlat(m, false));
    events = updown(asc, desc).map((n) => [n]);
    sig = 0;
    label = `${st.root} chromatic scale`;
  } else if (st.type === 'scale' || st.type === 'mode') {
    const asc = run(opt.tones!, octaves);
    const descRun = opt.down ? run(opt.down, octaves) : asc;
    const desc = descRun.slice(0, -1).reverse();
    events = updown(asc, desc).map((n) => [n]);
    sig =
      st.type === 'mode' ? toneSig(root, opt.tones!) : opt.sig === 'none' ? 0 : keySig(root, opt.sig || (st.option === 'minor' ? 'minor' : 'major'));
    label = st.type === 'mode' ? `${st.root} ${opt.label.replace(/ \(.*/, '')}` : `${st.root} ${(opt.short || opt.label).toLowerCase()} scale`;
  } else if (st.type === 'interval') {
    // diatonic intervals through the major scale: 1-3, 2-4, 3-5 ... then back down
    const k = +st.option - 1;
    const ext = run(SCALES.major.tones!, octaves + 2);
    const topIdx = 7 * octaves;
    // the lower note walks from the root to the top root
    const ascP: [Spelled, Spelled][] = [];
    for (let i = 0; i <= topIdx; i++) {
      if (ext[i + k].midi > HIGHEST) break;
      ascP.push([ext[i], ext[i + k]]);
    }
    if (st.together) {
      events = updown(
        ascP.map((p) => [p[0], p[1]]),
        ascP
          .slice(0, -1)
          .reverse()
          .map((p) => [p[0], p[1]]),
      );
    } else {
      const a: Spelled[][] = [];
      ascP.forEach((p) => {
        a.push([p[0]]);
        a.push([p[1]]);
      });
      const d: Spelled[][] = [];
      ascP
        .slice(0, -1)
        .reverse()
        .forEach((p) => {
          d.push([p[1]]);
          d.push([p[0]]);
        });
      events = updown(a, d);
    }
    sig = keySig(root, 'major');
    label = `${INTERVALS[st.option].label} in ${st.root} major` + (st.together ? ' (together)' : '');
    kind = 'arpeggio';
  } else {
    // triads / 7th chords
    const size = st.type === 'triad' ? 3 : 4;
    if (opt.diatonic) {
      const scaleT = opt.diatonic === 'minor' ? SCALES.minor.tones! : SCALES.major.tones!;
      const ext = run(scaleT, octaves + 2);
      const a: Spelled[][] = [],
        d: Spelled[][] = [];
      for (let i = 0; i <= 7 * octaves; i++) {
        const chord = [0, 2, 4, 6].slice(0, size).map((s) => ext[i + s]);
        if (chord[size - 1].midi > HIGHEST) break;
        a.push(chord);
      }
      a.forEach((c) => c.forEach((n) => events.push([n])));
      if (st.direction !== 'up')
        a.slice(0, -1)
          .reverse()
          .forEach((c) =>
            c
              .slice()
              .reverse()
              .forEach((n) => d.push([n])),
          );
      events = events.concat(d);
      sig = keySig(root, opt.diatonic);
      label = `${opt.label.replace('a major key', st.root + ' major').replace('a minor key', st.root + ' minor')}`;
    } else {
      const asc: Spelled[] = [];
      for (let o = 0; o < octaves; o++) opt.tones!.forEach((t) => asc.push(tone(base, root, t, o)));
      asc.push(tone(base, root, [0, 0], octaves));
      events = updown(asc, asc.slice(0, -1).reverse()).map((n) => [n]);
      sig = keySig(root, (opt.sig as 'major' | 'minor') || 'major');
      label = `${st.root} ${opt.label.toLowerCase()} arpeggio`;
    }
    kind = 'arpeggio';
  }
  if (sig == null) sig = 0; // keys like G♯ major: the accidentals are written on the notes instead
  const pcs = new Set<number>();
  events.forEach((e) => e.forEach((n) => pcs.add(((n.midi % 12) + 12) % 12)));
  label += `, ${octaves} octave${octaves > 1 ? 's' : ''}` + fitNote;
  return {
    settings: st,
    octaves,
    events,
    sig,
    pcs,
    kind,
    label,
    key: [st.type, st.option, st.root, octaves, st.start, st.together ? 't' : '', st.direction].join('|'),
  };
}
