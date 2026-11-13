// The classical guitar guide: what players look up again and again. Setup, tuning (strings to hear), reading guitar
// music, both hands, tone colours, terms (filterable), the fretboard (every note, with a quiz), practising well, and a
// repertoire ladder that searches IMSLP. Open to everyone, signed in or not.

import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';

import { OPEN_STRINGS, hz, pluck } from '../audio/pluck';
import './GuidePage.css';

const SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

const SECTIONS = [
  ['setup', 'Setup & posture'],
  ['tuning', 'Tuning'],
  ['reading', 'Reading guitar music'],
  ['right', 'Right hand'],
  ['left', 'Left hand'],
  ['colours', 'Tone colours & effects'],
  ['terms', 'Terms & markings'],
  ['fretboard', 'Fretboard'],
  ['practising', 'Practising well'],
  ['ladder', 'Repertoire ladder'],
];

export default function GuidePage() {
  const [current, setCurrent] = useState('setup');
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setCurrent(e.target.id)), { rootMargin: '-20% 0px -70% 0px' });
    document.querySelectorAll('.guide section[id]').forEach((s) => io.observe(s));
    return () => io.disconnect();
  }, []);
  return (
    <div className="guide">
      <header>
        <div className="eyebrow">Guide</div>
        <h1>The classical guitar guide</h1>
        <p className="muted">Everything you look up again and again: tuning, symbols, technique, terms and what to play next.</p>
      </header>
      <div className="gd-layout">
        <nav className="gd-toc" aria-label="On this page">
          <b>On this page</b>
          {SECTIONS.map(([id, name], i) => (
            <a key={id} href={'#' + id} className={current === id ? 'on' : ''} aria-current={current === id ? 'location' : undefined}>
              <span>{String(i + 1).padStart(2, '0')}</span> {name}
            </a>
          ))}
        </nav>
        <div className="gd-main">
          <Section id="setup" n={1} title="Setup & posture" intro="A relaxed, stable position does more for your playing than almost anything else. Get it right before you practise for long.">
            <div className="gd-cards">
              <div>
                <b>The instrument</b>
                <p>Nylon strings: three plain trebles and three wound basses. Wide, flat fingerboard; the body joins the neck at the 12th fret; usually no fret markers.</p>
              </div>
              <div>
                <b>Sitting</b>
                <p>Sit on the front half of a firm chair. Raise the left leg on a footstool, or use a guitar support on the left thigh, so the neck points up at about 30–45°.</p>
              </div>
              <div>
                <b>Contact points</b>
                <p>The guitar touches your chest, the inside of your right thigh, the top of your left thigh and your right forearm. It should stay put without your hands holding it.</p>
              </div>
            </div>
            <h3>Nails</h3>
            <ul>
              <li>Most classical players shape the right-hand nails to just past the fingertip, following its curve, so the string slides off flesh and nail together.</li>
              <li>File with a fine file, then smooth with very fine sandpaper (around 1000–2000 grit). Rough edges catch and sound scratchy.</li>
              <li>Keep left-hand nails short so the fingertips can press straight down.</li>
            </ul>
            <h3>Strings</h3>
            <ul>
              <li>Normal tension is the usual start. Hard tension is louder and firmer but needs more strength.</li>
              <li>New nylon strings stretch for several days, so retune often. Change them every one to three months, sooner if the basses sound dull.</li>
            </ul>
            <p className="gd-tip">Check yourself: shoulders down, both wrists fairly straight, left thumb soft behind the neck. If anything aches, stop and reset.</p>
          </Section>

          <Section id="tuning" n={2} title="Tuning" intro="Standard tuning, low to high. Tap a string to hear it. Concert pitch is A = 440 Hz.">
            <Strings />
            <h3>Common alternative tunings</h3>
            <table className="gd-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Change</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Drop D</td>
                  <td>6 → D</td>
                  <td>A deeper bass for pieces in D major or D minor. Very common.</td>
                </tr>
                <tr>
                  <td>D and G</td>
                  <td>6 → D, 5 → G</td>
                  <td>Open bass notes for music in G. Used in some Spanish and Latin American pieces.</td>
                </tr>
                <tr>
                  <td>Lute tuning</td>
                  <td>3 → F♯</td>
                  <td>Matches the Renaissance lute, so lute and vihuela music lies under the fingers as written.</td>
                </tr>
              </tbody>
            </table>
            <p className="gd-tip">
              Tuning by ear: the harmonic at the 5th fret of one string matches the 7th-fret harmonic of the next higher string (except G to B). For G to B, compare the open
              B with the 4th-fret B on the G string. In Rosette, the tuning menu on a piece’s settings switches the tab to Drop D and others.
            </p>
          </Section>

          <Section id="reading" n={3} title="Reading guitar music" intro="Guitar music is written in treble clef but sounds an octave lower than written. Scores add a few guitar-only signs to tell you how to play each note.">
            <table className="gd-table">
              <thead>
                <tr>
                  <th>Sign</th>
                  <th>Meaning</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['p i m a', 'Right-hand fingers: thumb (pulgar), index (índice), middle (medio), ring (anular). The little finger is sometimes marked c or ch.'],
                  ['1 2 3 4', 'Left-hand fingers: index to little finger. 0 means an open string.'],
                  ['① – ⑥', 'Circled numbers name the string: ① is the high E, ⑥ the low E. Used when a note could be played in several places.'],
                  ['I, V, VII…', 'Roman numerals give the position: the fret where your first finger sits.'],
                  ['CV  ½CII', 'Barre (C for cejilla, or B). CV is a full barre at fret 5; ½CII a partial barre at fret 2. A dashed line shows how long to hold it.'],
                  ['–2', 'A dash before a finger number is a guide finger: keep that finger lightly on the string and slide it to the new fret.'],
                  ['⌒', 'A slur between two different notes on one string is a ligado: pluck only the first.'],
                  ['harm. / arm.', 'Harmonic. Often with the fret number, e.g. harm. XII.'],
                ].map(([s, m]) => (
                  <tr key={s}>
                    <td className="gd-sign">{s}</td>
                    <td>{m}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="gd-tip">
              In Rosette: <Link to="/pieces">your pieces</Link> turn any score into tab with the fingering already chosen, and can show the standard notation too.
            </p>
          </Section>

          <Section id="right" n={4} title="Right hand" intro="The right hand makes the sound. The two basic strokes and a few patterns cover most of the repertoire.">
            <div className="gd-cards two">
              <div>
                <b>Apoyando</b> <span className="muted">· rest stroke</span>
                <p>The finger plays through the string and comes to rest on the next string. Full, singing tone for melodies and scales.</p>
              </div>
              <div>
                <b>Tirando</b> <span className="muted">· free stroke</span>
                <p>The finger plays the string and passes over the next one without touching it. Used for chords, arpeggios and most accompaniment.</p>
              </div>
            </div>
            <h3>Patterns to know</h3>
            <ul>
              <li>
                <b>Alternation:</b> never repeat the same finger twice in a row on single lines. Use i-m, m-i, m-a or a-m.
              </li>
              <li>
                <b>Arpeggios:</b> p-i-m-a, p-a-m-i, p-i-m-i and so on, one finger per string. Giuliani’s 120 studies, Op. 1, drill them all.
              </li>
              <li>
                <b>Tremolo:</b> p-a-m-i, with one bass note and a fast repeated melody note, as in <i>Recuerdos de la Alhambra</i>.
              </li>
              <li>
                <b>Rasgueado:</b> flamenco-style strums flicking the fingers outwards across the strings.
              </li>
              <li>
                <b>Planting:</b> placing a finger on its string just before playing it, for security in fast arpeggios.
              </li>
            </ul>
          </Section>

          <Section id="left" n={5} title="Left hand" intro="Clean notes come from good placement, not force.">
            <ul>
              <li>
                <b>Placement:</b> press just behind the fret with the very tip of the finger, the finger curved and the knuckles parallel to the neck.
              </li>
              <li>
                <b>Thumb:</b> behind the neck, roughly opposite the 2nd finger, relaxed. It balances the hand; it doesn’t squeeze.
              </li>
              <li>
                <b>Barre:</b> lay the first finger flat across the strings, slightly on its side, and use arm weight rather than pinching with the thumb.
              </li>
              <li>
                <b>Ligado:</b> an ascending ligado hammers a finger down; a descending one pulls the finger off sideways so the lower note sounds.
              </li>
              <li>
                <b>Shifts:</b> move with the whole arm, and release pressure while shifting. Guide fingers make shifts accurate.
              </li>
              <li>
                <b>Vibrato:</b> classical vibrato rocks the note along the length of the string, not across it as on electric guitar.
              </li>
            </ul>
          </Section>

          <Section id="colours" n={6} title="Tone colours & effects" intro="Where and how you pluck changes the colour as much as how loud you play.">
            <dl className="gd-dl">
              {[
                ['sul ponticello', 'Near the bridge: bright, thin, metallic.'],
                ['sul tasto', 'Over the fingerboard: soft, round, sweet (also dolce).'],
                ['natural harmonics', 'Touch the string lightly over the 12th, 7th or 5th fret and pluck: bell-like tones.'],
                ['artificial harmonics', 'Fret a note, touch the string 12 frets higher with i, pluck with a or p.'],
                ['pizzicato', 'Mute the strings lightly with the side of the right palm near the bridge. Marked pizz. or étouffé.'],
                ['tambora', 'Strike the strings near the bridge with the side of the thumb, like a drum.'],
                ['campanella', 'Play scale notes on different strings so they ring into each other like bells.'],
                ['glissando', 'Slide one finger along the string between two notes. Marked gliss. with a line.'],
                ['golpe', 'Tap the top of the guitar with a finger or nail as a percussive accent.'],
              ].map(([t, d]) => (
                <div key={t}>
                  <dt>{t}</dt>
                  <dd>{d}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section id="terms" n={7} title="Terms & markings" intro="The Italian (and some French and Spanish) words you’ll meet in scores. Type to filter.">
            <Terms />
          </Section>

          <Section id="fretboard" n={8} title="Fretboard" intro="Every note up to the 12th fret in standard tuning. Tap a note to hear it and see every other place it can be played.">
            <Fretboard />
          </Section>

          <Section id="practising" n={9} title="Practising well" intro="Short, focused, every day beats long and occasional. A balanced 45-minute session might look like this:">
            <div className="gd-plan" role="img" aria-label="Warm-up 5 minutes, technique 10, repertoire 25, reading 5">
              <span style={{ flex: 5 }}>
                Warm-up <small>5 min</small>
              </span>
              <span style={{ flex: 10 }}>
                Technique <small>10 min · scales, arpeggios</small>
              </span>
              <span style={{ flex: 25 }}>
                Repertoire <small>25 min · your pieces</small>
              </span>
              <span style={{ flex: 5 }}>
                Reading <small>5 min</small>
              </span>
            </div>
            <ul>
              <li>
                <b>Slow first.</b> Play at a tempo where everything is right, then raise it a few BPM at a time. The practice room’s speed trainer does this for you.
              </li>
              <li>
                <b>Practise the hard bars, not the whole piece.</b> Loop two or three bars (⟲ on a piece), then add the bar before and after.
              </li>
              <li>
                <b>Record yourself.</b> You hear far more on playback. The practice room scores each take for timing, notes and tone.
              </li>
              <li>
                <b>Take breaks.</b> Rest a few minutes every 20–30 minutes. Tension and pain are signals to stop, not to push through.
              </li>
              <li>
                <b>Keep a log.</b> Seeing streaks and tempo going up keeps you going. Rosette logs your practice for you (see Progress).
              </li>
            </ul>
            <Link className="btn primary" to="/practice">
              Open the practice room →
            </Link>
          </Section>

          <Section id="ladder" n={10} title="Repertoire ladder" intro="A rough path through well-loved public-domain music. Every link searches IMSLP in Rosette.">
            <Ladder />
            <p className="muted small">Levels are a guide: a single piece can mix easy and hard passages. If a piece feels out of reach, play its easiest page first, or come back to it in a few months.</p>
          </Section>
        </div>
      </div>
    </div>
  );
}

function Section({ id, n, title, intro, children }: { id: string; n: number; title: string; intro: string; children: React.ReactNode }) {
  return (
    <section id={id} className="gd-sec" aria-labelledby={id + 'H'}>
      <div className="gd-num">{String(n).padStart(2, '0')}</div>
      <h2 id={id + 'H'}>{title}</h2>
      <p className="gd-intro">{intro}</p>
      {children}
    </section>
  );
}

function Strings() {
  const [ringing, setRinging] = useState<number | null>(null);
  return (
    <div className="gd-strings">
      {[5, 4, 3, 2, 1, 0].map((s) => {
        const m = OPEN_STRINGS[s];
        return (
          <button
            key={s}
            className={ringing === s ? 'ring' : ''}
            aria-label={`Play string ${s + 1}, ${SHARP[m % 12]}`}
            onClick={() => {
              pluck(hz(m));
              setRinging(s);
              setTimeout(() => setRinging((r) => (r === s ? null : r)), 900);
            }}
          >
            <span className="muted small">string {s + 1}</span>
            <span className="gd-nt">
              {SHARP[m % 12]}
              <sub>{Math.floor(m / 12) - 1}</sub>
            </span>
            <span className="mono small muted">{hz(m).toFixed(2)} Hz</span>
          </button>
        );
      })}
    </div>
  );
}

const TERMS: [string, string, string][] = [
  ['Grave', 'Very slow and solemn', 'Tempo'], ['Largo', 'Broad, very slow (about 40–60 BPM)', 'Tempo'], ['Lento', 'Slow', 'Tempo'],
  ['Adagio', 'Slow, at ease (about 55–75 BPM)', 'Tempo'], ['Andante', 'At a walking pace (about 75–105 BPM)', 'Tempo'],
  ['Andantino', 'A little faster than andante', 'Tempo'], ['Moderato', 'Moderate (about 100–120 BPM)', 'Tempo'], ['Allegretto', 'Moderately fast', 'Tempo'],
  ['Allegro', 'Fast, lively (about 120–160 BPM)', 'Tempo'], ['Vivace', 'Lively and fast', 'Tempo'], ['Presto', 'Very fast', 'Tempo'],
  ['Prestissimo', 'As fast as possible', 'Tempo'],
  ['accelerando (accel.)', 'Gradually faster', 'Tempo change'], ['rallentando (rall.)', 'Gradually slower', 'Tempo change'],
  ['ritardando (rit., ritard.)', 'Gradually slower', 'Tempo change'], ['ritenuto (riten.)', 'Held back, slower at once', 'Tempo change'],
  ['a tempo', 'Back to the main tempo', 'Tempo change'], ['Tempo primo (Tempo I)', 'Back to the opening tempo', 'Tempo change'],
  ['rubato', 'Flexible time: take a little here, give it back there', 'Tempo change'], ['fermata (𝄐)', 'Hold the note or rest longer than written', 'Tempo change'],
  ['meno mosso', 'Less movement, slower', 'Tempo change'], ['più mosso', 'More movement, faster', 'Tempo change'],
  ['pp (pianissimo)', 'Very soft', 'Dynamics'], ['p (piano)', 'Soft', 'Dynamics'], ['mp (mezzo piano)', 'Moderately soft', 'Dynamics'],
  ['mf (mezzo forte)', 'Moderately loud', 'Dynamics'], ['f (forte)', 'Loud', 'Dynamics'], ['ff (fortissimo)', 'Very loud', 'Dynamics'],
  ['crescendo (cresc., <)', 'Gradually louder', 'Dynamics'], ['diminuendo (dim., >)', 'Gradually softer', 'Dynamics'],
  ['decrescendo (decresc.)', 'Gradually softer', 'Dynamics'], ['sforzando (sf, sfz)', 'A sudden strong accent', 'Dynamics'],
  ['fp (fortepiano)', 'Loud, then immediately soft', 'Dynamics'], ['subito (sub.)', 'Suddenly, e.g. subito p', 'Dynamics'],
  ['dolce', 'Sweetly (on guitar, often played sul tasto)', 'Expression'], ['cantabile', 'In a singing style', 'Expression'],
  ['espressivo (espress.)', 'With expression', 'Expression'], ['legato', 'Smoothly connected', 'Expression'],
  ['staccato', 'Short and detached (dot over the note)', 'Expression'], ['tenuto (ten.)', 'Hold the note its full length, slightly stressed', 'Expression'],
  ['marcato', 'Marked, accented', 'Expression'], ['con brio', 'With vigour', 'Expression'], ['grazioso', 'Gracefully', 'Expression'],
  ['maestoso', 'Majestically', 'Expression'], ['tranquillo', 'Calmly', 'Expression'], ['scherzando', 'Playfully', 'Expression'],
  ['sempre', 'Always, e.g. sempre p', 'Expression'], ['poco a poco', 'Little by little', 'Expression'], ['molto', 'Very', 'Expression'],
  ['D.C. (Da Capo)', 'Go back to the beginning', 'Form'], ['D.S. (Dal Segno)', 'Go back to the sign 𝄋', 'Form'],
  ['al Fine', 'Then play to the word Fine and stop', 'Form'], ['al Coda', 'Then jump to the coda sign 𝄌', 'Form'], ['Fine', 'The end', 'Form'],
  ['Coda', 'Closing section', 'Form'], ['1. / 2. endings', 'Play the first ending the first time, the second ending on the repeat', 'Form'],
  ['Tema con variazioni', 'Theme and variations', 'Form'], ['Étude / Estudio', 'Study: a piece built around one technique', 'Form'],
  ['arm. / harm.', 'Harmonic', 'Guitar'], ['C / B (cejilla, barré)', 'Barre, with the fret in Roman numerals', 'Guitar'],
  ['pizz. / étouffé', 'Palm-muted, pizzicato sound', 'Guitar'], ['rasg. (rasgueado)', 'Strummed with flicked fingers', 'Guitar'],
  ['tamb. (tambora)', 'Strike the strings near the bridge with the thumb', 'Guitar'], ['sul pont.', 'Play near the bridge', 'Guitar'],
  ['sul tasto', 'Play over the fingerboard', 'Guitar'], ['gliss.', 'Slide between two notes', 'Guitar'], ['l.v. (laissez vibrer)', 'Let the notes ring', 'Guitar'],
  ['apoyando / tirando', 'Rest stroke / free stroke', 'Guitar'],
]; // prettier-ignore

function Terms() {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  const cats = ['All', ...new Set(TERMS.map((t) => t[2]))];
  const f = fold(q.trim());
  const rows = TERMS.filter((t) => (cat === 'All' || t[2] === cat) && (!f || fold(t[0] + ' ' + t[1]).includes(f)));
  return (
    <>
      <div className="row gd-filter">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. rit, dolce, coda" aria-label="Filter terms" />
        <div className="seg" role="group" aria-label="Kind of term">
          {cats.map((c) => (
            <button key={c} aria-pressed={cat === c} onClick={() => setCat(c)}>
              {c}
            </button>
          ))}
        </div>
      </div>
      <table className="gd-table">
        <thead>
          <tr>
            <th>Term</th>
            <th>Meaning</th>
            <th>Kind</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t[0]}>
              <td>{t[0]}</td>
              <td>{t[1]}</td>
              <td className="muted small">{t[2]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="muted">No term matches.</p>}
    </>
  );
}

function Fretboard() {
  const FRETS = 12;
  const [show, setShow] = useState<'all' | 'nat' | 'none'>('all');
  const [flat, setFlat] = useState(false);
  const [hit, setHit] = useState<number | null>(null);
  const [quiz, setQuiz] = useState<{ s: number; f: number; m: number; done: boolean; tried: number[] } | null>(null);
  const [score, setScore] = useState([0, 0]);
  const names = flat ? FLAT : SHARP;
  const x0 = 58,
    fw = 63,
    y0 = 30,
    sg = 30,
    W = x0 + fw * (FRETS + 0.6),
    H = y0 + sg * 5 + 34;
  const cx = (f: number) => (f === 0 ? x0 - 22 : x0 + fw * (f - 0.5));
  const newQuiz = () => {
    const s = Math.floor(Math.random() * 6),
      f = Math.floor(Math.random() * (FRETS + 1));
    setQuiz({ s, f, m: OPEN_STRINGS[s] + f, done: false, tried: [] });
  };
  const cells = useMemo(() => {
    const out: { s: number; f: number; m: number }[] = [];
    for (let s = 0; s < 6; s++) for (let f = 0; f <= FRETS; f++) out.push({ s, f, m: OPEN_STRINGS[s] + f });
    return out;
  }, []);
  return (
    <div className="gd-fb">
      <div className="row">
        <div className="seg" role="group" aria-label="Show notes">
          {(
            [
              ['all', 'All notes'],
              ['nat', 'Naturals'],
              ['none', 'Hidden'],
            ] as const
          ).map(([v, l]) => (
            <button key={v} aria-pressed={show === v} disabled={!!quiz} onClick={() => setShow(v)}>
              {l}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Sharps or flats">
          <button aria-pressed={!flat} onClick={() => setFlat(false)}>
            ♯
          </button>
          <button aria-pressed={flat} onClick={() => setFlat(true)}>
            ♭
          </button>
        </div>
        <button
          className="btn sm"
          onClick={() => {
            if (quiz) return setQuiz(null);
            setScore([0, 0]);
            setHit(null);
            newQuiz();
          }}
        >
          {quiz ? 'End quiz' : 'Note quiz'}
        </button>
      </div>
      {quiz && (
        <div className="gd-quiz" role="group" aria-label="Which note?">
          <span>
            String {quiz.s + 1}, fret {quiz.f}: which note?
          </span>
          {names.map((n, pc) => (
            <button
              key={n}
              className={quiz.tried.includes(pc) ? (pc === quiz.m % 12 ? 'right' : 'wrong') : ''}
              onClick={() => {
                if (quiz.done) return;
                const right = pc === quiz.m % 12;
                setQuiz({ ...quiz, done: right, tried: [...quiz.tried, pc] });
                setScore(([a, b]) => [a + (right ? 1 : 0), b + 1]);
                if (right) {
                  pluck(hz(quiz.m));
                  setTimeout(newQuiz, 900);
                }
              }}
            >
              {n}
            </button>
          ))}
          <span className="mono">
            {score[0]} / {score[1]}
          </span>
        </div>
      )}
      <div className="gd-fb-scroll">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="group" aria-label="Fretboard, frets 0 to 12">
          <rect className="wood" x={x0} y={y0 - 12} width={fw * FRETS + 20} height={sg * 5 + 24} rx={4} />
          {[3, 5, 7, 9].map((f) => (
            <circle key={f} className="dot" cx={x0 + fw * (f - 0.5)} cy={y0 + sg * 2.5} r={6} />
          ))}
          <circle className="dot" cx={x0 + fw * 11.5} cy={y0 + sg * 1.5} r={6} />
          <circle className="dot" cx={x0 + fw * 11.5} cy={y0 + sg * 3.5} r={6} />
          {Array.from({ length: FRETS }, (_, i) => (
            <line key={i} className="fret" x1={x0 + fw * (i + 1)} y1={y0 - 12} x2={x0 + fw * (i + 1)} y2={y0 + sg * 5 + 12} />
          ))}
          <line className="nut" x1={x0} y1={y0 - 12} x2={x0} y2={y0 + sg * 5 + 12} />
          {[0, 1, 2, 3, 4, 5].map((s) => (
            <g key={s}>
              <line className="strg" x1={x0 - 34} y1={y0 + sg * s} x2={x0 + fw * FRETS + 20} y2={y0 + sg * s} strokeWidth={0.8 + s * 0.35} />
              <text className="snum" x={12} y={y0 + sg * s + 4}>
                {s + 1}
              </text>
            </g>
          ))}
          {Array.from({ length: FRETS + 1 }, (_, f) => (
            <text key={f} className="fnum" x={cx(f)} y={H - 6}>
              {f}
            </text>
          ))}
          {cells.map(({ s, f, m }) => {
            const name = names[m % 12],
              nat = !/[♯♭]/.test(name);
            const isQuiz = quiz && quiz.s === s && quiz.f === f;
            const hidden = quiz ? !(isQuiz && quiz.done) : show === 'none' || (show === 'nat' && !nat);
            const cls = 'cell ' + (nat ? 'nat' : 'acc') + (hidden ? ' hid' : '') + (!quiz && hit === m ? ' hit' : '') + (isQuiz ? ' quiz' : '');
            const play = () => {
              pluck(hz(m));
              if (!quiz) setHit(m);
            };
            return (
              <g
                key={s + '-' + f}
                className={cls}
                tabIndex={0}
                role="button"
                aria-label={`${name}, string ${s + 1}, fret ${f}`}
                onClick={play}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), play())}
              >
                <circle cx={cx(f)} cy={y0 + sg * s} r={12} />
                <text x={cx(f)} y={y0 + sg * s + 4}>
                  {name}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

const LADDER: [string, string, [string, string, string, string][]][] = [
  ['First pieces', 'Beginner', [
    ['25 Progressive Lessons, Op. 60', 'Fernando Sor', 'Sor, Fernando', 'Op.60'],
    ['24 Very Easy Exercises, Op. 35', 'Fernando Sor', 'Sor, Fernando', 'Op.35'],
    ['Le Papillon, Op. 50', 'Mauro Giuliani', 'Giuliani, Mauro', 'Op.50'],
    ['Easy pieces and studies', 'Ferdinando Carulli', 'Carulli, Ferdinando', ''],
  ]],
  ['Building technique', 'Late beginner · intermediate', [
    ['24 Progressive Lessons, Op. 31', 'Fernando Sor', 'Sor, Fernando', 'Op.31'],
    ['120 Studies for the right hand, Op. 1', 'Mauro Giuliani', 'Giuliani, Mauro', 'Op.1'],
    ['25 Melodic and Progressive Studies, Op. 60', 'Matteo Carcassi', 'Carcassi, Matteo', 'Op.60'],
    ['Lágrima', 'Francisco Tárrega', 'Tárrega, Francisco', 'Lágrima'],
    ['Adelita', 'Francisco Tárrega', 'Tárrega, Francisco', 'Adelita'],
  ]],
  ['Concert pieces', 'Intermediate · advanced', [
    ['12 Studies, Op. 6', 'Fernando Sor', 'Sor, Fernando', 'Op.6'],
    ['Capricho árabe', 'Francisco Tárrega', 'Tárrega, Francisco', 'Capricho'],
    ['Grande Ouverture, Op. 61', 'Mauro Giuliani', 'Giuliani, Mauro', 'Op.61'],
    ['Introduction and Variations on a Theme of Mozart, Op. 9', 'Fernando Sor', 'Sor, Fernando', 'Op.9'],
  ]],
  ['Masterworks', 'Advanced', [
    ['Recuerdos de la Alhambra', 'Francisco Tárrega', 'Tárrega, Francisco', 'Recuerdos'],
    ['La Catedral', 'Agustín Barrios', 'Barrios Mangoré, Agustín', 'Catedral'],
    ['Rossiniane, Op. 119–124', 'Mauro Giuliani', 'Giuliani, Mauro', 'Rossinian'],
  ]],
]; // prettier-ignore

function Ladder() {
  return (
    <div className="gd-ladder">
      {LADDER.map(([lv, sub, items]) => (
        <div key={lv} className="gd-rung">
          <div className="gd-lv">
            <small>{sub}</small>
            {lv}
          </div>
          <ul>
            {items.map(([t, who, q, title]) => (
              <li key={t}>
                <span>{t}</span>
                <span className="muted small">{who}</span>
                <Link to={'/find?' + new URLSearchParams(title ? { artist: q, title } : { artist: q })}>Find →</Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
