// Exercises in the practice room: free practice, the built-in lists for three known books ("templates"), and the
// exercises users add to their own books. Ids, pages and data are the original app's, so its practice log lines up.
// Pages are PDF page numbers.

export const ALL_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const ALL_MINOR = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
/** right-hand patterns (p thumb, i index, m middle, a ring) */
export const RH_ALL = ['i m', 'm a', 'i a', 'a m i'];
const SEGOVIA_RH = ['i m', 'm i', 'm a', 'a m', 'i a', 'a i', 'i m a m']; // each scale seven times, apoyando
const RH_IM_MA = ['i m', 'm a'];

/** 'major', 'minor-melodic', 'minor-harmonic', 'minor-natural', 'minor-any', 'major-or-minor' (choose), 'dim' */
export type ExerciseMode = string;

export interface Exercise {
  id: string;
  /** a book id, a template id, or 'free' */
  book: string;
  group: string;
  title: string;
  kind: 'scale' | 'arpeggio' | 'study' | 'piece';
  /** keys it can be practised in (null: no key) */
  keys: string[] | null;
  mode?: ExerciseMode | null;
  /** PDF page in its book */
  page?: number;
  /** right-hand patterns to choose from */
  rh: string[] | null;
  /** one continuous line (scales) rather than pieces with rests */
  continuous: boolean;
  tip?: string | null;
  /** the book's marked speed: ♩ = bpm, in eighths ('8') or sixteenths ('16') */
  bpm?: number;
  sub?: '8' | '16';
  /** a numbered set ("24 studies"): pick one */
  count?: number | null;
  beats?: number;
  grade?: number;
  /** made by the generator (scales, modes, intervals, chords) */
  gen?: boolean;
  /** added by the user to their own book */
  custom?: boolean;
}

/** The three known books whose exercises are built in. */
export const BOOK_TEMPLATES: Record<string, { title: string; short: string }> = {
  segovia: { title: 'Segovia · Diatonic Major and Minor Scales', short: 'Segovia scales' },
  grades: { title: 'Scales and Arpeggios for Guitar, 1st–8th Grade (Thorlaksson)', short: 'Grade book' },
  giuliani: { title: 'Complete Giuliani Studies (Mel Bay)', short: 'Giuliani studies' },
};
export const FREE_BOOK = { id: 'free', title: 'My own practice', short: 'Free practice' };

const items: Exercise[] = [];
const add = (o: Partial<Exercise> & Pick<Exercise, 'id' | 'book' | 'title' | 'kind'>) =>
  items.push({ rh: null, continuous: true, group: '', keys: null, ...o });
const ordinal = (n: number) => n + (['th', 'st', 'nd', 'rd'][n] || 'th');

// ---------- Segovia: 24 scales around the circle of fifths ----------
const seg: [string, string, number][] = [
  ['C', 'major', 3], ['A', 'minor-melodic', 3], ['G', 'major', 3], ['E', 'minor-melodic', 4],
  ['D', 'major', 4], ['B', 'minor-melodic', 4], ['A', 'major', 4], ['F#', 'minor-melodic', 5],
  ['E', 'major', 5], ['C#', 'minor-melodic', 5], ['B', 'major', 6], ['G#', 'minor-melodic', 6],
  ['F#', 'major', 6], ['Eb', 'minor-melodic', 7], ['Db', 'major', 7], ['Bb', 'minor-melodic', 7],
  ['Ab', 'major', 7], ['F', 'minor-melodic', 8], ['Eb', 'major', 8], ['C', 'minor-melodic', 8],
  ['Bb', 'major', 8], ['G', 'minor-melodic', 9], ['F', 'major', 9], ['D', 'minor-melodic', 9],
]; // prettier-ignore
seg.forEach(([k, mode, page], i) =>
  add({
    id: 'seg-' + (i + 1), book: 'segovia', group: 'Scales (circle of fifths)', kind: 'scale',
    title: k + (mode === 'major' ? ' major' : ' minor (melodic)'), keys: [k], mode, page, rh: SEGOVIA_RH,
    tip: 'Play each scale seven times, once per right-hand pattern, with rest strokes (apoyando). Slowly and firmly at first, lighter and faster later.',
  }), // prettier-ignore
);

