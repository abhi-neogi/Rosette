// "About this scale": the theory behind the generator's current choice (scale, mode, interval, triad, 7th chord).
// Computed parts (notes spelled in the key with their degrees and steps, key signature, related keys, a mode's
// parent scale, chords on each degree) come from theory.ts; the descriptions are written by hand. Returned as
// data, so the app renders it as it likes. Ported from the original app.

import {
  INTERVALS,
  TYPES,
  keySig,
  nameOf,
  niceRoot,
  parseRoot,
  spellOn,
  toneSig,
  type GenSettings,
  type Root,
  type Tone,
} from './theory';

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const STEP: Record<number, string> = { 1: 'H', 2: 'W', 3: 'W+H', 4: '2W' };
const SHARPS = ['F♯', 'C♯', 'G♯', 'D♯', 'A♯', 'E♯', 'B♯'],
  FLATS = ['B♭', 'E♭', 'A♭', 'D♭', 'G♭', 'C♭', 'F♭'];

export interface DegreeNote {
  name: string;
  /** compared with the major scale: 1 2 ♭3 ♯4 ... 8 */
  degree: string;
  /** step to the next note: W, H, W+H (none after the last) */
  step?: string;
  semitones?: number;
}
export interface ScaleInfo {
  title: string;
  intro: string;
  /** the scale's notes with degrees and steps (two rows for melodic minor: up and down) */
  rows: { caption?: string; notes: DegreeNote[] }[];
  legend?: string;
  facts: [string, string][];
  chords?: { heading?: string; list: { numeral: string; name: string }[]; afterFacts: boolean };
}

const spell = (root: Root, [deg, semis]: Tone) => {
  const n = spellOn(60 + root.pc + semis, (root.L + deg) % 7);
  return nameOf(n.L, n.acc);
};
const ALTER: Record<string, string> = { '-2': '𝄫', '-1': '♭', 0: '', 1: '♯', 2: '𝄪' };
const degree = ([deg, semis]: Tone) => (ALTER[String(semis - MAJOR[deg])] ?? '') + (deg + 1);
const steps = (tones: Tone[]) => tones.map((t, i) => (i + 1 < tones.length ? tones[i + 1][1] : 12) - t[1]);
const noteAt = (root: Root, semis: number, letterSteps: number) => {
  const n = spellOn(60 + root.pc + semis, (((root.L + letterSteps) % 7) + 7) % 7);
  return nameOf(n.L, n.acc);
};
function sigText(n: number | null): string {
  if (n == null) return 'not a standard key: the accidentals are written on the notes';
  if (!n) return 'no sharps or flats';
  return n > 0
    ? n + (n === 1 ? ' sharp' : ' sharps') + ' (' + SHARPS.slice(0, n).join(' ') + ')'
    : -n + (n === -1 ? ' flat' : ' flats') + ' (' + FLATS.slice(0, -n).join(' ') + ')';
}
function degreeRow(root: Root, tones: Tone[]): DegreeNote[] {
  const st = steps(tones);
  return [
    ...tones.map((t, i) => ({ name: spell(root, t), degree: degree(t), step: STEP[st[i]] || String(st[i]), semitones: st[i] })),
    { name: spell(root, [0, 0]), degree: '8' },
  ];
}

