// What a score looks like once read. Times are in quarter notes from the start of the piece;
// pitches are MIDI numbers (60 = middle C).

export interface Segment {
  start: number;
  end: number;
  measure: number;
}

export interface Articulation {
  accent: boolean;
  strong: boolean;
  stacc: boolean;
  ten: boolean;
  fermata: boolean;
  arp: boolean;
}

export interface Note {
  /** Stable id: part, bar, beat position, staff and pitch. Survives re-reading a corrected score. */
  id: string;
  /** Counter-based id used by very old saved choices. */
  legacyId: string;
  /** Pitch as written in the score (guitar music is written an octave above where it sounds). */
  written: number;
  /** Sounding pitch: written + the part's octave offset + any user edit. Set by applyOctave. */
  midi: number;
  /** The score spells this note with a flat. */
  flat: boolean;
  start: number;
  end: number;
  measure: number;
  voice: string;
  staff: string;
  grace: boolean;
  /** String and fret printed in the score (tab staves / technical marks), if any. */
  given: { s: number; f: number } | null;
  /** A tied note is one Note with one segment per bar it sounds in. */
  segs: Segment[];
  art?: Articulation;
  /** Inside a slur (not its first note): played legato, without a new pluck. */
  slurred?: boolean;
  /** Its end was stretched to the bar line by the short-voice repair. */
  repaired?: boolean;
  // set later by the user or the engine
  edit?: number;
  deleted?: boolean;
  added?: boolean;
  /** Same pitch, same moment in another voice: follows the note with this id. */
  unison?: string;
  /** End after a re-struck copy of the same pitch cuts it short (engine). */
  effEnd?: number;
  /** The MusicXML elements this note came from (not enumerable, so it isn't saved). */
  els?: Element[];
}

export interface Measure {
  index: number;
  /** As printed: "0" for a pickup bar, "12a" ... */
  number: string;
  start: number;
  length: number;
  beats: number;
  beatType: number;
  fifths: number;
  repeat: string | null;
  ending: string | null;
  words: string[];
  implicit: boolean;
  /** Why recognition may have gone wrong in this bar, or null. */
  suspect: string | null;
}

export interface Expression {
  dyn: { t: number; mark?: string; pct?: number }[];
  wedges: { t: number; type: string | null }[];
  words: { t: number; text: string }[];
}

export type OctaveMode = 'auto' | 'written' | 'sounding';

export interface Part {
  id: string;
  name: string;
  /** Name to show ("Guitar 2" when the score's names are generic or repeated). */
  display?: string;
  prog: number | null;
  sound: string;
  measures: Measure[];
  notes: Note[];
  clefOct: number;
  hasTranspose: boolean;
  transposeOct: number;
  transposeChrom: number;
  expr: Expression;
  guessGuitar: boolean;
  hasGiven: boolean;
  octaveMode?: OctaveMode;
  offset?: number;
}

export interface Score {
  doc: Document;
  tempo: { bpm: number; text: string } | null;
  /** Total repairs made (triplets + time signatures + bars taken from other readings). */
  tripletsFixed: number;
  timesFixed: number;
  barsFromOthers: number;
  title: string;
  composer: string;
  parts: Part[];
}
