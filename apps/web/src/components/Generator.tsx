// The exercise generator in the practice room: scales, modes, intervals, triads and 7th chords in any key, with
// a fingering (Segovia's shapes, positions, or the solver), drawn as notation and tab in the metronome's time
// and rhythm. "Hear it" plays it; while the metronome runs, the note to play lights up.

import {
  ROOTS,
  TYPES,
  buildExercise,
  fingerExercise,
  layoutStaff,
  niceRoot,
  scaleInfo,
  type ExerciseType,
  type FingeringChoice,
  type GenExercise,
  type GenSettings,
} from '@rosette/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { Metronome } from '../audio/metronome';
import { guitarVoice } from '../audio/voice';
import { usePref } from '../hooks/usePref';
import { useWidth } from '../hooks/useWidth';
import ScaleInfoPanel from './ScaleInfoPanel';
import StaffView, { type EventCursor } from './StaffView';
import './Generator.css';

type Prefs = GenSettings & FingeringChoice;
const DEFAULTS: Prefs = {
  type: 'scale', option: 'major', root: 'C', octaves: 2, start: 'low', direction: 'updown', together: false,
  fingering: 'shape:segovia', rootString: 'auto', counts: '2-3-4-3-3',
}; // prettier-ignore
const OPTION_LABEL: Record<ExerciseType, string> = { scale: 'Scale', mode: 'Mode', interval: 'Interval', triad: 'Triad', seventh: 'Chord' };

/** A tiny event source for "which note is playing". */
function makeCursor(): EventCursor & { set(i: number): void } {
  const fns = new Set<(i: number) => void>();
  return {
    subscribe: (fn) => (fns.add(fn), () => void fns.delete(fn)),
    set: (i) => fns.forEach((f) => f(i)),
  };
}

interface Props {
  M: Metronome;
  metro: { beats: number; unit: number; rhythm: string };
  onExercise(ex: GenExercise): void;
  /** where the written-out exercise goes (the practice room's music column; null until it's on the page);
   * in place when not given */
  sheetHost?: HTMLElement | null;
}