// ---------- Grade book (Thorlaksson) ----------
const G = (grade: number, o: Partial<Exercise> & Pick<Exercise, 'id' | 'title' | 'kind'>) => add({ book: 'grades', group: ordinal(grade) + ' grade', grade, ...o });
/* prettier-ignore */ {
G(1, { id: 'g1-c', title: 'C major scale', kind: 'scale', keys: ['C'], mode: 'major', page: 2, rh: ['i m'] });
G(1, { id: 'g1-g', title: 'G major scale', kind: 'scale', keys: ['G'], mode: 'major', page: 2, rh: ['i m'] });
G(1, { id: 'g1-d', title: 'D major scale', kind: 'scale', keys: ['D'], mode: 'major', page: 2, rh: ['i m'] });
G(1, { id: 'g1-am', title: 'A minor scales (harmonic and melodic)', kind: 'scale', keys: ['A'], mode: 'minor-any', page: 3, rh: ['i m'] });
G(1, { id: 'g1-arp', title: 'Broken chords in C, G and D', kind: 'arpeggio', keys: ['C', 'G', 'D'], mode: 'major', page: 3, beats: 4, continuous: false });
G(2, { id: 'g2-maj', title: 'A, E and F major scales', kind: 'scale', keys: ['A', 'E', 'F'], mode: 'major', page: 4, rh: ['i m'] });
G(2, { id: 'g2-min', title: 'E and D minor scales (harmonic and melodic)', kind: 'scale', keys: ['E', 'D'], mode: 'minor-any', page: 5, rh: ['i m'] });
G(2, { id: 'g2-arp', title: 'Arpeggios: D, A, E major and minor', kind: 'arpeggio', keys: ['D', 'A', 'E'], mode: 'major-or-minor', page: 6 });
G(3, { id: 'g3-maj', title: 'E, F, F#, G and C major scales', kind: 'scale', keys: ['E', 'F', 'F#', 'G', 'C'], mode: 'major', page: 7, rh: ['i m'] });
G(3, { id: 'g3-min', title: 'E, F and Bb harmonic minor scales', kind: 'scale', keys: ['E', 'F', 'Bb'], mode: 'minor-harmonic', page: 8, rh: ['i m'] });
G(3, { id: 'g3-arp', title: 'Arpeggios: E, F, F#, G, C major · E, F, C minor', kind: 'arpeggio', keys: ['E', 'F', 'F#', 'G', 'C'], mode: 'major-or-minor', page: 9 });
G(4, { id: 'g4-sc', title: 'Grade 3 scales, plus E, F, Bb melodic minor', kind: 'scale', keys: ['E', 'F', 'F#', 'G', 'C', 'Bb'], mode: 'major-or-minor', page: 11, bpm: 160, sub: '8', rh: RH_IM_MA,
  tip: 'Book speed: ♩ = 160 in eighth notes. Same melodic-minor fingering works in F#, G, G#, A, B, C, C#, D, D# and E minor.' });
G(4, { id: 'g4-arp', title: 'Grade 3 arpeggios at 4th-grade speed', kind: 'arpeggio', keys: ['E', 'F', 'F#', 'G', 'C'], mode: 'major-or-minor', page: 12, bpm: 120, sub: '8' });
G(5, { id: 'g5-maj', title: 'All major scales, two octaves', kind: 'scale', keys: ALL_KEYS, mode: 'major', page: 13, bpm: 84, sub: '16', rh: ['i m', 'm a', 'i a'],
  tip: 'Book speed: ♩ = 84 in sixteenth notes. F major fingering also fits F#; G major fingering also fits Ab, A, Bb and B.' });
G(5, { id: 'g5-min', title: 'All minor scales, two octaves', kind: 'scale', keys: ALL_MINOR, mode: 'minor-any', page: 14, bpm: 84, sub: '16', rh: ['i m', 'm a', 'i a'] });
G(5, { id: 'g5-arp', title: 'Arpeggios, two octaves + broken 7th chords', kind: 'arpeggio', keys: ALL_KEYS, mode: 'major-or-minor', page: 14 });
G(6, { id: 'g6-maj', title: 'Major scales at 6th-grade speed', kind: 'scale', keys: ALL_KEYS, mode: 'major', page: 15, bpm: 88, sub: '16', rh: ['i m', 'm a', 'i a'] });
G(6, { id: 'g6-min', title: 'Minor scales at 6th-grade speed', kind: 'scale', keys: ALL_MINOR, mode: 'minor-any', page: 15, bpm: 88, sub: '16', rh: ['i m', 'm a', 'i a'] });
G(6, { id: 'g6-arp', title: 'Arpeggios at 6th-grade speed', kind: 'arpeggio', keys: ALL_KEYS, mode: 'major-or-minor', page: 17, bpm: 66 });
G(7, { id: 'g7-maj', title: 'Major scales at 7th-grade speed', kind: 'scale', keys: ALL_KEYS, mode: 'major', page: 19, bpm: 100, sub: '16', rh: RH_ALL });
G(7, { id: 'g7-min', title: 'Minor scales at 7th-grade speed', kind: 'scale', keys: ALL_MINOR, mode: 'minor-any', page: 19, bpm: 100, sub: '16', rh: RH_ALL });
G(7, { id: 'g7-arp', title: 'Broken 7th chords, three octaves', kind: 'arpeggio', keys: ALL_KEYS, mode: 'major-or-minor', page: 22, bpm: 76 });
G(7, { id: 'g7-dim', title: 'Diminished chords, two octaves', kind: 'arpeggio', keys: ALL_KEYS, mode: 'dim', page: 23 });
G(8, { id: 'g8-maj', title: 'Major scales over the whole fingerboard', kind: 'scale', keys: ALL_KEYS, mode: 'major', page: 24, bpm: 112, sub: '16', rh: RH_ALL });
G(8, { id: 'g8-min', title: 'Minor scales over the whole fingerboard', kind: 'scale', keys: ALL_MINOR, mode: 'minor-any', page: 24, bpm: 112, sub: '16', rh: RH_ALL });
G(8, { id: 'g8-dim', title: 'Broken diminished chords, whole fingerboard', kind: 'arpeggio', keys: ALL_KEYS, mode: 'dim', page: 30 });
}