// ---------- hand-written descriptions ----------
const ABOUT_SCALE: Record<string, { sound: string; use: string; tip: string }> = {
  major: { sound: 'Bright, settled and stable: the reference point of Western tonal music.',
    use: 'Most of the classical guitar repertoire is in major keys. Keys that use the open strings (C, G, D, A, E) are the most guitar-friendly, which is why so many studies by Sor, Giuliani and Carulli are in them.',
    tip: 'Play rest strokes (apoyando) alternating i–m, then m–a. Keep each finger close to its fret and lift only what you must when crossing strings.' },
  minor: { sound: 'Darker and more melancholy than major, with the same notes as its relative major.',
    use: 'The basis of minor keys. In classical music the 7th is usually raised when a melody heads home (harmonic minor), and the 6th and 7th going up (melodic minor).',
    tip: 'Compare it with its relative major (same notes, different home note) to hear how the starting note changes the mood.' },
  harmonic: { sound: 'Minor with a raised 7th: a leading tone half a step below the root pulls strongly home. The gap of three semitones between the 6th and 7th gives an exotic, Spanish or Middle-Eastern colour.',
    use: 'Minor-key harmony (the major V chord comes from this scale). Its 5th mode, the Phrygian dominant, is the sound of much flamenco and Spanish guitar music.',
    tip: 'The wide step between ♭6 and 7 often needs a stretch or a shift; finger it slowly before speeding up.' },
  melodic: { sound: 'Going up, the 6th and 7th are raised, which smooths over the awkward gap of harmonic minor; coming down it returns to natural minor (the classical tradition).',
    use: "Minor-key melodies that rise to the root. Many method books, Segovia's scales among them, pair each major scale with a minor one to practise both shapes.",
    tip: 'Listen for the change between the way up and the way down: the raised notes on the way up, the lowered ones on the way down.' },
  pentMajor: { sound: 'Five notes, the major scale without its 4th and 7th. With no half steps, nothing clashes: open, simple, folk-like.',
    use: 'Folk melodies all over the world, and pieces that imitate them.',
    tip: 'Two notes per string make it a good warm-up for shifting and string crossing.' },
  pentMinor: { sound: 'Five notes, the natural minor without its 2nd and 6th. Earthy and strong.',
    use: 'The backbone of blues and rock, and common in folk music. It has the same notes as the major pentatonic a minor third higher.',
    tip: 'Try it with rest strokes, then free strokes, keeping the volume even.' },
  blues: { sound: 'The minor pentatonic plus a ♭5, the "blue note", which adds tension and grit.',
    use: 'Blues, jazz and rock. Less common in classical music, but good for ear training.',
    tip: 'Slide or slur into the ♭5 to hear how it works as a passing note.' },
  wholeTone: { sound: "Six notes, all a whole step apart. With no half steps there's no pull towards a home note: dreamy and floating.",
    use: 'Impressionist music (Debussy, Ravel) and film music for dreams or mystery. There are only two different whole-tone scales.',
    tip: 'The even spacing makes it a good shifting exercise: the same shape repeats up the neck.' },
  chromatic: { sound: 'All twelve semitones in a row.',
    use: 'Passing runs and ornaments; mostly a technical exercise.',
    tip: "One finger per fret in a fixed position is the classic left-hand independence and synchronisation exercise. Keep fingers down until they're needed elsewhere." },
}; // prettier-ignore
const ABOUT_MODE: Record<string, { char: string; sound: string; use: string }> = {
  ionian: { char: 'the same as the major scale', sound: 'Bright and stable.', use: 'Everyday major-key music.' },
  dorian: { char: 'a minor scale with a major 6th', sound: 'Minor but warmer and less sad than natural minor.', use: 'Folk tunes (Scarborough Fair is the usual example), early music and jazz.' },
  phrygian: { char: 'a minor scale with a ♭2', sound: 'Dark and Spanish-sounding: the half step just above the root is its signature.', use: 'Spanish and flamenco music; the "Andalusian cadence" (Am–G–F–E) ends on a Phrygian chord.' },
  lydian: { char: 'a major scale with a ♯4', sound: 'Bright, dreamy, floating.', use: 'Film and impressionist music.' },
  mixolydian: { char: 'a major scale with a ♭7', sound: 'Major but relaxed, with a bluesy edge.', use: 'Folk, Celtic and rock music; the sound of a dominant 7th chord.' },
  aeolian: { char: 'the same as the natural minor scale', sound: 'Melancholy, settled minor.', use: 'Minor-key music.' },
  locrian: { char: 'a scale with a ♭2 and a ♭5', sound: 'Unstable: its home chord is diminished.', use: 'Rarely used as a home key; it appears over half-diminished chords in jazz.' },
}; // prettier-ignore
const MODE_INDEX: Record<string, number> = { ionian: 0, dorian: 1, phrygian: 2, lydian: 3, mixolydian: 4, aeolian: 5, locrian: 6 };
const ABOUT_INTERVAL: Record<string, { what: string; guitar: string }> = {
  3: { what: 'A third spans three letter names (C–E). Built on each note of the major scale they are a mix of major thirds (4 semitones: C–E, F–A, G–B) and minor thirds (3: D–F, E–G, A–C, B–D).',
       guitar: 'Usually on neighbouring strings. Thirds and sixths are the classic double-stop exercises for the left hand.' },
  4: { what: 'A fourth spans four letter names (C–F). Through the major scale they are perfect fourths (5 semitones), except F–B, an augmented fourth (the tritone).',
       guitar: 'On neighbouring strings a perfect fourth is the same fret (except between G and B), so a one-finger barre plays it.' },
  5: { what: 'A fifth spans five letter names (C–G). They are perfect fifths (7 semitones), except B–F, a diminished fifth.',
       guitar: 'Usually across neighbouring strings, two frets apart. Hollow, open, strong.' },
  6: { what: 'A sixth spans six letter names (C–A). Through the major scale they are a mix of major sixths (9 semitones: C–A, D–B, F–D, G–E) and minor sixths (8: E–C, A–F, B–G). A sixth is a third turned upside down.',
       guitar: 'Usually with one string skipped between the notes. Sixths are a favourite texture in classical and Spanish guitar music.' },
  8: { what: 'An octave is the same note, eight letter names up (12 semitones).',
       guitar: 'Two strings apart (three across the G–B pair). Good for hearing your intonation: the notes should blend into one.' },
  10: { what: 'A tenth is a third plus an octave, a mix of major (16 semitones) and minor (15) through the scale, like the thirds.',
        guitar: 'A wide, warm sound, often a bass note with a melody note above. It stretches the hand; play it on non-neighbouring strings.' },
}; // prettier-ignore
const QUALITY: Record<string, { formula: string; sound: string; sym: string }> = {
  major: { formula: '1 3 5', sound: 'Bright and stable.', sym: '' },
  minor: { formula: '1 ♭3 5', sound: 'Darker, sadder.', sym: 'm' },
  dim: { formula: '1 ♭3 ♭5', sound: 'Tense and unstable; wants to move on.', sym: '°' },
  aug: { formula: '1 3 ♯5', sound: 'Restless, suspended, dreamlike.', sym: '+' },
  maj7: { formula: '1 3 5 7', sound: 'Soft, lush, jazzy.', sym: 'maj7' },
  dom7: { formula: '1 3 5 ♭7', sound: 'Strong pull towards the chord a fifth below: the V7 that leads home.', sym: '7' },
  m7: { formula: '1 ♭3 5 ♭7', sound: 'Mellow minor.', sym: 'm7' },
  m7b5: { formula: '1 ♭3 ♭5 ♭7', sound: 'Dark and uneasy; often leads to the dominant in minor keys.', sym: 'ø7' },
  dim7: { formula: '1 ♭3 ♭5 𝄫7', sound: 'Maximum tension, symmetrical (stacked minor thirds).', sym: '°7' },
};
const DIATONIC = {
  major: { triads: ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'], q3: ['', 'm', 'm', '', '', 'm', '°'],
           sevenths: ['Imaj7', 'ii7', 'iii7', 'IVmaj7', 'V7', 'vi7', 'viiø7'], q7: ['maj7', 'm7', 'm7', 'maj7', '7', 'm7', 'ø7'] },
  minor: { triads: ['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII'], q3: ['m', '°', '', 'm', 'm', '', ''],
           sevenths: ['i7', 'iiø7', 'IIImaj7', 'iv7', 'v7', 'VImaj7', 'VII7'], q7: ['m7', 'ø7', 'maj7', 'm7', 'm7', 'maj7', '7'] },
}; // prettier-ignore