export default function Generator({ M, metro, onExercise, sheetHost }: Props) {
  const [saved, setSaved] = usePref<Prefs>('rosette:generator', DEFAULTS);
  const st: Prefs = { ...DEFAULTS, ...saved };
  const set = (c: Partial<Prefs>) => {
    stop();
    setSaved({ ...st, ...c });
  };
  const ex = useMemo(() => buildExercise(st), [st.type, st.option, st.root, st.octaves, st.start, st.direction, st.together]); // eslint-disable-line react-hooks/exhaustive-deps
  const fing = useMemo(() => fingerExercise(ex, st), [ex, st.fingering, st.rootString, st.counts]); // eslint-disable-line react-hooks/exhaustive-deps
  const [ref, width] = useWidth<HTMLDivElement>();
  const layout = useMemo(
    () => layoutStaff(ex, { assign: fing.assign, beats: metro.beats, unit: metro.unit, rhythm: metro.rhythm, width: Math.max(320, width - 8) }),
    [ex, fing, metro.beats, metro.unit, metro.rhythm, width],
  );
  const info = useMemo(() => scaleInfo(st), [st.type, st.option, st.root, st.together]); // eslint-disable-line react-hooks/exhaustive-deps
  const cursor = useMemo(makeCursor, []);
  const onEx = useRef(onExercise);
  onEx.current = onExercise;
  useEffect(() => onEx.current(ex), [ex]);

  // ---------- follow the metronome: the exercise repeats while it keeps going ----------
  const [playing, setPlaying] = useState<'idle' | 'loading' | 'playing'>('idle');
  const playingRef = useRef(playing);
  playingRef.current = playing;
  useEffect(() => {
    const queue: { time: number; idx: number }[] = [];
    let raf = 0;
    const off = M.on((e) => {
      if (playingRef.current !== 'idle') return;
      if (e.type === 'stop') {
        queue.length = 0;
        cursor.set(-1);
      }
      if (e.type !== 'tick') return;
      if (e.counting) return queue.push({ time: e.time, idx: -1 });
      const per = M.beats * M.positions.length;
      const total = Math.ceil(ex.events.length / per) * per;
      const idx = ((e.bar * M.beats + e.beat) * e.subs + e.sub) % total;
      queue.push({ time: e.time, idx: idx < ex.events.length ? idx : -1 });
    });
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const now = M.ctx?.currentTime ?? 0;
      while (queue.length && queue[0].time <= now + 0.005) cursor.set(queue.shift()!.idx);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      off();
      cancelAnimationFrame(raf);
    };
  }, [M, ex, cursor]);

  // ---------- hear it ----------
  const play = useRef<{ srcs: AudioScheduledSourceNode[]; raf: number } | null>(null);
  function stop() {
    if (!play.current) return;
    cancelAnimationFrame(play.current.raf);
    play.current.srcs.forEach((s) => {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    });
    play.current = null;
    cursor.set(-1);
    setPlaying('idle');
  }
  useEffect(() => () => stop(), []); // eslint-disable-line react-hooks/exhaustive-deps
  async function hear() {
    if (play.current) return stop();
    if (M.running) M.stop();
    const ctx = await M.ensureContext();
    const voice = guitarVoice(ctx);
    voice.setRoom(0.18);
    setPlaying('loading');
    play.current = { srcs: [], raf: 0 };
    await voice.load(ex.events.flat().map((n) => n.midi));
    if (!play.current) return;
    setPlaying('playing');
    const bd = M.beatDur,
      beats = M.beats,
      pos = M.positions,
      n = pos.length;
    const beatOf = (i: number) => Math.floor(i / n) + pos[i % n];
    const start = ctx.currentTime + 0.15;
    for (let b = 0; b < beats; b++) void M.ping(start + b * bd, b === 0 ? 'accent' : 'beat'); // one bar of count-in
    const t0 = start + beats * bd;
    const times = ex.events.map((_, i) => t0 + beatOf(i) * bd);
    // strict time (it's the reference to play along with), with a guitarist's touch: first beats a little
    // stronger, chords rolled from the bass, each note ringing until the next
    ex.events.forEach((evt, i) => {
      const next = i + 1 < times.length ? times[i + 1] : times[i] + bd;
      const p = beatOf(i),
        downbeat = Math.abs(p % beats) < 1e-6,
        onBeat = Math.abs(p - Math.round(p)) < 1e-6;
      const order = evt.map((note, j) => ({ note, a: fing.assign[i]?.[j] })).sort((x, y) => x.note.midi - y.note.midi);
      order.forEach(({ note, a }, k) => {
        const t = times[i] + (order.length > 1 ? k * 0.012 : 0);
        const vel = 0.62 + (downbeat ? 0.08 : onBeat ? 0.03 : 0) + (order.length > 1 && k === order.length - 1 ? 0.05 : 0) + (Math.random() * 2 - 1) * 0.03;
        play.current!.srcs.push(voice.note({ t, end: next + 0.05, midi: note.midi, vel, string: a?.s, fret: a?.f, release: i === times.length - 1 ? 0.8 : 0.15 }));
      });
    });
    const last = times[times.length - 1] + bd;
    const tick = () => {
      if (!play.current) return;
      const now = ctx.currentTime;
      if (now > last) return stop();
      let k = -1;
      for (let i = 0; i < times.length; i++) {
        if (times[i] <= now + 0.01) k = i;
        else break;
      }
      cursor.set(k);
      play.current.raf = requestAnimationFrame(tick);
    };
    play.current.raf = requestAnimationFrame(tick);
  }

  const sheet = (
    <>
      <div className="gen-sheet" ref={ref}>
        <div className="gen-sheet-head">
          <b>{ex.label}</b>
          <button className="btn sm" onClick={() => void hear()}>
            {playing === 'idle' ? '▶ Hear it' : playing === 'loading' ? 'Loading…' : '■ Stop'}
          </button>
        </div>
        {width > 0 && <StaffView layout={layout} cursor={cursor} />}
        <p className="muted small">Written in the metronome's time signature and rhythm. While the metronome runs, the note to play lights up.</p>
      </div>
    </>
  );
  const opts = TYPES[st.type].options;
  const shape = fing.fingering.startsWith('shape:');
  return (
    <div className="generator">
      <div className="seg" role="group" aria-label="What to practise">
        {(Object.keys(TYPES) as ExerciseType[]).map((k) => (
          <button key={k} aria-pressed={st.type === k} onClick={() => set({ type: k, option: Object.keys(TYPES[k].options)[0] })}>
            {TYPES[k].label}
          </button>
        ))}
      </div>
      <div className="gen-grid">
        <label>
          Root
          <select value={st.root} onChange={(e) => set({ root: e.target.value })}>
            {ROOTS.map((r) => (
              <option key={r} value={r}>
                {niceRoot(r)}
              </option>
            ))}
          </select>
        </label>
        <label className="wide">
          {OPTION_LABEL[st.type]}
          <select value={st.option} onChange={(e) => set({ option: e.target.value })}>
            {Object.entries(opts).map(([k, o]) => (
              <option key={k} value={k}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Octaves
          <select value={st.octaves} onChange={(e) => set({ octaves: +e.target.value })}>
            {[1, 2, 3].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          Start
          <select value={st.start} onChange={(e) => set({ start: e.target.value as Prefs['start'] })}>
            <option value="low">Low</option>
            <option value="middle">An octave higher</option>
          </select>
        </label>
        <label>
          Direction
          <select value={st.direction} onChange={(e) => set({ direction: e.target.value as Prefs['direction'] })}>
            <option value="updown">Up and down</option>
            <option value="up">Up only</option>
          </select>
        </label>
        <label className="wide">
          Fingering
          <select value={fing.fingering} onChange={(e) => set({ fingering: e.target.value })}>
            {fing.options.map((o) => (
              <option key={o.value} value={o.value} disabled={o.off}>
                {o.label}
                {o.off ? ' (doesn’t fit)' : ''}
              </option>
            ))}
          </select>
        </label>
        {st.type === 'interval' && (
          <label className="check">
            <input type="checkbox" checked={st.together} onChange={(e) => set({ together: e.target.checked })} /> Both notes together
          </label>
        )}
        {shape && (
          <label>
            Root on string
            <select value={st.rootString} onChange={(e) => set({ rootString: e.target.value })}>
              <option value="auto">Automatic</option>
              <option value="6">6th (low E)</option>
              <option value="5">5th (A)</option>
              <option value="4">4th (D)</option>
            </select>
          </label>
        )}
        {fing.fingering === 'shape:custom' && (
          <label>
            Notes per string, low to high
            <input
              type="text"
              defaultValue={st.counts}
              placeholder="2-3-4-3-3"
              onBlur={(e) => set({ counts: e.target.value.replace(/[^0-9]+/g, '-').replace(/^-|-$/g, '') })}
            />
          </label>
        )}
      </div>
      {shape && (
        <p className="muted small">
          {fing.placed ? `Root on string ${fing.placed.string}, fret ${fing.placed.fret}.` : 'This shape doesn’t fit from that string. Try another string or other counts.'}
        </p>
      )}
      {info && <ScaleInfoPanel info={info} />}
      {sheetHost === undefined ? sheet : sheetHost ? createPortal(sheet, sheetHost) : null}
    </div>
  );
}