// ---------- Giuliani ----------
const GI = (o: Partial<Exercise> & Pick<Exercise, 'id' | 'title' | 'group'>) =>
  add({ book: 'giuliani', kind: 'study', keys: null, mode: null, continuous: false, ...o });
/* prettier-ignore */ {
GI({ id: 'giu-op1-1', group: 'Op. 1 · Studio per la Chitarra', title: '120 right-hand arpeggios (Part One)', kind: 'arpeggio', keys: ['C'], mode: 'major', count: 120, page: 9, continuous: true,
  tip: 'C and G7 chords throughout. Hold the chord shape and let the right hand do the work; aim for every finger equally loud.' });
GI({ id: 'giu-op1-2', group: 'Op. 1 · Studio per la Chitarra', title: 'Left-hand interval studies (Part Two)', page: 21,
  tip: 'Keep the left hand in one position and place both notes of each interval together.' });
GI({ id: 'giu-op1-3', group: 'Op. 1 · Studio per la Chitarra', title: 'Articulations, slurs and ornaments (Part Three)', page: 37 });
GI({ id: 'giu-op1-4', group: 'Op. 1 · Studio per la Chitarra', title: '12 Lessons (Part Four)', count: 12, page: 48 });
GI({ id: 'giu-op48', group: 'Op. 48 · Esercizio', title: '24 Studies', count: 24, page: 60 });
GI({ id: 'giu-op51', group: 'Op. 51 · Lessons Progressives', title: '18 Progressive Lessons', count: 18, page: 92 });
GI({ id: 'giu-op98', group: 'Op. 98 · Studi Dilettevoli', title: '8 Entertaining Studies', count: 8, page: 112 });
GI({ id: 'giu-op100', group: 'Op. 100 · Etudes Instructives', title: '24 Etudes (arpeggios, caprices, preludes)', count: 24, page: 130 });
GI({ id: 'giu-op139', group: 'Op. 139 · Primi Lezioni', title: '6 First Progressive Lessons', count: 6, page: 160 });
}

/** The built-in exercises of the known books (book = template id). */
export const TEMPLATE_EXERCISES: readonly Exercise[] = items;

/** Free practice: the generator, any scale, a passage. */
export const FREE_EXERCISES: Exercise[] = [
  { id: 'free-gen', book: 'free', group: 'Free practice', title: 'Scales, modes, intervals & chords', kind: 'scale', keys: null, rh: RH_ALL, continuous: true, gen: true },
  {
    id: 'free-scale', book: 'free', group: 'Free practice', title: 'Any scale', kind: 'scale', keys: ALL_KEYS, mode: 'major-or-minor', rh: RH_ALL, continuous: true,
    tip: 'Start slowly with rest strokes (apoyando), alternating fingers strictly; raise the tempo only when it is even.',
  },
  {
    id: 'free-piece', book: 'free', group: 'Free practice', title: 'Piece or passage', kind: 'study', keys: null, rh: null, continuous: false,
    tip: 'Pick a few bars, loop them slowly with the click, then join them to what comes before and after.',
  },
]; // prettier-ignore