function diatonicChords(root: Root, kind: 'major' | 'minor', sevenths: boolean) {
  const D = DIATONIC[kind],
    scale = kind === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : MAJOR;
  return scale.map((s, i) => ({ numeral: (sevenths ? D.sevenths : D.triads)[i], name: noteAt(root, s, i) + (sevenths ? D.q7 : D.q3)[i] }));
}

export function scaleInfoTitle(st: Pick<GenSettings, 'type' | 'option' | 'root'>): string {
  const r = niceRoot(st.root),
    O = TYPES[st.type].options[st.option] || ({} as { label?: string; short?: string; diatonic?: string });
  if (st.type === 'scale') return 'About this scale: ' + r + ' ' + (O.short || O.label || '').toLowerCase();
  if (st.type === 'mode') return 'About this mode: ' + r + ' ' + (O.label || '').replace(/ \(.*/, '');
  if (st.type === 'interval') return 'About these intervals: ' + (O.label || '').toLowerCase() + ' in ' + r + ' major';
  return (
    'About ' +
    (O.diatonic ? 'these chords' : 'this chord') +
    ': ' +
    (O.diatonic ? O.label!.replace('a major key', r + ' major').replace('a minor key', r + ' minor') : r + ' ' + O.label!.toLowerCase())
  );
}

export function scaleInfo(st: Pick<GenSettings, 'type' | 'option' | 'root' | 'together'>): ScaleInfo | null {
  const root = parseRoot(st.root),
    O = TYPES[st.type].options[st.option];
  if (!O) return null;
  const r = niceRoot(st.root);
  const title = scaleInfoTitle(st);
  if (st.type === 'scale') {
    const A = ABOUT_SCALE[st.option];
    if (O.chromatic)
      return { title, intro: A.sound + ' ' + A.use, rows: [], facts: [['Pattern', 'twelve half steps (H) to the octave'], ['On the guitar', A.tip]] };
    const tones = O.tones!,
      sigKind = O.sig || (st.option === 'minor' ? 'minor' : 'major');
    const rel: [string, string] | null =
      st.option === 'major'
        ? ['Relative minor', noteAt(root, 9, 5) + ' minor (same notes, starting on the 6th)']
        : st.option === 'minor' || st.option === 'harmonic' || st.option === 'melodic'
          ? ['Relative major', noteAt(root, 3, 2) + ' major (the key signature it shares)']
          : st.option === 'pentMajor'
            ? ['Relative', noteAt(root, 9, 5) + ' minor pentatonic (same notes)']
            : st.option === 'pentMinor'
              ? ['Relative', noteAt(root, 3, 2) + ' major pentatonic (same notes)']
              : null;
    const par: [string, string] | null =
      st.option === 'major' ? ['Parallel minor', r + ' minor (same root, ♭3 ♭6 ♭7)'] : st.option === 'minor' ? ['Parallel major', r + ' major (same root)'] : null;
    const facts: ([string, string] | null)[] = [
      ['Pattern', steps(tones).map((n) => STEP[n] || n).join(' – ')],
      sigKind !== 'none'
        ? ['Key signature', sigText(keySig(root, sigKind)) + (st.option === 'harmonic' || st.option === 'melodic' ? '; the raised notes are written as accidentals' : '')]
        : null,
      rel,
      par,
      ["Where it's used", A.use],
      ['On the guitar', A.tip],
    ];
    return {
      title,
      intro: A.sound,
      rows: [{ notes: degreeRow(root, tones) }, ...(O.down ? [{ caption: 'Coming down it uses the natural minor:', notes: degreeRow(root, O.down) }] : [])],
      legend: 'W = whole step (2 frets) · H = half step (1 fret) · W+H = three frets. Degree numbers compare each note with the major scale.',
      facts: facts.filter((f): f is [string, string] => !!f),
      chords:
        st.option === 'major' || st.option === 'minor'
          ? { heading: 'Chords built on each note of the key', list: diatonicChords(root, st.option, false), afterFacts: true }
          : undefined,
    };
  }
  if (st.type === 'mode') {
    const A = ABOUT_MODE[st.option],
      k = MODE_INDEX[st.option];
    const parent = noteAt(root, (12 - MAJOR[k]) % 12, -k);
    return {
      title,
      intro: r + ' ' + O.label.replace(/ \(.*/, '') + ' is ' + A.char + '. ' + A.sound,
      rows: [{ notes: degreeRow(root, O.tones!) }],
      legend: 'W = whole step · H = half step. Degree numbers compare each note with the major scale; the altered ones give the mode its colour.',
      facts: [
        ['Pattern', steps(O.tones!).map((n) => STEP[n] || n).join(' – ')],
        ['Parent scale', k ? 'the notes of ' + parent + ' major, played from its ' + ['', '2nd', '3rd', '4th', '5th', '6th', '7th'][k] + ' note' : 'it is the major scale itself'],
        ['Key signature', sigText(toneSig(root, O.tones!)) + (k ? ', the same as ' + parent + ' major' : '')],
        ["Where it's used", A.use],
        ['How to hear it', 'Play a drone on ' + r + " (an open string if you can) and play the scale over it: the mode's colour comes from where its notes sit against the root."],
      ],
    };
  }
  if (st.type === 'interval') {
    const I = ABOUT_INTERVAL[st.option];
    return {
      title,
      intro: I.what,
      rows: [],
      facts: [
        [
          'In this exercise',
          'Each note of ' + r + ' major paired with the note a ' + INTERVALS[st.option].short!.replace(/s$/, '') + ' above it, up and back down' + (st.together ? ', played together.' : ', one after the other.'),
        ],
        ['On the guitar', I.guitar],
        ['Why practise it', 'Intervals train your ear to recognise distances between notes and your hand to find two notes at once: the building blocks of melody and harmony.'],
      ],
    };
  }
  // triads and 7th chords
  if (O.diatonic) {
    const sev = st.type === 'seventh';
    return {
      title,
      intro:
        'Chords built by stacking thirds on each note of ' + r + ' ' + O.diatonic + (sev ? ', four notes each (1 3 5 7).' : ', three notes each (1 3 5).') +
        ' Their qualities follow from the scale: in every ' + O.diatonic + ' key the pattern is the same.',
      rows: [],
      chords: { list: diatonicChords(root, O.diatonic, sev), afterFacts: false },
      facts: [
        ['Roman numerals', 'Upper case = major, lower case = minor, ° = diminished, ø = half-diminished. They name a chord by its place in the key, so the same progression works in any key.'],
        [
          'The most important',
          O.diatonic === 'major'
            ? 'I (home), IV and V (V' + (sev ? '7' : '') + ' leads home): the three chords behind countless pieces.'
            : 'i (home), iv and V: in practice minor keys raise the 7th so the V chord is major and leads home (harmonic minor).',
        ],
        ['On the guitar', 'Arpeggiate each chord as you would in a study: p on the root, then i m a. Listen for the change of colour from chord to chord.'],
      ],
    }; // prettier-ignore
  }
  const Q = QUALITY[st.option];
  const tones = O.tones!;
  return {
    title,
    intro: Q.sound,
    rows: [],
    facts: [
      ['Formula', Q.formula + ' (scale degrees, compared with the major scale)'],
      ['In ' + r, tones.map((t) => spell(root, t)).join(' – ') + ' · chord symbol ' + r + Q.sym],
      [
        'Built from',
        tones
          .slice(1)
          .map((t, i) => (t[1] - tones[i][1] === 4 ? 'major third' : t[1] - tones[i][1] === 3 ? 'minor third' : t[1] - tones[i][1] + ' semitones'))
          .join(' + ') + ', stacked from the root',
      ],
      ['On the guitar', 'As an arpeggio the notes are played one at a time, the way classical studies use chords; keep each finger down so the notes ring together.'],
    ],
  };
}

/** All of an info's text in reading order (for search, and for comparing with the original app's text). */
export function scaleInfoText(i: ScaleInfo): string {
  const row = (r: { caption?: string; notes: DegreeNote[] }) => (r.caption ?? '') + r.notes.map((n) => n.name + n.degree + (n.step ?? '')).join('');
  const chords = i.chords ? (i.chords.heading ?? '') + i.chords.list.map((c) => c.numeral + c.name).join('') : '';
  const facts = i.facts.map(([k, v]) => k + v).join('');
  const rows = i.rows.length ? row(i.rows[0]) + (i.legend ?? '') + i.rows.slice(1).map(row).join('') : '';
  return i.intro + (i.chords && !i.chords.afterFacts ? chords : '') + rows + facts + (i.chords?.afterFacts ? chords : '');
}
