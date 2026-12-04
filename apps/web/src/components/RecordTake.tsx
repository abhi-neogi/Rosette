// Record & rate in the practice room: record a take of the exercise (with the click or without), and see how it
// went: timing, notes and tone scores, what to work on, and every note heard on a timeline.
// The analysis runs in the browser (packages/core listen); no audio leaves the device.

import {
  ACCENT,
  MUTE,
  NORMAL,
  analyze,
  encodeWav,
  measureLatency,
  midiName,
  type Analysis,
  type AnalyzeOptions,
  type HeardNote,
  type Take,
} from '@rosette/core';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { Metronome } from '../audio/metronome';
import { Recorder, canRecord, getLatency, setLatency } from '../audio/recorder';
import { usePref } from '../hooks/usePref';
import { toast } from './Toaster';
import './RecordTake.css';

export interface TakeContext {
  /** what's being played, for the file name */
  label: string;
  kind?: string;
  pitchClasses?: Set<number> | null;
  rh?: string | null;
}
interface Props {
  M: Metronome;
  /** read when a take ends: the exercise as it is then */
  context(): TakeContext;
  onTake(t: Take): void;
  /** a take is being recorded (the session timer runs; the speed trainer waits) */
  onRecording(on: boolean): void;
  /** where a take's results go (next to the music); in place without one */
  resultHost?: HTMLElement | null;
  /** inside another card (the metronome's), not a card of its own */
  embedded?: boolean;
}
type Result = { res: Analysis; opts: AnalyzeOptions; url: string; file: string };

const fmt = (s: number) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

