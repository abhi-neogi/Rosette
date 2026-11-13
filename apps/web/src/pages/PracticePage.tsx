// The practice room: a full metronome, what you're practising, and a timer that logs the session.

import {
  ACCENT,
  COUNT_WORDS,
  DEFAULT_TRAINER,
  FREE_EXERCISES,
  MUTE,
  RHYTHMS,
  clampBpm,
  dayKey,
  defaultPattern,
  exerciseKey,
  bestFor,
  bookExercises,
  hasQualityChoice,
  itemLabel,
  pitchClasses,
  fmtClock,
  fmtMinutes,
  nextBeatState,
  tapTempo,
  tempoName,
  today,
  type BeatState,
  type Exercise,
  type GenExercise,
  type PracticeSession,
  type RhythmName,
  type Trainer,
} from '@rosette/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';

import { bookFileUrl, listBooks, updateBook } from '../api/books';
import { listPieces } from '../api/pieces';
import { getPracticeSettings, loadSessions, putPracticeSettings } from '../api/practice';
import { Metronome, type ClickSound, type Tick } from '../audio/metronome';
import BookViewer from '../components/BookViewer';
import BooksDialog, { type BooksView } from '../components/BooksDialog';
import Generator from '../components/Generator';
import RecordTake, { type TakeContext } from '../components/RecordTake';
import { toast } from '../components/Toaster';
import { usePracticeTimer } from '../hooks/usePracticeTimer';
import { usePref } from '../hooks/usePref';
import './PracticePage.css';

interface MetroPrefs {
  bpm: number;
  beats: number;
  unit: number;
  pattern: BeatState[];
  rhythm: RhythmName;
  sound: ClickSound;
  volume: number;
  subVolume: number;
  countIn: number;
  trainer: Trainer;
}
const METRO_DEFAULTS: MetroPrefs = {
  bpm: 80, beats: 4, unit: 4, pattern: defaultPattern(4, 4), rhythm: '1', sound: 'wood',
  volume: 80, subVolume: 45, countIn: 1, trainer: DEFAULT_TRAINER,
}; // prettier-ignore
const PRESETS: [number, number][] = [
  [2, 4],
  [3, 4],
  [4, 4],
  [6, 8],
  [5, 4],
];

interface ExerciseChoice {
  /** a book id, or 'free' */
  book: string;
  id: string; // an exercise id, or 'piece'
  key: string;
  quality: 'major' | 'minor';
  /** which of a numbered set ("24 studies") */
  num: number;
  rh: string;
  pieceId: string;
}
const EX_DEFAULT: ExerciseChoice = {
  book: 'free',
  id: 'free-scale',
  key: 'C',
  quality: 'major',
  num: 1,
  rh: 'i m',
  pieceId: '',
};

