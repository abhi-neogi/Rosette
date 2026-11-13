// Exercises in the practice room. This module has the free-practice ones (same ids as the original app, so
// its practice log lines up); exercises from practice books arrive with books, the scale generator after.

export const ALL_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/** right-hand patterns (p thumb, i index, m middle, a ring) */
export const RH_ALL = ['i m', 'm a', 'i a', 'a m i'];

export interface Exercise {
  id: string;
  book: string;
  group: string;
  title: string;
  kind: 'scale' | 'arpeggio' | 'study' | 'piece';
  /** keys it can be practised in (null: no key) */
  keys: string[] | null;
  /** major or minor can be chosen */
  quality?: boolean;
  /** right-hand patterns to choose from */
  rh: string[] | null;
  tip?: string;
  /** the exercise is made by the generator (scales, modes, intervals, chords) */
  gen?: boolean;
}

export const FREE_EXERCISES: Exercise[] = [
  {
    id: 'free-gen',
    book: 'free',
    group: 'Free practice',
    title: 'Scales, modes, intervals & chords',
    kind: 'scale',
    keys: null,
    rh: RH_ALL,
    gen: true,
  },
  {
    id: 'free-scale',
    book: 'free',
    group: 'Free practice',
    title: 'Any scale',
    kind: 'scale',
    keys: ALL_KEYS,
    quality: true,
    rh: RH_ALL,
    tip: 'Start slowly with rest strokes (apoyando), alternating fingers strictly; raise the tempo only when it is even.',
  },
  {
    id: 'free-piece',
    book: 'free',
    group: 'Free practice',
    title: 'Piece or passage',
    kind: 'study',
    keys: null,
    rh: null,
    tip: 'Pick a few bars, loop them slowly with the click, then join them to what comes before and after.',
  },
];

/** What makes two sessions the same exercise: item, key, quality... */
export function exerciseKey(id: string, o: { key?: string | null; quality?: string | null; num?: number | null; pieceId?: string | null } = {}) {
  if (o.pieceId) return `piece|${o.pieceId}|`;
  return [id, o.key || '', o.quality || '', o.num || ''].join('|');
}

export function exerciseLabel(e: Exercise, o: { key?: string | null; quality?: string | null } = {}) {
  return e.keys && o.key ? `${o.key} ${o.quality === 'minor' ? 'minor' : 'major'} scale` : e.title;
}