export default function RecordTake({ M, context, onTake, onRecording, resultHost, embedded }: Props) {
  const [withClick, setWithClick] = usePref('rosette:rec-click', true);
  const [continuous, setContinuous] = usePref('rosette:rec-continuous', true);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [, setLat] = useState(0); // re-render after calibrating
  const rec = useRef<Recorder | null>(null);
  const run = useRef<{
    startedAt: number;
    firstDownbeat: number | null;
    bpm: number | null;
    clicks: number[];
    off?: () => void;
    withClick: boolean;
  } | null>(null);
  const meter = useRef<HTMLSpanElement>(null);
  const note = useRef<HTMLSpanElement>(null);
  const raf = useRef(0);
  const onRec = useRef(onRecording);
  onRec.current = onRecording;
  const latency = getLatency(M.ctx, rec.current);

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      run.current?.off?.();
      rec.current?.close();
    },
    [],
  );
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result]);
  // a new take's results: bring them into view (next to the music)
  useEffect(() => {
    if (!result || !resultHost) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // just enough to show the score, so the music above stays in view
    requestAnimationFrame(() =>
      (resultHost.querySelector('.rt-top') ?? resultHost.firstElementChild)?.scrollIntoView({
        block: 'nearest',
        behavior: reduce ? 'auto' : 'smooth',
      }),
    );
  }, [result, resultHost]);

  async function openMic() {
    const ctx = await M.ensureContext();
    rec.current ??= new Recorder(ctx);
    try {
      await rec.current.open();
      return true;
    } catch (e) {
      setState('');
      toast(
        'The microphone isn’t available: allow it for this site in the browser, then try again. ' +
          ((e as Error).message || ''),
      );
      return false;
    }
  }

  const starting = useRef(false);
  async function start() {
    // a second tap while the first is still opening the microphone would start a second take over it
    if (busy || run.current || starting.current) return;
    starting.current = true;
    const ok = await openMic().finally(() => (starting.current = false));
    if (!ok || run.current) return;
    const ctx = M.ctx!;
    const r = {
      startedAt: ctx.currentTime,
      firstDownbeat: null as number | null,
      bpm: null as number | null,
      clicks: [] as number[],
      withClick,
      off: undefined as undefined | (() => void),
    };
    run.current = r;
    onRec.current(true);
    rec.current!.start();
    if (withClick) {
      // every click that sounds (count-in included): its bleed into the microphone is told apart from notes
      r.off = M.on((e) => {
        if (e.type !== 'tick') return;
        const audible = e.counting || (e.sub === 0 ? e.state !== MUTE : M.subVolume > 0);
        if (audible) r.clicks.push(e.time);
      });
      r.bpm = M.bpm;
      r.firstDownbeat = await M.start({ countIn: Math.max(1, M.countInBars) });
    } else if (M.running) M.stop();
    setActive(true);
    setResult(null);
    const loop = () => {
      const lv = rec.current?.live();
      if (lv && meter.current)
        meter.current.style.width = Math.max(0, Math.min(100, ((lv.level + 60) / 60) * 100)) + '%';
      if (note.current)
        note.current.textContent = lv?.note ? `${lv.note.name} ${lv.note.cents > 0 ? '+' : ''}${lv.note.cents}¢` : '–';
      const el = ctx.currentTime - r.startedAt;
      const counting = r.firstDownbeat != null && ctx.currentTime < r.firstDownbeat;
      setState(counting ? 'Count-in… start on beat 1' : `Listening · ${fmt(el)} · press Stop when you’re done`);
      if (el > 300) {
        toast('Stopped after 5 minutes');
        void stop();
        return;
      }
      raf.current = requestAnimationFrame(loop);
    };
    loop();
  }

  async function stop() {
    const r = run.current;
    if (!r || !rec.current) return;
    run.current = null;
    cancelAnimationFrame(raf.current);
    if (meter.current) meter.current.style.width = '0';
    if (note.current) note.current.textContent = '–';
    const data = rec.current.stop();
    rec.current.close();
    r.off?.();
    if (r.withClick) M.stop();
    onRec.current(false);
    setActive(false);
    setState('Listening back…');
    setBusy(true);
    await new Promise((res) => setTimeout(res, 30)); // let the page show it before the analysis
    const c = context();
    const lat = getLatency(M.ctx, rec.current);
    const opts: AnalyzeOptions = {
      latency: lat.s,
      kind: c.kind,
      continuous,
      rh: c.rh ?? null,
      bpm: r.bpm,
      pitchClasses: c.pitchClasses ?? null,
    };
    if (r.withClick && r.firstDownbeat != null && r.bpm) {
      opts.grid = {
        first: r.firstDownbeat - data.startTime,
        beatDur: 60 / r.bpm,
        positions: M.positions,
        beats: M.beats,
      };
      opts.clicks = r.clicks.map((t) => t - data.startTime);
    }
    let res: Analysis;
    try {
      res = analyze(data.samples, data.sr, opts);
    } catch (e) {
      console.error(e);
      setBusy(false);
      setState('Something went wrong while listening back: ' + (e as Error).message);
      return;
    }
    setBusy(false);
    const url = URL.createObjectURL(new Blob([encodeWav(data.samples, data.sr)], { type: 'audio/wav' }));
    setResult({ res, opts, url, file: c.label.replace(/[^\w#-]+/g, '_') + '.wav' });
    if (!res.ok) {
      setState(
        res.reason === 'silent'
          ? 'No notes heard. Check that the browser uses the right microphone and that the guitar is close to it.'
          : 'Only a few notes heard. Play at least a few bars, then press Stop.',
      );
      return;
    }
    setState(
      `Heard ${res.metrics.count} notes over ${res.metrics.duration.toFixed(1)} s.` +
        (!lat.calibrated && r.withClick
          ? ' The timing offset is an estimate: calibrate once for exact rushing and dragging numbers.'
          : ''),
    );
    onTake({
      t: Date.now(), bpm: r.bpm, score: res.scores.overall, timing: res.scores.timing, notes: res.scores.notes, tone: res.scores.tone,
      count: res.metrics.count, rh: opts.rh ?? null, withClick: !!opts.grid,
      timingMean: res.metrics.timingMean != null ? Math.round(res.metrics.timingMean) : null, top: res.pointers.slice(0, 3).map((p) => p.title),
    }); // prettier-ignore
  }

  /** throw away the take being recorded (a slip, a string that buzzed): nothing is rated or logged.
   * `again`: start a new one straight away; `why`: the message instead of the usual one. */
  function discard(again: boolean, why?: string) {
    const r = run.current;
    if (!r || !rec.current) return;
    run.current = null;
    cancelAnimationFrame(raf.current);
    if (meter.current) meter.current.style.width = '0';
    if (note.current) note.current.textContent = '–';
    rec.current.stop();
    rec.current.close();
    r.off?.();
    if (r.withClick) M.stop();
    onRec.current(false);
    setActive(false);
    setState(again ? '' : (why ?? 'Take discarded: nothing was rated or logged.'));
    if (again) void start();
  }
  // a take the page was hidden during (the screen turned off, another app) has gaps or stopped: it can't be rated
  const discardRef = useRef(discard);
  discardRef.current = discard;
  useEffect(() => {
    const hidden = () =>
      document.visibilityState === 'hidden' &&
      discardRef.current(false, 'Take discarded: the screen turned off or the app was left, so it couldn’t be rated.');
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, []);

  // clicks out of the speakers and back in through the microphone: the delay to take off every take
  async function calibrate() {
    if (active || M.running) return toast('Stop the metronome first');
    if (!(await openMic())) return;
    const ctx = M.ctx!;
    const pat = M.pattern.some((x) => x !== MUTE) ? M.pattern : M.pattern.map(() => NORMAL);
    const perBar = pat.filter((x) => x !== MUTE).length;
    const bars = Math.min(4, Math.ceil(6 / perBar));
    const t0 = ctx.currentTime + 0.6,
      times: number[] = [];
    for (let b = 0; b < bars; b++)
      pat.forEach((st, i) => {
        if (st === MUTE) return;
        const t = t0 + (b * pat.length + i) * M.beatDur;
        times.push(t);
        void M.ping(t, st === ACCENT ? 'accent' : 'beat');
      });
    const secs = Math.ceil(0.6 + bars * pat.length * M.beatDur + 0.6);
    setBusy(true);
    setState(`Calibrating… unplug headphones and keep quiet for ${secs} seconds`);
    rec.current!.start();
    await new Promise((r) => setTimeout(r, secs * 1000));
    const d = rec.current!.stop();
    const mic = rec.current!.label;
    rec.current!.close();
    setBusy(false);
    const r = measureLatency(d.samples, d.sr, d.startTime, times);
    const micName = mic ? ` (${mic})` : '';
    if (!r.ok) {
      setState(
        r.reason === 'silent'
          ? `The microphone heard nothing${micName}. Check that the browser uses the right microphone: the microphone icon in the address bar, or your system’s sound settings.`
          : `Couldn’t pick out the clicks${micName}. The microphone works, but the clicks didn’t come back clearly: play them through speakers (not headphones), keep the room quiet, and try again.`,
      );
      return;
    }
    setLatency(r.latency);
    setLat(r.latency);
    setState(
      `Calibrated: sound takes ${Math.round(r.latency * 1000)} ms to go out and come back. Timing results now account for it.`,
    );
  }

  if (!canRecord())
    return (
      <section className="card rectake" aria-labelledby="recH">
        <h2 id="recH">Record & rate</h2>
        <p className="muted small">
          Recording needs a browser with microphone access on a secure page (https, or this computer).
        </p>
      </section>
    );

  return (
    <section className={embedded ? 'rectake embedded' : 'card rectake'} aria-labelledby="recH">
      <h2 id="recH">Record & rate</h2>
      {!embedded && (
        <p className="muted small">
          Play the exercise into the microphone and get scores for timing, notes and tone, with what to work on.
          Everything is worked out in this browser.
        </p>
      )}
      <div className="row">
        <button
          className={'btn ' + (active ? 'primary' : 'rec')}
          disabled={busy}
          onClick={() => void (active ? stop() : start())}
        >
          {active ? '■ Stop & rate' : '● Record a take'}
        </button>
        {active && (
          <>
            <button className="btn" onClick={() => discard(true)} title="Throw this take away and start a new one">
              ↺ Start over
            </button>
            <button
              className="btn"
              onClick={() => discard(false)}
              title="Stop and throw this take away: nothing is rated"
            >
              ✕ Discard
            </button>
          </>
        )}
        <label className="check small">
          <input
            type="checkbox"
            checked={withClick}
            disabled={active}
            onChange={(e) => setWithClick(e.target.checked)}
          />{' '}
          With the click
        </label>
        <label
          className="check small"
          title="A note on every slot of the rhythm (scales): gaps and doubled notes count"
        >
          <input
            type="checkbox"
            checked={continuous}
            disabled={active}
            onChange={(e) => setContinuous(e.target.checked)}
          />{' '}
          Even stream
        </label>
      </div>
      <div className="rt-live" aria-hidden={!active}>
        <span className="rt-meter">
          <span ref={meter} />
        </span>
        <span ref={note} className="mono small rt-note">
          –
        </span>
      </div>
      <p className="small rt-state" role="status">
        {state}
      </p>
      <p className="muted small">
        Timing offset: <span className="mono">{Math.round(latency.s * 1000)} ms</span>
        {latency.calibrated ? '' : ' (estimate)'}{' '}
        <button
          className="btn sm"
          disabled={busy || active}
          onClick={() => void calibrate()}
          title="Plays a few clicks and listens for them"
        >
          Calibrate
        </button>
      </p>
      {result && (resultHost ? createPortal(<ResultCard r={result} />, resultHost) : <ResultCard r={result} />)}
    </section>
  );
}

function ResultCard({ r }: { r: Result }) {
  return (
    <section className="card rectake-result" aria-labelledby="takeH">
      <h2 id="takeH">Last take</h2>
      {r.res.ok ? (
        <TakeResult r={r} />
      ) : (
        <p>
          <audio controls src={r.url} />
        </p>
      )}
    </section>
  );
}

function TakeResult({ r }: { r: Result }) {
  const res = r.res as Extract<Analysis, { ok: true }>;
  const S = res.scores;
  const rows: [string, number | undefined, string][] = [
    ['Timing', S.timing, r.opts.grid ? 'against the click' : 'evenness'],
    ['Notes', S.notes, r.opts.pitchClasses ? 'right notes' : 'no key set'],
    ['Tone', S.tone, 'clarity, evenness'],
  ];
  return (
    <div className="rt-result">
      <div className="rt-top">
        <div className={'rt-score ' + (S.overall >= 85 ? 'good' : S.overall >= 65 ? 'fair' : 'poor')}>
          <b>{S.overall}</b>
          <span>{S.label}</span>
        </div>
        <div className="rt-subs">
          {rows.map(([n, v, d]) => (
            <div key={n} className="rt-sub" title={d}>
              <span>{n}</span>
              <span className="rt-bar">
                <i style={{ width: (v ?? 0) + '%' }} />
              </span>
              <span className="mono">{v ?? '–'}</span>
            </div>
          ))}
        </div>
      </div>
      {res.good.length > 0 && (
        <p className="rt-good small">
          {res.good.map((g) => (
            <span key={g}>✓ {g}</span>
          ))}
        </p>
      )}
      <ul className="pointers">
        {res.pointers.length ? (
          res.pointers.map((p) => (
            <li key={p.title} className={'s' + p.sev}>
              <b>{p.title}</b>
              {p.detail}
            </li>
          ))
        ) : (
          <li className="s0">
            <b>Nothing to fix in this take</b>Try a faster tempo, a different right-hand pattern, or a longer stretch.
          </li>
        )}
      </ul>
      <Timeline res={res} opts={r.opts} />
      <div className="row">
        <audio controls src={r.url} aria-label="This take" />
        <a className="btn sm" href={r.url} download={r.file} title="The take exactly as recorded (uncompressed)">
          Download WAV (original quality)
        </a>
      </div>
    </div>
  );
}

/** Every note heard: higher dots are higher notes, colour shows early or late, bars below show loudness. */
function Timeline({ res, opts }: { res: Extract<Analysis, { ok: true }>; opts: AnalyzeOptions }) {
  const [focus, setFocus] = useState<string>('');
  const notes = res.notes;
  const t0 = notes[0].t - 0.25,
    t1 = notes[notes.length - 1].t + 0.4;
  const W = Math.max(600, (t1 - t0) * 90),
    H = 170,
    top = 14,
    pitchH = 104,
    lvlTop = 128,
    lvlH = 26;
  const x = (t: number) => ((t - t0) / (t1 - t0)) * (W - 20) + 10;
  const pitched = notes.filter((n) => n.midi != null);
  const lo = pitched.length ? Math.min(...pitched.map((n) => n.midi!)) - 1 : 40,
    hi = pitched.length ? Math.max(...pitched.map((n) => n.midi!)) + 1 : 80;
  const y = (m: number) => top + pitchH - ((m - lo) / Math.max(1, hi - lo)) * pitchH;
  const tol = (res.metrics.tolMs || 25) / 1000;
  const maxL = Math.max(...notes.map((n) => n.level)),
    minL = maxL - 30;
  const grid: React.ReactNode[] = [];
  if (opts.grid) {
    const g = opts.grid;
    const b0 = Math.floor((t0 - g.first) / g.beatDur),
      b1 = Math.ceil((t1 - g.first) / g.beatDur);
    for (let b = b0; b <= b1; b++) {
      const gx = x(g.first + b * g.beatDur);
      const isBar = ((b % g.beats) + g.beats) % g.beats === 0;
      grid.push(<line key={'g' + b} x1={gx} x2={gx} y1={4} y2={H - 4} className={isBar ? 'tl-bar' : 'tl-grid'} />);
      if (isBar && b >= 0)
        grid.push(
          <text key={'n' + b} x={gx + 3} y={11} className="tl-lbl">
            {Math.floor(b / g.beats) + 1}
          </text>,
        );
    }
  }
  const describe = (n: HeardNote) => {
    const parts = [
      n.midi != null ? midiName(n.midi) + (n.cents ? ` (${n.cents > 0 ? '+' : ''}${n.cents}¢)` : '') : 'unclear note',
    ];
    if (n.bar) parts.push(`bar ${n.bar}, beat ${n.beatInBar}`);
    if (n.dev != null)
      parts.push(
        Math.abs(n.dev) <= tol ? 'on time' : `${Math.abs(Math.round(n.dev * 1000))} ms ${n.dev < 0 ? 'early' : 'late'}`,
      );
    parts.push(`${n.level.toFixed(0)} dB`);
    if (n.wrong) parts.push('not in the key');
    if (n.skip) parts.push('skipped a step');
    if (n.repeat) parts.push('repeated');
    return parts.join(' · ');
  };
  return (
    <div className="timeline">
      <div className="tl-scroll">
        <svg
          width={W}
          height={H}
          role="img"
          aria-label={`Timeline of ${notes.length} notes. Dots show pitch and timing; bars below show loudness.`}
        >
          {grid}
          {notes.map((n, i) => {
            const cx = x(n.t);
            const lh = Math.max(2, ((n.level - minL) / (maxL - minL || 1)) * lvlH);
            const cy = n.midi != null ? y(n.midi) : top + pitchH / 2;
            const cls = n.dev == null || Math.abs(n.dev) <= tol ? 'tl-ok' : n.dev < 0 ? 'tl-early' : 'tl-late';
            const text = describe(n);
            return (
              <g key={i} onPointerEnter={() => setFocus(text)} onClick={() => setFocus(text)}>
                <rect x={cx - 2} y={lvlTop + lvlH - lh} width={4} height={lh} rx={2} className="tl-lvl" />
                {(n.wrong || n.skip || n.repeat) && <circle cx={cx} cy={cy} r={8} className="tl-wrong" />}
                {n.midi == null || n.clarity < 0.6 ? (
                  <text x={cx} y={cy + 4} textAnchor="middle" className="tl-unclear">
                    ?
                  </text>
                ) : (
                  <circle cx={cx} cy={cy} r={4.5} className={cls} />
                )}
                <rect x={cx - 7} y={0} width={14} height={H} className="tl-hit">
                  <title>{text}</title>
                </rect>
              </g>
            );
          })}
        </svg>
      </div>
      <p className="small tl-focus" aria-live="polite">
        {focus || 'Point at (or tap) a note to see it.'}
      </p>
      <p className="tl-legend small muted">
        {opts.grid && (
          <>
            <span>
              <i className="k-ok" />
              on time
            </span>
            <span>
              <i className="k-early" />
              early
            </span>
            <span>
              <i className="k-late" />
              late
            </span>
          </>
        )}
        <span>
          <i className="k-wrong" />
          wrong, skipped or repeated
        </span>
        <span>Bars below: loudness · higher dots: higher notes</span>
      </p>
    </div>
  );
}