export default function PracticePage() {
  // ---------- metronome ----------
  const [saved, setSaved] = usePref<MetroPrefs>('rosette:metronome', METRO_DEFAULTS);
  const prefs: MetroPrefs = { ...METRO_DEFAULTS, ...saved };
  const set = (c: Partial<MetroPrefs>) => setSaved({ ...prefs, ...c });
  const M = useMemo(() => new Metronome(), []);
  const [running, setRunning] = useState(false);
  const [taps, setTaps] = useState<number[]>([]);

  // keep the metronome in step with the settings (it can change them itself: the speed trainer)
  M.bpm = prefs.bpm;
  M.unit = prefs.unit;
  M.beats = prefs.beats;
  M.pattern = prefs.pattern.length === prefs.beats ? prefs.pattern : defaultPattern(prefs.beats, prefs.unit);
  M.rhythm = prefs.rhythm in RHYTHMS ? prefs.rhythm : '1';
  M.sound = prefs.sound;
  M.volume = prefs.volume / 100;
  M.subVolume = prefs.subVolume / 100;
  M.countInBars = prefs.countIn;
  // the speed trainer waits while a take is recorded (the rating needs one tempo)
  const [recording, setRecording] = useState(false);
  M.trainer = recording ? { ...prefs.trainer, on: false } : prefs.trainer;

  const setBpm = (v: number) => {
    const b = clampBpm(v);
    set({ bpm: b });
    if (running) timer.noteBpm(b);
  };
  const setTimeSig = (beats: number, unit = prefs.unit) =>
    set({
      beats: Math.max(1, Math.min(16, beats)),
      unit,
      pattern: defaultPattern(Math.max(1, Math.min(16, beats)), unit),
    });

  // ---------- what's practised ----------
  const pieces = useQuery({ queryKey: ['pieces'], queryFn: listPieces });
  const books = useQuery({ queryKey: ['books'], queryFn: listBooks });
  const [savedEx, setEx] = usePref<ExerciseChoice>('rosette:practice-exercise', EX_DEFAULT);
  const ex: ExerciseChoice = { ...EX_DEFAULT, ...savedEx };
  const book = ex.book === 'free' ? null : (books.data?.find((b) => b.id === ex.book) ?? null);
  const bookId = book ? book.id : 'free';
  const list: Exercise[] = useMemo(() => (book ? bookExercises(book) : FREE_EXERCISES), [book]);
  const exercise: Exercise | undefined =
    ex.id === 'piece' && !book ? undefined : (list.find((e) => e.id === ex.id) ?? list[0]);
  const piece = ex.id === 'piece' && !book ? pieces.data?.find((p) => p.id === ex.pieceId) : undefined;
  const exKeyOf = (e: Exercise) => (e.keys ? (e.keys.includes(ex.key) ? ex.key : e.keys[0]) : null);
  const exNum = exercise?.count ? Math.max(1, Math.min(exercise.count, ex.num || 1)) : null;
  const [booksView, setBooksView] = useState<BooksView | null>(null);
  const [pageOnScreen, setPageOnScreen] = useState<number | null>(null);
  const [genEx, setGenEx] = useState<GenExercise | null>(null);

  // ---------- log ----------
  const [log, setLog] = useState<PracticeSession[]>([]);
  const [offline, setOffline] = useState(false);
  const settings = useQuery({ queryKey: ['practice-settings'], queryFn: getPracticeSettings });
  const goal = settings.data?.goalMin ?? 30;
  const timer = usePracticeTimer((s) => setLog((l) => [...l.filter((x) => x.id !== s.id), s]));
  useEffect(() => {
    // from yesterday (the user's own days): a session can cross midnight
    loadSessions(dayKey(Date.now() - 86400000)).then((r) => {
      setLog(r.sessions);
      setOffline(r.offline);
      if (r.offline) toast("Can't reach the server: practice is kept in this browser and sent later.");
    });
  }, []);

  // the session follows the exercise chosen
  const sessionInfo = useMemo(() => {
    if (ex.id === 'piece') {
      return piece
        ? {
            itemId: 'piece',
            book: 'tabs',
            kind: 'piece',
            title: piece.title,
            exKey: exerciseKey('piece', { pieceId: piece.id }),
            pieceId: piece.id,
          }
        : null;
    }
    const e = exercise ?? FREE_EXERCISES[0];
    if (e.gen) {
      // the generator's exercise: its label and what makes it the same exercise (type, option, key, octaves...)
      return genEx
        ? {
            itemId: e.id,
            book: e.book,
            kind: genEx.kind,
            title: genEx.label,
            exKey: e.id + '|' + genEx.key,
            key: genEx.settings.root,
            rh: ex.rh,
          }
        : null;
    }
    const key = exKeyOf(e),
      quality = hasQualityChoice(e) ? ex.quality : null;
    return {
      itemId: e.id, book: e.book, kind: e.kind, title: itemLabel(e, key, quality, exNum), exKey: exerciseKey(e.id, { key, quality, num: exNum }),
      key, quality, num: exNum, rh: e.rh ? (e.rh.includes(ex.rh) ? ex.rh : e.rh[0]) : null,
    }; // prettier-ignore
  }, [ex.id, ex.key, ex.quality, ex.rh, exNum, exercise, piece, genEx]); // eslint-disable-line react-hooks/exhaustive-deps
  const { setExercise } = timer;
  useEffect(() => {
    if (sessionInfo) setExercise(sessionInfo);
  }, [sessionInfo, setExercise]);

  // ---------- start / stop ----------
  const toggle = async () => {
    if (M.running) {
      M.stop();
      return;
    }
    await M.start();
  };
  useEffect(() => {
    return M.on((e) => {
      if (e.type === 'start') {
        setRunning(true);
        timer.hold('metronome', true);
        timer.noteBpm(M.bpm);
      } else if (e.type === 'stop') {
        setRunning(false);
        timer.hold('metronome', false);
      } else if (e.type === 'tempo') {
        // the speed trainer moved on: show it when that bar is heard
        window.setTimeout(
          () => {
            setSaved({ ...prefsRef.current, bpm: e.bpm });
            timer.noteBpm(e.bpm);
            toast(`Speed trainer: ${e.bpm} BPM`);
          },
          Math.max(0, (e.time - (M.ctx?.currentTime ?? 0)) * 1000),
        );
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one subscription for the page's life
  }, [M]);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  useEffect(() => () => M.stop(), [M]);

  // ---------- visuals, driven by the audio clock ----------
  const dots = useRef<HTMLDivElement>(null);
  const subdots = useRef<HTMLDivElement>(null);
  const count = useRef<HTMLDivElement>(null);
  const arm = useRef<SVGGElement>(null);
  useEffect(() => {
    const queue: Tick[] = [];
    let last: Tick | null = null,
      dir = 1,
      raf = 0;
    const off = M.on((e) => {
      if (e.type === 'tick') queue.push(e);
      if (e.type === 'stop') {
        queue.length = 0;
        last = null;
        dots.current?.querySelectorAll('.on').forEach((n) => n.classList.remove('on'));
        subdots.current?.querySelectorAll('.on').forEach((n) => n.classList.remove('on'));
        if (count.current) count.current.textContent = '';
        arm.current?.setAttribute('transform', 'rotate(0 60 86)');
      }
    });
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!M.ctx || !M.running) return;
      const now = M.ctx.currentTime;
      while (queue.length && queue[0].time <= now + 0.005) {
        const t = queue.shift()!;
        if (t.sub === 0) {
          last = t;
          dir = -dir;
          dots.current
            ?.querySelectorAll('button')
            .forEach((d, i) => d.classList.toggle('on', i === t.beat && !t.counting));
        }
        subdots.current?.querySelectorAll('i').forEach((d, i) => d.classList.toggle('on', i === t.sub && !t.counting));
        const words = COUNT_WORDS[t.subs] || [];
        if (count.current)
          count.current.innerHTML = t.counting
            ? `<span class="counting">count-in ${t.beat + 1}</span>`
            : `<b>${t.beat + 1}</b>${t.sub ? ' ' + (words[t.sub] || '·') : ''}<span class="barno">bar ${t.bar + 1}</span>`;
      }
      if (last && arm.current) {
        // swing from side to side, reaching the end exactly on the click
        const ph = Math.min(1, (now - last.time) / last.beatDur);
        arm.current.setAttribute('transform', `rotate(${(-dir * 32 * Math.cos(Math.PI * ph)).toFixed(2)} 60 86)`);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      off();
      cancelAnimationFrame(raf);
    };
  }, [M]);

  // ---------- tap tempo and keys ----------
  const tap = () => {
    const now = performance.now();
    const t = [...taps.filter((x) => now - x < 2500), now];
    setTaps(t);
    const b = tapTempo(t);
    if (b) setBpm(b);
  };
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const t = (e.target instanceof HTMLElement ? e.target : document.body) as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    if (e.code === 'Space') {
      if (t.tagName === 'BUTTON') return;
      e.preventDefault();
      void toggle();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setBpm(prefs.bpm + (e.shiftKey ? 5 : 1));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setBpm(prefs.bpm - (e.shiftKey ? 5 : 1));
    } else if (e.key === 't' || e.key === 'T') tap();
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e);
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, []);

  // for rating a take: what's being played, its notes and right-hand pattern
  const takeContext = (): TakeContext => {
    const e = exercise;
    if (ex.id === 'piece' && !book) return { label: piece?.title ?? 'Take', kind: 'study' };
    if (e?.gen)
      return { label: genEx?.label ?? 'Take', kind: genEx?.kind, pitchClasses: genEx?.pcs ?? null, rh: ex.rh };
    if (!e) return { label: 'Take' };
    return {
      label: sessionInfo?.title ?? e.title,
      kind: e.kind,
      pitchClasses: pitchClasses(e, exKeyOf(e), ex.quality),
      rh: sessionInfo?.rh ?? null,
    };
  };

  // the music and a take's results go in the right-hand column (filled by the generator and Record & rate)
  const [sheetHost, setSheetHost] = useState<HTMLElement | null>(null);
  const [resultHost, setResultHost] = useState<HTMLElement | null>(null);
  // the scale settings can fold to one line, so the metronome and Record & rate sit higher
  const [genOpen, setGenOpen] = usePref('rosette:gen-settings-open', true);

  const s = timer.session;
  const day = today(log, s);
  const positions = RHYTHMS[M.rhythm].pos;

  return (
    <div className="practice">
      <header>
        <div className="eyebrow">Practice room</div>
        <h1>Practice</h1>
        <p className="muted">Pick what you're practising, set the click, and the time is logged while you play.</p>
      </header>

      <div className="pr-grid">
        <div className="pr-col">
          {/* ---------- exercise ---------- */}
          <section className="card o-ex" aria-labelledby="exH">
            <h2 id="exH">What you're practising</h2>
            {books.data && !books.data.length && (
              <div className="books-welcome">
                <b>Add your practice books</b>
                <p className="small">
                  Upload a PDF of a method book or studies to practise from its pages and track each exercise. Free
                  practice works without one.
                </p>
                <button className="btn sm primary" onClick={() => setBooksView({ v: 'upload' })}>
                  Upload a PDF
                </button>
              </div>
            )}
            <div className="book-row">
              <div className="seg" role="group" aria-label="Book">
                {(books.data ?? []).map((b) => (
                  <button
                    key={b.id}
                    aria-pressed={bookId === b.id}
                    title={b.title}
                    onClick={() => setEx({ ...ex, book: b.id, id: '' })}
                  >
                    {b.short}
                  </button>
                ))}
                <button
                  aria-pressed={bookId === 'free'}
                  onClick={() => setEx({ ...ex, book: 'free', id: ex.book === 'free' ? ex.id : 'free-gen' })}
                >
                  Free practice
                </button>
              </div>
              <button
                className="btn sm"
                onClick={() => setBooksView({ v: books.data?.length ? 'mine' : 'upload' })}
                title="Upload, rename or remove books"
              >
                ＋ Books
              </button>
            </div>
            <div className="row">
              <select
                value={ex.id === 'piece' && !book ? 'piece' : exercise?.id}
                aria-label="Exercise"
                onChange={(e) => setEx({ ...ex, id: e.target.value, num: 1 })}
              >
                {[...new Set(list.map((e) => e.group))].map((g) => (
                  <optgroup key={g} label={g}>
                    {list
                      .filter((e) => e.group === g)
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.title}
                        </option>
                      ))}
                  </optgroup>
                ))}
                {!book && <option value="piece">A piece from your library</option>}
              </select>
              {book && (
                <button
                  className="btn sm"
                  onClick={() => setBooksView({ v: 'exercises', id: book.id })}
                  title="Add or remove exercises in this book"
                >
                  Exercises…
                </button>
              )}
            </div>
            {exercise?.keys && (exercise.keys.length > 1 || hasQualityChoice(exercise)) && (
              <div className="row">
                {exercise.keys.length > 1 && (
                  <label>
                    Key{' '}
                    <select value={exKeyOf(exercise) ?? ''} onChange={(e) => setEx({ ...ex, key: e.target.value })}>
                      {exercise.keys.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                )}
                {hasQualityChoice(exercise) && (
                  <div className="seg" role="group" aria-label="Major or minor">
                    {(['major', 'minor'] as const).map((q) => (
                      <button key={q} aria-pressed={ex.quality === q} onClick={() => setEx({ ...ex, quality: q })}>
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {exercise?.count && (
              <label className="row">
                No.{' '}
                <input
                  type="number"
                  min={1}
                  max={exercise.count}
                  value={exNum ?? 1}
                  onChange={(e) => setEx({ ...ex, num: Math.max(1, Math.min(exercise.count!, +e.target.value || 1)) })}
                />
                <span className="muted small">of {exercise.count}</span>
              </label>
            )}
            {exercise?.rh && (
              <label className="row">
                Right hand{' '}
                <select
                  value={exercise.rh.includes(ex.rh) ? ex.rh : exercise.rh[0]}
                  onChange={(e) => setEx({ ...ex, rh: e.target.value })}
                >
                  {exercise.rh.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
            )}
            {ex.id === 'piece' && !book && (
              <div className="row">
                <select
                  value={ex.pieceId}
                  aria-label="Piece"
                  onChange={(e) => setEx({ ...ex, pieceId: e.target.value })}
                >
                  <option value="">Choose a piece…</option>
                  {[...(pieces.data ?? [])]
                    .filter((p) => p.status === 'ready')
                    .sort((a, b) => a.title.localeCompare(b.title))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                </select>
                {piece && (
                  <Link className="btn sm" to={`/pieces/${piece.id}`}>
                    Open its tab
                  </Link>
                )}
              </div>
            )}
            {exercise && (book || exercise.bpm) && (
              <div className="ex-meta small">
                {book && exercise.page && (
                  <span>
                    <b>{book.short}</b> · PDF page {exercise.page}
                  </span>
                )}
                {exercise.bpm && (
                  <>
                    <span>
                      Book speed <b className="mono">♩ = {exercise.bpm}</b>
                      {exercise.sub === '16' ? ' in sixteenths' : exercise.sub === '8' ? ' in eighths' : ''}
                    </span>
                    <button
                      className="btn sm"
                      onClick={() => {
                        set({
                          bpm: exercise.bpm!,
                          rhythm: exercise.sub === '16' ? '4' : exercise.sub === '8' ? '2' : prefs.rhythm,
                        });
                        toast('Tempo set to the book marking');
                      }}
                    >
                      Use book speed
                    </button>
                  </>
                )}
                {(() => {
                  const best = bestFor(log, exercise.id, exKeyOf(exercise));
                  return best ? (
                    <span>
                      Your best <b className="mono">{best.bpm} BPM</b> · score {best.score}
                    </span>
                  ) : null;
                })()}
              </div>
            )}
            {exercise?.tip && <p className="tip small">{exercise.tip}</p>}
            {ex.id === 'piece' && !book && (
              <p className="tip small">Practising on the piece's own page (● Practice) logs the time there too.</p>
            )}
          </section>

          {!book && exercise?.gen && (
            <details
              className="card gen-card o-gen"
              open={genOpen}
              onToggle={(e) => setGenOpen((e.currentTarget as HTMLDetailsElement).open)}
            >
              <summary>
                <h2 id="genH">Scales, modes, intervals & chords</h2>
                {!genOpen && genEx && <span className="gen-sum">{genEx.label}</span>}
              </summary>
              <Generator
                M={M}
                metro={{ beats: prefs.beats, unit: prefs.unit, rhythm: M.rhythm }}
                onExercise={setGenEx}
                sheetHost={sheetHost}
              />
            </details>
          )}

          {/* ---------- metronome ---------- */}
          <section className="card metro o-metro" aria-labelledby="metH">
            <h2 id="metH">Metronome</h2>
            <div className="metro-top">
              <div className="bpm">
                <input
                  type="number"
                  min={20}
                  max={300}
                  value={prefs.bpm}
                  aria-label="Beats per minute"
                  onChange={(e) => setBpm(+e.target.value)}
                />
                <span className="unit">BPM</span>
                <span className="tname">{tempoName(prefs.bpm)}</span>
              </div>
              <div className="nudge" role="group" aria-label="Change tempo">
                {[-5, -1, 1, 5].map((d) => (
                  <button key={d} className="btn sm" onClick={() => setBpm(prefs.bpm + d)}>
                    {d > 0 ? '+' + d : '−' + -d}
                  </button>
                ))}
              </div>
              <button className="btn" onClick={tap}>
                Tap tempo{taps.length && taps.length < 3 ? ' ' + '•'.repeat(taps.length) : ''}
              </button>
              <button className={'btn primary start' + (running ? ' on' : '')} onClick={() => void toggle()}>
                {running ? '■ Stop' : '▶ Start'}
              </button>
            </div>
            <input
              className="bpm-slider"
              type="range"
              min={20}
              max={240}
              value={prefs.bpm}
              aria-label="Tempo"
              onChange={(e) => setBpm(+e.target.value)}
            />

            <RecordTake
              embedded
              resultHost={resultHost}
              M={M}
              context={takeContext}
              onTake={(t) => {
                timer.addTake(t);
                setLog((l) => [...l]);
              }}
              onRecording={(on) => {
                setRecording(on);
                timer.hold('recording', on);
              }}
            />

            <div className="visual">
              <svg viewBox="0 0 120 100" className="pendulum" aria-hidden="true">
                <path d="M10 90 Q60 20 110 90" className="arc" />
                <g ref={arm}>
                  <line x1="60" y1="86" x2="60" y2="18" className="rod" />
                  <circle cx="60" cy="30" r="6" className="bob" />
                </g>
                <rect x="44" y="86" width="32" height="5" rx="2" className="base" />
              </svg>
              <div>
                <div ref={dots} className="dots" role="group" aria-label="Beats: tap one to accent or silence it">
                  {M.pattern.map((st, i) => (
                    <button
                      key={i}
                      className={st === ACCENT ? 'accent' : st === MUTE ? 'mute' : ''}
                      aria-label={`Beat ${i + 1}: ${st === ACCENT ? 'accented' : st === MUTE ? 'silent' : 'normal'}`}
                      title={st === ACCENT ? 'Accented' : st === MUTE ? 'Silent' : 'Normal'}
                      onClick={() => set({ pattern: M.pattern.map((x, k) => (k === i ? nextBeatState(x) : x)) })}
                    >
                      {i + 1}
                    </button>
                  ))}
                </div>
                <div ref={subdots} className="subdots" aria-hidden="true">
                  {positions.length > 1 && positions.map((_, i) => <i key={i} />)}
                </div>
                <div ref={count} className="count" aria-live="off" />
              </div>
            </div>

            <div className="row ts">
              <span className="lbl">Time</span>
              <button className="btn sm" aria-label="Fewer beats" onClick={() => setTimeSig(prefs.beats - 1)}>
                −
              </button>
              <span className="frac" aria-label={`${prefs.beats} ${prefs.unit}`}>
                <b>{prefs.beats}</b>
                <b>{prefs.unit}</b>
              </span>
              <button className="btn sm" aria-label="More beats" onClick={() => setTimeSig(prefs.beats + 1)}>
                +
              </button>
              <select
                value={prefs.unit}
                aria-label="Beat unit"
                onChange={(e) => setTimeSig(prefs.beats, +e.target.value)}
              >
                <option value={2}>half</option>
                <option value={4}>quarter</option>
                <option value={8}>eighth</option>
              </select>
              <div className="seg" role="group" aria-label="Common time signatures">
                {PRESETS.map(([b, u]) => (
                  <button
                    key={b + '/' + u}
                    aria-pressed={prefs.beats === b && prefs.unit === u}
                    onClick={() => setTimeSig(b, u)}
                  >
                    {b}/{u}
                  </button>
                ))}
              </div>
            </div>

            <div className="row">
              <span className="lbl">Rhythm</span>
              <div className="seg rhythms" role="group" aria-label="Rhythm within each beat">
                {(Object.keys(RHYTHMS) as RhythmName[]).map((k) => (
                  <button
                    key={k}
                    aria-pressed={M.rhythm === k}
                    aria-label={RHYTHMS[k].label}
                    title={RHYTHMS[k].label}
                    onClick={() => set({ rhythm: k })}
                  >
                    {RHYTHMS[k].glyph}
                  </button>
                ))}
              </div>
            </div>

            <details className="more">
              <summary>Sound, count-in and speed trainer</summary>
              <div className="more-grid">
                <label>
                  Sound
                  <select value={prefs.sound} onChange={(e) => set({ sound: e.target.value as ClickSound })}>
                    <option value="wood">Woodblock</option>
                    <option value="beep">Beep</option>
                  </select>
                </label>
                <label>
                  Volume
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={prefs.volume}
                    onChange={(e) => set({ volume: +e.target.value })}
                  />
                </label>
                <label>
                  Subdivisions
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={prefs.subVolume}
                    onChange={(e) => set({ subVolume: +e.target.value })}
                  />
                </label>
                <label>
                  Count-in
                  <select value={prefs.countIn} onChange={(e) => set({ countIn: +e.target.value })}>
                    <option value={0}>None</option>
                    <option value={1}>1 bar</option>
                    <option value={2}>2 bars</option>
                  </select>
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={prefs.trainer.on}
                    onChange={(e) => set({ trainer: { ...prefs.trainer, on: e.target.checked } })}
                  />{' '}
                  Speed trainer
                </label>
                <label>
                  Change by (BPM)
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={prefs.trainer.step}
                    onChange={(e) => set({ trainer: { ...prefs.trainer, step: Math.max(1, +e.target.value || 1) } })}
                  />
                </label>
                <label>
                  Every (bars)
                  <input
                    type="number"
                    min={1}
                    max={64}
                    value={prefs.trainer.every}
                    onChange={(e) => set({ trainer: { ...prefs.trainer, every: Math.max(1, +e.target.value || 1) } })}
                  />
                </label>
                <label>
                  Up to (BPM)
                  <input
                    type="number"
                    min={20}
                    max={300}
                    value={prefs.trainer.target}
                    onChange={(e) => set({ trainer: { ...prefs.trainer, target: clampBpm(+e.target.value) } })}
                  />
                </label>
              </div>
            </details>
            <p className="muted small keys">
              <kbd>Space</kbd> start/stop · <kbd>↑</kbd> <kbd>↓</kbd> tempo (Shift: 5) · <kbd>T</kbd> tap
            </p>
          </section>
        </div>
        <div className="pr-col">
          {/* ---------- the music: the book's page, or the scale written out ---------- */}
          <div className="o-music">
            {book && exercise?.page ? (
              <BookViewer
                url={bookFileUrl(book.id)}
                title={book.title}
                start={exercise.page}
                rememberKey={`${book.id}|${exercise.id}${exNum ? '|' + exNum : ''}`}
                onPage={setPageOnScreen}
                onPages={(n) => {
                  if (book.pages !== n) void updateBook(book.id, { pages: n }).then(() => books.refetch());
                }}
              />
            ) : !book && exercise?.gen ? (
              <section className="card gen-sheet-card" aria-label="The exercise, written out" ref={setSheetHost} />
            ) : (
              <section className="card pr-nomusic">
                <h2>Music</h2>
                <p className="muted small">
                  {ex.id === 'piece' && piece ? (
                    <>
                      Practise <b>{piece.title}</b> with its tab and Record &amp; rate on{' '}
                      <Link to={`/pieces/${piece.id}`}>its own page</Link>.
                    </>
                  ) : book ? (
                    'Choose an exercise to see its page here.'
                  ) : (
                    'Choose a book, or “Any scale” in Free practice, to see the music here, next to the metronome.'
                  )}
                </p>
              </section>
            )}
          </div>
          <div className="o-res" ref={setResultHost} />
        </div>
      </div>

      {/* ---------- session ---------- */}
      <section className="card session o-ses" aria-labelledby="sesH">
        <h2 id="sesH">This session</h2>
        <div className="ses-top">
          <span className="clock">{fmtClock(s?.seconds ?? 0)}</span>
          <div className="ses-title">
            <b>{s?.title ?? 'Choose a piece'}</b>
            <span className="muted small">
              {timer.running ? 'Timing practice…' : 'Paused. Starts with the metronome, or start it yourself.'}
            </span>
          </div>
          <button className="btn sm" onClick={() => timer.hold('manual', !timer.running)} disabled={!s}>
            {timer.running ? 'Pause timer' : 'Start timer'}
          </button>
        </div>
        <textarea
          placeholder="Notes for this session (what felt hard, what to try next time)"
          value={s?.note ?? ''}
          onChange={(e) => timer.setNote(e.target.value)}
          aria-label="Notes"
        />
        <div className="row">
          <button
            className="btn sm"
            disabled={!s}
            onClick={async () => {
              M.stop();
              timer.hold('manual', false);
              const secs = await timer.finish();
              toast(
                secs
                  ? `Logged ${fmtMinutes(secs)} on ${s!.title}.`
                  : 'Nothing to log yet: practise at least 20 seconds.',
              );
            }}
          >
            Finish & log
          </button>
          <span className="muted small">
            {offline || timer.saveState === 'offline'
              ? 'Saved in this browser; sent when the server is back'
              : timer.saveState === 'saved'
                ? 'Saved'
                : ''}
          </span>
        </div>

        {s && s.takes.length > 0 && (
          <ol className="takes small" aria-label="Rated takes">
            {s.takes.map((t, i) => (
              <li key={t.t}>
                <span>#{i + 1}</span>
                <span>{t.bpm ? t.bpm + ' BPM' : 'free tempo'}</span>
                <span>
                  score <b>{t.score}</b>
                </span>
                <span className="muted">
                  {new Date(t.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </li>
            ))}
          </ol>
        )}

        <div className="today">
          <div className="today-head">
            <span>Today</span>
            <span>
              {fmtMinutes(day.seconds)} of{' '}
              <input
                type="number"
                min={1}
                max={600}
                value={goal}
                aria-label="Daily goal in minutes"
                onChange={(e) => {
                  const g = Math.max(1, Math.min(600, +e.target.value || 30));
                  void putPracticeSettings({ goalMin: g }).then(() => settings.refetch());
                }}
              />{' '}
              min goal
            </span>
          </div>
          <div
            className="bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={goal * 60}
            aria-valuenow={Math.round(day.seconds)}
          >
            <i style={{ width: Math.min(100, (day.seconds / (goal * 60)) * 100) + '%' }} />
          </div>
          <ul>
            {day.titles.map(([t, secs]) => (
              <li key={t}>
                <span>{t}</span>
                <span>{fmtMinutes(secs)}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {booksView && (
        <BooksDialog
          books={books.data ?? []}
          view={booksView}
          pageOnScreen={book && pageOnScreen ? { bookId: book.id, page: pageOnScreen } : null}
          onView={setBooksView}
          onClose={() => setBooksView(null)}
          onAdded={(id) => setEx({ ...ex, book: id, id: '' })}
        />
      )}
    </div>
  );
}
