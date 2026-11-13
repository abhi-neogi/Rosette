// The metronome's musical rules, without sound: rhythms within a beat, accent patterns, the speed trainer,
// tempo names. The web app's Metronome (Web Audio) uses these. Ported from the original app.

/** Where the clicks fall inside one beat (fractions of the beat). */
export const RHYTHMS = {
  '1': { label: 'Quarters', glyph: '♩', pos: [0] },
  '2': { label: 'Eighths', glyph: '♫', pos: [0, 1 / 2] },
  '3': { label: 'Triplets', glyph: '3', pos: [0, 1 / 3, 2 / 3] },
  '4': { label: 'Sixteenths', glyph: '♬♬', pos: [0, 1 / 4, 2 / 4, 3 / 4] },
  '6': { label: 'Sextuplets', glyph: '6', pos: [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6] },
  swing: { label: 'Swing eighths', glyph: '♪ ♪', pos: [0, 2 / 3] },
  dotted: { label: 'Dotted eighth + sixteenth', glyph: '♪. ♬', pos: [0, 3 / 4] },
  gallop: { label: 'Eighth + two sixteenths', glyph: '♪♬', pos: [0, 1 / 2, 3 / 4] },
  rgallop: { label: 'Two sixteenths + eighth', glyph: '♬♪', pos: [0, 1 / 4, 1 / 2] },
} as const;
export type RhythmName = keyof typeof RHYTHMS;

/** How each beat of the bar sounds. */
export const ACCENT = 2,
  NORMAL = 1,
  MUTE = 0;
export type BeatState = typeof ACCENT | typeof NORMAL | typeof MUTE;

/** Accent on 1, and on the start of each group of three in compound time (6/8: 1 and 4). */
export function defaultPattern(beats: number, unit: number): BeatState[] {
  const p: BeatState[] = Array.from({ length: beats }, (_, i) => (i === 0 ? ACCENT : NORMAL));
  if (unit === 8 && beats % 3 === 0 && beats > 3) for (let i = 3; i < beats; i += 3) p[i] = ACCENT;
  return p;
}

/** Tap a beat: accented → normal → silent → accented. */
export const nextBeatState = (s: BeatState): BeatState => (s === ACCENT ? NORMAL : s === NORMAL ? MUTE : ACCENT);

export interface Trainer {
  on: boolean;
  /** BPM added (or taken away) each time */
  step: number;
  /** every this many bars */
  every: number;
  /** stop here */
  target: number;
}
export const DEFAULT_TRAINER: Trainer = { on: false, step: 2, every: 4, target: 120 };

/** The speed trainer's next tempo: one step towards the target, never past it. */
export function trainerNext(bpm: number, t: Trainer): number {
  return t.target >= bpm ? Math.min(t.target, bpm + t.step) : Math.max(t.target, bpm - t.step);
}

// [upper bound, name]: a tempo below the bound gets the name
const TEMPO_NAMES: [number, string][] = [
  [40, 'Grave'], [60, 'Largo'], [66, 'Larghetto'], [76, 'Adagio'], [108, 'Andante'],
  [120, 'Moderato'], [156, 'Allegro'], [176, 'Vivace'], [200, 'Presto'], [999, 'Prestissimo'],
]; // prettier-ignore
export const tempoName = (bpm: number) => TEMPO_NAMES.find((t) => bpm < t[0])![1];

/** What a player says for each subdivision: 1 e & a, 1 trip let... */
export const COUNT_WORDS: Record<number, string[]> = {
  2: ['', '&'],
  3: ['', 'trip', 'let'],
  4: ['', 'e', '&', 'a'],
  6: ['', 'la', 'li', '&', 'la', 'li'],
};

/** Tap tempo: the BPM from the last few taps (ms timestamps), or null until there are three. */
export function tapTempo(taps: number[]): number | null {
  if (taps.length < 3) return null;
  const iv = taps.slice(1).map((t, i) => t - taps[i]);
  return Math.round(60000 / (iv.reduce((a, b) => a + b, 0) / iv.length));
}

export const clampBpm = (v: number) => Math.max(20, Math.min(300, Math.round(+v || 80)));