// ---------- a user's book ----------
/** An exercise a user added to their book: a title and a page, optionally a key, a count and a section. */
export interface CustomExercise {
  id: string;
  title: string;
  page: number;
  kind: 'scale' | 'arpeggio' | 'study';
  key?: string;
  mode?: string;
  count?: number;
  group?: string;
  tip?: string;
}
export interface BookLike {
  id: string;
  template?: string | null;
  exercises?: CustomExercise[] | null;
}

export function customToExercise(bookId: string, x: CustomExercise): Exercise {
  return {
    id: x.id, book: bookId, group: x.group || 'My exercises', title: x.title, kind: x.kind, page: x.page,
    keys: x.key ? [x.key] : null, mode: x.key ? x.mode || 'major' : null, count: x.count || null, tip: x.tip || null,
    rh: x.kind === 'scale' ? ['i m', 'm i', 'm a', 'a m'] : null, continuous: x.kind !== 'study', custom: true,
  }; // prettier-ignore
}

/** A book's exercises: its built-in list (if it's a known book), then the user's own; or "Read through". */
export function bookExercises(b: BookLike): Exercise[] {
  const list: Exercise[] = b.template ? TEMPLATE_EXERCISES.filter((i) => i.book === b.template).map((i) => ({ ...i, book: b.id })) : [];
  for (const x of b.exercises || []) list.push(customToExercise(b.id, x));
  if (!list.length)
    list.push({
      id: 'read-' + b.id, book: b.id, group: 'This book', title: 'Read through the book', kind: 'study', page: 1, keys: null, mode: null,
      rh: null, continuous: false,
      tip: 'Add exercises (a title and a page) with “Exercises…” to practise and track parts of this book separately.',
    }); // prettier-ignore
  return list;
}

// ---------- keys, labels, notes allowed ----------
export const hasQualityChoice = (e: Pick<Exercise, 'mode'>) => e.mode === 'major-or-minor';

/** What makes two sessions the same exercise: item, key, quality, number (the original app's format). */
export function exerciseKey(
  id: string,
  o: { key?: string | null; quality?: string | null; num?: number | null; pieceId?: string | null } = {},
): string {
  if (o.pieceId) return `piece|${o.pieceId}|`;
  return [id, o.key || '', o.quality || '', o.num || ''].join('|');
}

/** "All major scales, two octaves · D major", "24 Studies · No. 3" */
export function itemLabel(e: Exercise, key?: string | null, quality?: string | null, num?: number | null): string {
  let t = e.title;
  if (e.keys && e.keys.length > 1 && key) t += ' · ' + key + (hasQualityChoice(e) ? (quality === 'minor' ? ' minor' : ' major') : '');
  if (num) t += ' · No. ' + num;
  return t;
}

export const NOTE_PC: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 }; // prettier-ignore
const SETS: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  'minor-natural': [0, 2, 3, 5, 7, 8, 10],
  'minor-harmonic': [0, 2, 3, 5, 7, 8, 11],
  // melodic minor uses raised 6/7 going up and natural going down: allow both
  'minor-melodic': [0, 2, 3, 5, 7, 8, 9, 10, 11],
  'minor-any': [0, 2, 3, 5, 7, 8, 9, 10, 11],
  dim: [0, 3, 6, 9],
};

/** Pitch classes an exercise uses in a key (for rating wrong notes); null when there's no key. */
export function pitchClasses(e: Exercise, key: string | null | undefined, quality?: string | null): Set<number> | null {
  if (!e.keys || !key) return null;
  let mode = e.mode;
  if (mode === 'major-or-minor') mode = quality === 'minor' ? 'minor-any' : 'major';
  const root = NOTE_PC[key];
  if (e.kind === 'arpeggio' && mode !== 'dim') {
    // chord tones plus the 7th (broken 7th chords); Giuliani's C/G7 set is the C major scale minus A
    if (e.id === 'giu-op1-1') mode = 'major';
    else {
      const third = mode === 'major' ? 4 : 3;
      return new Set([0, third, 7, 10, 11].map((x) => (root + x) % 12));
    }
  }
  return new Set((SETS[mode || 'major'] || SETS.major).map((x) => (root + x) % 12));
}
