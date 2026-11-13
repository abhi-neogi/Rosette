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
  exerciseLabel,
  fmtClock,
  fmtMinutes,
  nextBeatState,
  tapTempo,
  tempoName,
  today,
  type BeatState,
  type GenExercise,
  type PracticeSession,
  type RhythmName,
  type Trainer,
} from '@rosette/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';

import { listPieces } from '../api/pieces';
import { getPracticeSettings, loadSessions, putPracticeSettings } from '../api/practice';
import { Metronome, type ClickSound, type Tick } from '../audio/metronome';
import Generator from '../components/Generator';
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
  id: string; // an exercise id, or 'piece'
  key: string;
  quality: 'major' | 'minor';
  rh: string;
  pieceId: string;
}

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
  M.trainer = prefs.trainer;

  const setBpm = (v: number) => {
    const b = clampBpm(v);
    set({ bpm: b });
    if (running) timer.noteBpm(b);
  };
  const setTimeSig = (beats: number, unit = prefs.unit) =>
    set({ beats: Math.max(1, Math.min(16, beats)), unit, pattern: defaultPattern(Math.max(1, Math.min(16, beats)), unit) });

  // ---------- what's practised ----------
  const pieces = useQuery({ queryKey: ['pieces'], queryFn: listPieces });
  const [ex, setEx] = usePref<ExerciseChoice>('rosette:practice-exercise', { id: 'free-scale', key: 'C', quality: 'major', rh: 'i m', pieceId: '' });
  const exercise = FREE_EXERCISES.find((e) => e.id === ex.id);
  const piece = ex.id === 'piece' ? pieces.data?.find((p) => p.id === ex.pieceId) : undefined;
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
        ? { itemId: 'piece', book: 'tabs', kind: 'piece', title: piece.title, exKey: exerciseKey('piece', { pieceId: piece.id }), pieceId: piece.id }
        : null;
    }
    const e = exercise ?? FREE_EXERCISES[0];
    if (e.gen) {
      // the generator's exercise: its label and what makes it the same exercise (type, option, key, octaves...)
      return genEx
        ? { itemId: e.id, book: e.book, kind: genEx.kind, title: genEx.label, exKey: e.id + '|' + genEx.key, key: genEx.settings.root, rh: ex.rh }
        : null;
    }
    const o = { key: e.keys ? ex.key : null, quality: e.quality ? ex.quality : null };
    return { itemId: e.id, book: e.book, kind: e.kind, title: exerciseLabel(e, o), exKey: exerciseKey(e.id, o), key: o.key, quality: o.quality, rh: e.rh ? ex.rh : null };
  }, [ex, exercise, piece, genEx]);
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
        window.setTimeout(() => {
          setSaved({ ...prefsRef.current, bpm: e.bpm });
          timer.noteBpm(e.bpm);
          toast(`Speed trainer: ${e.bpm} BPM`);
        }, Math.max(0, (e.time - (M.ctx?.currentTime ?? 0)) * 1000));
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
          dots.current?.querySelectorAll('button').forEach((d, i) => d.classList.toggle('on', i === t.beat && !t.counting));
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
    const t = e.target as HTMLElement;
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
        {/* ---------- metronome ---------- */}
        <section className="card metro" aria-labelledby="metH">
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
            <select value={prefs.unit} aria-label="Beat unit" onChange={(e) => setTimeSig(prefs.beats, +e.target.value)}>
              <option value={2}>half</option>
              <option value={4}>quarter</option>
              <option value={8}>eighth</option>
            </select>
            <div className="seg" role="group" aria-label="Common time signatures">
              {PRESETS.map(([b, u]) => (
                <button key={b + '/' + u} aria-pressed={prefs.beats === b && prefs.unit === u} onClick={() => setTimeSig(b, u)}>
                  {b}/{u}
                </button>
              ))}
            </div>
          </div>

          <div className="row">
            <span className="lbl">Rhythm</span>
            <div className="seg rhythms" role="group" aria-label="Rhythm within each beat">
              {(Object.keys(RHYTHMS) as RhythmName[]).map((k) => (
                <button key={k} aria-pressed={M.rhythm === k} aria-label={RHYTHMS[k].label} title={RHYTHMS[k].label} onClick={() => set({ rhythm: k })}>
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
                <input type="range" min={0} max={100} value={prefs.volume} onChange={(e) => set({ volume: +e.target.value })} />
              </label>
              <label>
                Subdivisions
                <input type="range" min={0} max={100} value={prefs.subVolume} onChange={(e) => set({ subVolume: +e.target.value })} />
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
                <input type="checkbox" checked={prefs.trainer.on} onChange={(e) => set({ trainer: { ...prefs.trainer, on: e.target.checked } })} /> Speed
                trainer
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

        <div className="pr-side">
          {/* ---------- exercise ---------- */}
          <section className="card" aria-labelledby="exH">
            <h2 id="exH">What you're practising</h2>
            <select value={ex.id} aria-label="Exercise" onChange={(e) => setEx({ ...ex, id: e.target.value })}>
              <optgroup label="Free practice">
                {FREE_EXERCISES.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                  </option>
                ))}
              </optgroup>
              <option value="piece">A piece from your library</option>
            </select>
            {exercise?.keys && (
              <div className="row">
                <label>
                  Key{' '}
                  <select value={ex.key} onChange={(e) => setEx({ ...ex, key: e.target.value })}>
                    {exercise.keys.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                {exercise.quality && (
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
            {exercise?.rh && (
              <label className="row">
                Right hand{' '}
                <select value={ex.rh} onChange={(e) => setEx({ ...ex, rh: e.target.value })}>
                  {exercise.rh.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
            )}
            {ex.id === 'piece' && (
              <div className="row">
                <select value={ex.pieceId} aria-label="Piece" onChange={(e) => setEx({ ...ex, pieceId: e.target.value })}>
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
            {exercise?.tip && <p className="tip small">{exercise.tip}</p>}
            {ex.id === 'piece' && <p className="tip small">Practising on the piece's own page (● Practice) logs the time there too.</p>}
          </section>

          {/* ---------- session ---------- */}
          <section className="card session" aria-labelledby="sesH">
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
                  toast(secs ? `Logged ${fmtMinutes(secs)} on ${s!.title}.` : 'Nothing to log yet: practise at least 20 seconds.');
                }}
              >
                Finish & log
              </button>
              <span className="muted small">
                {offline || timer.saveState === 'offline' ? 'Saved in this browser; sent when the server is back' : timer.saveState === 'saved' ? 'Saved' : ''}
              </span>
            </div>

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
              <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={goal * 60} aria-valuenow={Math.round(day.seconds)}>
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
        </div>
      </div>

      {exercise?.gen && (
        <section className="card gen-card" aria-labelledby="genH">
          <h2 id="genH">Scales, modes, intervals & chords</h2>
          <Generator M={M} metro={{ beats: prefs.beats, unit: prefs.unit, rhythm: M.rhythm }} onExercise={setGenEx} />
        </section>
      )}
    </div>
  );
}
