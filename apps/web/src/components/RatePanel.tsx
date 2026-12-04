// Record & rate a piece (special feature "Rate pieces"): play the chosen bars with the metronome or freely, and
// see notes, timing and tone against the score, bar by bar. Takes can be saved to My recordings.
// Learning mode (special feature, admins): the same bars several times in one recording, each pass rated, then an
// analysis of the whole session (what stayed weak, what came together, the trend, what to do next).
// Loaded only for accounts with the feature (a separate file, not part of the main download).

import {
  analyseLearning,
  encodeWav,
  expectedEvents,
  freePassWindows,
  metronomePassWindows,
  ratePiece,
  scoreLabel,
  slicePass,
  type LearningAnalysis,
  type Part,
  type PassWindow,
  type PieceRating,
  type ScoreEvent,
  type Take,
} from '@rosette/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';

import { listRecordings, recordingAudioUrl, saveRecording } from '../api/recordings';
import type { Player, PlayRequest } from '../audio/player';
import { encodeOpus } from '../audio/opus';
import { Recorder, canRecord, getLatency } from '../audio/recorder';
import { usePref } from '../hooks/usePref';
import BarInput from './BarInput';
import { toast } from './Toaster';
import './RecordTake.css';
import './RatePanel.css';

type Level = 'good' | 'fair' | 'poor';
type Rated = Extract<PieceRating, { ok: true }>;
interface Props {
  part: Part;
  pieceId: string;
  title: string;
  composer: string;
  /** the part's name when the piece has several */
  partName: string;
  player: Player;
  /** the play request the page would use from a bar (parts, fingering, tempo...) */
  request(bar: number): PlayRequest;
  bpm: number;
  markedBpm: number | null;
  fromBar: number;
  /** the loop's last bar, if the loop is on */
  loopEnd: number | null;
  /** learning mode is on this account (admins) */
  learning: boolean;
  onRange(a: number, b: number): void;
  onRating(levels: Map<number, Level> | null): void;
  onPickBar(idx: number): void;
  onTakes(t: Take[]): void;
  onRecording(on: boolean): void;
  onClose(): void;
}
interface Run {
  mode: 'metronome' | 'free';
  a: number;
  b: number;
  label: string;
  bpm: number;
  events: ScoreEvent[];
  began: number;
  /** learning mode: how many passes, and a bar of count-in between them (metronome) */
  learn: { passes: number; rest: boolean } | null;
  /** learning mode, free: the audio times "Next pass" was pressed */
  marks: number[];
}
interface Shown {
  run: Run;
  /** one take */
  res?: PieceRating;
  /** learning mode: every pass's rating, where it is in the recording, and the analysis */
  learn?: { ratings: PieceRating[]; windows: PassWindow[]; an: LearningAnalysis };
  wav: Blob | null;
  /** the take's samples, compressed when it's saved */
  take: { samples: Float32Array; sr: number };
  url: string | null;
  duration: number;
  saved: boolean;
}

const levelOf = (s: number): Level => (s >= 85 ? 'good' : s >= 60 ? 'fair' : 'poor');
const pause = () => new Promise((res) => setTimeout(res, 30));

export default function RatePanel(p: Props) {
  const [mode, setMode] = useState<'metronome' | 'free'>('metronome');
  const [kindPref, setKind] = usePref<'take' | 'learn'>('rosette:rateKind', 'take');
  const kind = p.learning ? kindPref : 'take';
  const [passes, setPasses] = usePref('rosette:learnPasses', 3);
  const [rest, setRest] = usePref('rosette:learnRest', true);
  const [run, setRun] = useState<Run | null>(null);
  const [marks, setMarks] = useState(0);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState('');
  const [shown, setShown] = useState<Shown | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const rec = useRef<Recorder | null>(null);
  const runRef = useRef<Run | null>(null);
  const level = useRef<HTMLSpanElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const raf = useRef(0);
  const saved = useQuery({ queryKey: ['recordings', p.pieceId], queryFn: () => listRecordings(p.pieceId) });
  const props = useRef(p);
  props.current = p;

  const ms = p.part.measures;
  const last = ms.length - 1;
  const a = p.fromBar,
    b = p.loopEnd != null && p.loopEnd >= a ? p.loopEnd : last;
  const label = a === b ? 'bar ' + ms[a].number : 'bars ' + ms[a].number + '–' + ms[b].number;
  const lat = getLatency(p.player.context, rec.current);
  const nPasses = Math.max(2, Math.min(10, Math.round(passes) || 3));

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      rec.current?.close();
      if (runRef.current) props.current.player.stop();
      props.current.onRating(null);
    },
    [],
  );
  useEffect(() => () => void (shown?.url && URL.revokeObjectURL(shown.url)), [shown]);

  // the tab shows the session's bars, or the pass you're looking at
  useEffect(() => {
    const L = shown?.learn;
    if (!L) return;
    const r = pick != null ? L.ratings[pick] : null;
    if (r?.ok) p.onRating(new Map(r.bars.map((x) => [x.idx, x.level])));
    else p.onRating(new Map(L.an.bars.map((x) => [x.idx, levelOf(x.mean)])));
  }, [shown, pick]); // eslint-disable-line react-hooks/exhaustive-deps

  // with the metronome, the take ends when playback does (the end of the bars, or Stop)
  useEffect(
    () =>
      p.player.subscribe(() => {
        const r = runRef.current;
        if (r?.mode === 'metronome' && p.player.snapshot.state === 'idle') void finish();
      }),
    [p.player], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const starting = useRef(false);
  async function start() {
    // a second tap while the first is still opening the microphone would start a second take over it
    if (busy || runRef.current || starting.current) return;
    starting.current = true;
    try {
      await begin();
    } finally {
      starting.current = false;
    }
  }
  async function begin() {
    const ctx = p.player.context;
    await ctx.resume();
    rec.current ??= new Recorder(ctx);
    try {
      await rec.current.open();
    } catch {
      setState('The microphone isn’t available: allow it for this site in the browser, then try again.');
      return;
    }
    const events = expectedEvents(p.part, ms[a].start, ms[b].start + ms[b].length);
    if (events.length < 4) return setState('Choose at least a few bars with notes.');
    const learn = kind === 'learn' ? { passes: nPasses, rest: mode === 'metronome' && rest } : null;
    const r: Run = { mode, a, b, label, bpm: p.bpm, events, began: ctx.currentTime, learn, marks: [] };
    p.player.stop();
    setShown(null);
    setPick(null);
    setMarks(0);
    p.onRating(null);
    rec.current.start();
    p.onRecording(true);
    runRef.current = r;
    setRun(r);
    const qTo = ms[b].start + ms[b].length;
    if (mode === 'metronome') void p.player.play({ ...p.request(a), rec: learn ? { qTo, passes: learn.passes, rest: learn.rest } : { qTo } });
    const tick = () => {
      const lv = rec.current?.live();
      if (lv && level.current) level.current.style.width = Math.max(0, Math.min(100, (lv.level + 60) * 1.8)) + '%';
      const secs = ctx.currentTime - r.began;
      const snap = p.player.snapshot;
      const passNo = mode === 'metronome' ? (snap.pass ?? 0) + 1 : r.marks.length + 1;
      setState(
        (learn ? `Pass ${passNo}${mode === 'metronome' ? ' of ' + learn.passes : ''} · ` : '') +
          (mode === 'metronome' && snap.countingIn ? 'Count-in · ' : '') +
          'recording ' +
          Math.floor(secs / 60) +
          ':' +
          String(Math.floor(secs % 60)).padStart(2, '0'),
      );
      raf.current = requestAnimationFrame(tick);
    };
    tick();
  }

  /** throw away the take being recorded (a slip, a string that buzzed): nothing is rated or logged.
   * `again`: start a new one straight away; `why`: the reason, for the message. */
  function discard(again: boolean, why?: string) {
    const r = runRef.current;
    if (!r || !rec.current) return;
    runRef.current = null; // first: the player stopping then doesn't finish (and rate) the take
    cancelAnimationFrame(raf.current);
    if (level.current) level.current.style.width = '0';
    rec.current.stop();
    rec.current.close();
    if (p.player.playing) p.player.stop();
    setRun(null);
    setMarks(0);
    p.onRecording(false);
    setState(again ? '' : `${r.learn ? 'Session' : 'Take'} discarded: ${why ?? 'nothing was rated or logged.'}`);
    if (again) void start();
  }
  // a take the page was hidden during (the screen turned off, another app) has gaps or stopped: it can't be rated
  const discardRef = useRef(discard);
  discardRef.current = discard;
  useEffect(() => {
    const hidden = () =>
      document.visibilityState === 'hidden' &&
      discardRef.current(false, 'the screen turned off or the app was left, so it couldn’t be rated.');
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, []);

  /** free learning: the pass just played ends here */
  function nextPass() {
    const r = runRef.current;
    if (!r?.learn || r.mode !== 'free') return;
    r.marks.push(p.player.context.currentTime);
    setMarks(r.marks.length);
  }

  async function finish() {
    const r = runRef.current;
    if (!r || !rec.current) return;
    runRef.current = null;
    cancelAnimationFrame(raf.current);
    if (level.current) level.current.style.width = '0';
    const take = rec.current.stop();
    rec.current.close();
    const timing = p.player.timing,
      clicks = p.player.clickLog ?? [];
    if (p.player.playing) p.player.stop();
    setRun(null);
    p.onRecording(false);
    setBusy(true);
    setState('Listening back…');
    await pause();
    const latency = getLatency(p.player.context, rec.current).s;
    const base: Parameters<typeof ratePiece>[2] = { mode: r.mode, latency, bars: ms.slice(r.a, r.b + 1), bpm: r.bpm, markedBpm: p.markedBpm };
    const wav = take.samples.length ? new Blob([encodeWav(take.samples, take.sr)], { type: 'audio/wav' }) : null;
    const common = {
      run: r,
      wav,
      take: { samples: take.samples, sr: take.sr },
      url: wav ? URL.createObjectURL(wav) : null,
      duration: take.samples.length / (take.sr || 1),
      saved: false,
    };
    setName('');

    if (r.learn) {
      // ----- learning mode: find each pass in the recording, rate it, then read them together -----
      const secs = common.duration;
      let windows: PassWindow[] = [];
      let clicksIn: number[] | undefined;
      if (r.mode === 'metronome' && timing?.passes && timing.passSecs) {
        const lead = (r.events[0].q - timing.start) * timing.spq; // the first note group after the bar line
        windows = metronomePassWindows(
          timing.passes.map((t) => t - take.startTime),
          timing.passSecs,
          r.learn.rest,
          secs,
        ).map((w) => ({ from: w.from + latency, to: Math.min(secs, w.to + latency), at: w.at! + lead }));
        clicksIn = clicks.map((c) => c - take.startTime);
      } else if (r.mode === 'free') windows = freePassWindows(r.marks.map((m) => m - take.startTime), secs);
      const ratings: PieceRating[] = [];
      for (let k = 0; k < windows.length; k++) {
        setState(`Listening back: pass ${k + 1} of ${windows.length}…`);
        await pause();
        try {
          const s = slicePass(take, windows[k], clicksIn);
          const opts = { ...base };
          if (r.mode === 'metronome') Object.assign(opts, { spq: timing!.spq, start: s.start, clicks: s.clicks });
          ratings.push(ratePiece(s.take, r.events, opts));
        } catch (e) {
          console.error(e);
          ratings.push({ ok: false, reason: 'silent' });
        }
      }
      setBusy(false);
      const an = analyseLearning(ratings, { mode: r.mode, bpm: r.bpm });
      setShown({ ...common, learn: { ratings, windows, an } });
      if (!windows.length) {
        setState(r.mode === 'metronome' ? 'Stopped before the end of the first pass: nothing to rate.' : 'Play the bars at least once before stopping.');
        return;
      }
      if (!an.rated) {
        setState('Too few notes were heard to rate the passes. Put the microphone closer or play a bit louder, and play the bars you chose.');
        return;
      }
      const dropped = r.mode === 'metronome' ? r.learn.passes - windows.length : 0;
      setState(dropped > 0 ? `Stopped during pass ${windows.length + 1}: ${windows.length === 1 ? 'the first pass is' : 'the first ' + windows.length + ' passes are'} rated.` : '');
      const now = Date.now();
      p.onTakes(
        ratings.flatMap((x, k) =>
          x.ok
            ? [{ t: now + k, bpm: r.mode === 'metronome' ? r.bpm : x.metrics.bpm, score: x.scores.overall, timing: x.scores.timing, notes: x.scores.notes,
                tone: x.scores.tone, withClick: r.mode === 'metronome', piece: true, bars: `${r.label} · pass ${k + 1}/${windows.length}` }] // prettier-ignore
            : [],
        ),
      );
      return;
    }

    let res: PieceRating;
    try {
      const opts = { ...base };
      if (r.mode === 'metronome' && timing) {
        opts.spq = timing.spq;
        opts.start = timing.t0 + (r.events[0].q - timing.start) * timing.spq - take.startTime;
        opts.clicks = clicks.map((c) => c - take.startTime);
      }
      res = ratePiece(take, r.events, opts);
    } catch (e) {
      console.error(e);
      res = { ok: false, reason: 'silent' };
      setState('Something went wrong while rating this take.');
    }
    setBusy(false);
    setShown({ ...common, res });
    if (!res.ok) {
      p.onRating(null);
      setState(
        res.reason === 'short'
          ? 'Choose more bars to rate.'
          : res.reason === 'quiet'
            ? 'Too few notes were heard to rate the take. Put the microphone closer or play a bit louder, and play the bars you chose.'
            : 'Nothing was heard. Check that the right microphone is allowed and that the guitar is close to it.',
      );
      return;
    }
    setState('');
    p.onRating(new Map(res.bars.map((x) => [x.idx, x.level])));
    p.onTakes([{ t: Date.now(), bpm: r.mode === 'metronome' ? r.bpm : res.metrics.bpm, score: res.scores.overall, timing: res.scores.timing, notes: res.scores.notes,
      tone: res.scores.tone, withClick: r.mode === 'metronome', piece: true, bars: r.label }]); // prettier-ignore
  }

  async function save() {
    if (!shown?.wav || shown.saved) return;
    const { run: r } = shown;
    const res = shown.res?.ok ? shown.res : null,
      L = shown.learn?.an.rated ? shown.learn : null;
    if (!res && !L) return;
    setSaving(true);
    try {
      // compressed here (Opus, ~7× smaller upload); a browser without the encoder sends the WAV, compressed on the server
      const audio = (await encodeOpus(shown.take.samples, shown.take.sr).catch(() => null)) ?? shown.wav;
      const common = { pieceId: p.pieceId, title: p.title, composer: p.composer, part: p.partName, name: name.trim(), mode: r.mode,
        barFrom: ms[r.a].number, barTo: ms[r.b].number, duration: Math.round(shown.duration) }; // prettier-ignore
      if (res)
        await saveRecording(audio, {
          ...common, bpm: r.mode === 'metronome' ? r.bpm : res.metrics.bpm, bars: r.label, scores: res.scores,
          metrics: { expected: res.expected, hit: res.metrics.hit, missed: res.metrics.missed, wrong: res.metrics.wrong, bpm: res.metrics.bpm, timingMean: res.metrics.timingMean ?? null },
          barLevels: res.bars.map((x) => [x.bar, x.level]), pointers: res.pointers.slice(0, 5),
        }); // prettier-ignore
      else if (L) {
        const an = L.an,
          ok = L.ratings.filter((x): x is Rated => x.ok);
        const tempo = r.mode === 'metronome' ? r.bpm : Math.round(ok.reduce((s, x) => s + (x.metrics.bpm || 0), 0) / ok.length) || null;
        await saveRecording(audio, {
          ...common, bpm: tempo, bars: `${r.label} · ${L.windows.length} passes`,
          scores: { ...an.average, label: scoreLabel(an.average.overall) },
          metrics: { passes: L.windows.length, rated: an.rated, first: an.first, last: an.last, best: an.best, bestPass: an.bestPass },
          barLevels: an.bars.map((x) => [x.bar, levelOf(x.mean)]),
          pointers: an.advice.slice(0, 5).map((x) => ({ sev: x.sev, title: x.title, text: x.text })),
          passes: an.passes.map((x) => (x.ok ? x.overall! : null)),
        }); // prettier-ignore
      }
      setShown({ ...shown, saved: true });
      void saved.refetch();
      toast('Saved to My recordings.');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  /** play a pass of the session from where it starts in the recording */
  const hearPass = (k: number) => {
    const w = shown?.learn?.windows[k],
      el = audio.current;
    if (!w || !el) return;
    el.currentTime = w.at ?? w.from;
    void el.play();
  };
  const canSave = !!shown?.wav && (!!shown.res?.ok || !!shown.learn?.an.rated);

  const when = (t: number) =>
    new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) +
    ' ' +
    new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

  return (
    <section className="card rp" id="ratePanel" aria-labelledby="rpH">
      <div className="rp-head">
        <h2 id="rpH">★ Record & rate</h2>
        <button className="btn sm" onClick={p.onClose} aria-label="Close Record & rate" disabled={!!run}>
          ✕
        </button>
      </div>
      {!canRecord() ? (
        <p className="muted small">
          Recording needs a browser with microphone access on a secure page (https, or this computer).
        </p>
      ) : (
        <>
          <div className="row rp-range">
            <span className="small">Bars</span>
            <BarInput ms={ms} value={a} label="From bar" disabled={!!run || busy} onCommit={(i) => !runRef.current && p.onRange(i, Math.max(i, b))} />
            <span className="small">to</span>
            <BarInput ms={ms} value={b} min={a} label="To bar" disabled={!!run || busy} onCommit={(i) => !runRef.current && p.onRange(a, i)} />
            {(a !== 0 || b !== last) && (
              <button className="btn sm" disabled={!!run || busy} onClick={() => p.onRange(0, last)}>
                Whole piece
              </button>
            )}
            {p.learning && (
              <div className="seg" role="group" aria-label="One take or learning mode">
                <button aria-pressed={kind === 'take'} disabled={!!run || busy} onClick={() => setKind('take')}>
                  One take
                </button>
                <button aria-pressed={kind === 'learn'} disabled={!!run || busy} onClick={() => setKind('learn')} title="Play the bars several times in one recording; get an analysis of the session">
                  ⟳ Learning
                </button>
              </div>
            )}
          </div>
          {kind === 'learn' && (
            <div className="row rp-learn">
              <label className="small">
                Passes
                <input
                  type="number"
                  min={2}
                  max={10}
                  value={nPasses}
                  disabled={!!run || busy || mode === 'free'}
                  aria-label="How many passes"
                  onChange={(e) => setPasses(Math.max(2, Math.min(10, +e.target.value || 3)))}
                />
              </label>
              {mode === 'metronome' && (
                <label className="small check">
                  <input type="checkbox" checked={rest} disabled={!!run || busy} onChange={(e) => setRest(e.target.checked)} />
                  A bar of count-in between passes
                </label>
              )}
            </div>
          )}
          <div className="row">
            <div className="seg" role="group" aria-label="How to record">
              <button aria-pressed={mode === 'metronome'} disabled={!!run} onClick={() => setMode('metronome')}>
                With metronome
              </button>
              <button aria-pressed={mode === 'free'} disabled={!!run} onClick={() => setMode('free')}>
                Free take
              </button>
            </div>
            <button
              className={'btn ' + (run ? 'primary' : 'rec')}
              disabled={busy}
              onClick={() => void (run ? (mode === 'metronome' ? p.player.stop() : finish()) : start())}
            >
              {run ? '■ Stop' : kind === 'learn' ? '● Start the session' : '● Start recording'}
            </button>
            {run && (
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
            {run?.learn && run.mode === 'free' && (
              <button className="btn" onClick={nextPass}>
                Next pass ⏎ <span className="muted small">({marks + 1} now)</span>
              </button>
            )}
            <span className="rt-meter">
              <span ref={level} />
            </span>
          </div>
          <p className="small rp-help">
            {kind === 'learn' ? (
              mode === 'metronome' ? (
                <>
                  Plays the click for <b>{label}</b> {nPasses} times at ♩ = {p.bpm}
                  {rest ? ', with a bar of count-in before each pass' : ', straight on'}, recording the whole session. Each pass is
                  rated, then you get an analysis: what stayed weak, what came together, and what to do next.
                </>
              ) : (
                <>
                  Play <b>{label}</b> as many times as you like at your own tempo. Press <b>Next pass</b> when you finish a
                  pass (take a breath before the next), and Stop after the last one.
                </>
              )
            ) : mode === 'metronome' ? (
              <>
                Records <b>{label}</b> at ♩ = {p.bpm} after a bar of count-in, with a click on every beat. Headphones
                keep the click out of the recording. Recording stops at the end.
              </>
            ) : (
              <>
                Play <b>{label}</b> at your own tempo, with rubato if you like, and press Stop when you finish. You’re
                rated on the notes, your rhythm against your own pulse, and how steady your tempo is.
              </>
            )}
            {mode === 'metronome' && !lat.calibrated && (
              <> Tip: calibrate once in the practice room (Record & rate → Calibrate) so timing is measured exactly.</>
            )}
          </p>
          <p className="small rt-state" role="status">
            {state}
          </p>
        </>
      )}

      {shown?.res?.ok && <PieceResult res={shown.res} run={shown.run} onPickBar={p.onPickBar} />}
      {shown?.learn && shown.learn.an.rated > 0 && (
        <LearningResult
          s={shown}
          pick={pick}
          onPick={setPick}
          onPickBar={p.onPickBar}
          onHear={hearPass}
          onFocus={(f) => {
            p.onRange(f.a, f.b);
            setPick(null);
            toast(`Bars ${ms[f.a].number}–${ms[f.b].number} chosen. Start another session to work on them.`);
          }}
        />
      )}
      {shown?.url && (
        <div className="row">
          <audio ref={audio} controls src={shown.url} aria-label={shown.learn ? 'This session' : 'This take'} />
          <a
            className="btn sm"
            href={shown.url}
            download={p.title + (shown.learn ? ' session.wav' : ' take.wav')}
            title="Exactly as recorded (uncompressed)"
          >
            Download WAV (original quality)
          </a>
        </div>
      )}
      {canSave && shown && (
        <form
          className="row rp-save"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            placeholder={shown.learn ? 'Name this session (optional), e.g. Bars 1–16, slow' : 'Name this take (optional), e.g. Slow run-through'}
            aria-label="Name for this recording"
            disabled={shown.saved}
          />
          <button className="btn primary sm" disabled={saving || shown.saved}>
            {shown.saved ? 'Saved ✓' : saving ? 'Saving…' : shown.learn ? 'Save the session' : 'Save recording'}
          </button>
          <span className="muted small rp-format">
            Saved as Opus, 96 kbps: sounds the same, about 7× smaller. For the uncompressed original, download the WAV
            before you leave.
          </span>
        </form>
      )}
      {(shown?.res?.ok || !!shown?.learn?.an.rated) && (
        <p className="muted small">
          The microphone hears when each note group starts and its main pitch; inner notes of chords aren’t checked one
          by one. Pieces read from PDFs may have bars marked ⚠ that differ from the printed music.
        </p>
      )}

      {!!saved.data?.length && (
        <details className="rp-saved">
          <summary>Your saved recordings of this piece ({saved.data.length})</summary>
          {saved.data.slice(0, 5).map((x) => (
            <div key={x.id} className="rp-rec">
              <span
                className={
                  'rp-badge ' +
                  ((x.scores?.overall ?? 0) >= 85 ? 'good' : (x.scores?.overall ?? 0) >= 65 ? 'fair' : 'poor')
                }
              >
                {x.scores?.overall ?? '–'}
              </span>
              <span className="rp-nm">
                {x.name || when(x.created)}
                <small className="muted">
                  {[x.name && when(x.created), x.mode === 'metronome' ? '♩ = ' + x.bpm : 'free', x.bars]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </span>
              <audio controls preload="none" src={recordingAudioUrl(x.id)} />
            </div>
          ))}
          <Link to={`/recordings?piece=${encodeURIComponent(p.pieceId)}`} className="small">
            {saved.data.length > 1 ? `All ${saved.data.length} recordings of this piece` : 'See it in My recordings'} →
          </Link>
        </details>
      )}
    </section>
  );
}

const TREND = {
  improving: 'Improving',
  steady: 'Steady',
  declining: 'Falling off',
  uneven: 'Up and down',
};

function LearningResult(x: {
  s: Shown;
  pick: number | null;
  onPick(k: number | null): void;
  onPickBar(idx: number): void;
  onHear(k: number): void;
  onFocus(f: { a: number; b: number }): void;
}) {
  const { an, ratings } = x.s.learn!;
  const metro = an.mode === 'metronome';
  const picked = x.pick != null ? ratings[x.pick] : null;
  const cls = (v: number) => (v >= 85 ? 'good' : v >= 65 ? 'fair' : 'poor');
  return (
    <div className="rt-result lr">
      <div className="lr-tiles">
        <div className={'rt-score ' + cls(an.average.overall)}>
          <b>{an.average.overall}</b>
          <span>{scoreLabel(an.average.overall)}</span>
        </div>
        <div className="lr-tile">
          <span className="muted small">First → last pass</span>
          <b className="mono">
            {an.first} → {an.last}
          </b>
          <span className="small">{TREND[an.trend]}</span>
        </div>
        <div className="lr-tile">
          <span className="muted small">Best</span>
          <b className="mono">{an.best}</b>
          <span className="small">pass {an.bestPass}</span>
        </div>
        <div className="lr-tile">
          <span className="muted small">Passes rated</span>
          <b className="mono">
            {an.rated} / {an.passes.length}
          </b>
          <span className="small">{x.s.run.label}{metro ? ` · ♩ = ${x.s.run.bpm}` : ''}</span>
        </div>
      </div>

      <h3 className="lr-h">What to do next</h3>
      <ul className="pointers">
        {an.advice.map((a) => (
          <li key={a.title} className={'s' + a.sev}>
            <b>{a.title}</b>
            {a.text}
          </li>
        ))}
      </ul>
      {an.focus && (
        <div className="row">
          <button className="btn sm primary" onClick={() => x.onFocus(an.focus!)}>
            Work on bars {an.bars.find((b) => b.idx === an.focus!.a)?.bar}–{an.bars.find((b) => b.idx === an.focus!.b)?.bar} next
          </button>
          <span className="muted small">the weakest stretch, with a bar either side</span>
        </div>
      )}

      <h3 className="lr-h">Every pass</h3>
      <div className="lr-scroll">
        <table className="lr-table small">
          <thead>
            <tr>
              <th scope="col">Pass</th>
              <th scope="col">Overall</th>
              <th scope="col">Notes</th>
              <th scope="col">{metro ? 'Timing' : 'Rhythm'}</th>
              <th scope="col">Tone</th>
              <th scope="col">{metro ? 'vs click' : 'Tempo'}</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {an.passes.map((ps, k) => (
              <tr key={ps.pass} aria-selected={x.pick === k} className={x.pick === k ? 'on' : ''}>
                <th scope="row">{ps.pass}</th>
                {ps.ok ? (
                  <>
                    <td>
                      <span className={'rp-badge sm ' + cls(ps.overall!)}>{ps.overall}</span>
                    </td>
                    <td className="mono">{ps.notes}</td>
                    <td className="mono">{ps.timing}</td>
                    <td className="mono">{ps.tone}</td>
                    <td className="mono">
                      {metro
                        ? ps.timingMean != null
                          ? `${ps.timingMean > 0 ? '+' : ''}${ps.timingMean} ms`
                          : '–'
                        : ps.bpm
                          ? `♩ ≈ ${ps.bpm}`
                          : '–'}
                    </td>
                  </>
                ) : (
                  <td colSpan={5} className="muted">
                    not rated: {ps.reason}
                  </td>
                )}
                <td className="lr-acts">
                  <button className="btn sm" onClick={() => x.onHear(k)} aria-label={`Hear pass ${ps.pass}`}>
                    ▶
                  </button>
                  {ps.ok && (
                    <button className="btn sm" aria-pressed={x.pick === k} onClick={() => x.onPick(x.pick === k ? null : k)}>
                      {x.pick === k ? 'Hide' : 'Details'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="lr-h">Bar by bar, pass by pass</h3>
      <div className="lr-scroll">
        <table className="lr-grid" aria-label="Each bar in each pass">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Pass</span>
              </th>
              {an.bars.map((b) => (
                <th key={b.idx} scope="col">
                  <button className={'lr-bar k-' + b.kind} onClick={() => x.onPickBar(b.idx)} title={`Bar ${b.bar}: practise from here`}>
                    {b.bar}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {an.passes.map((ps, k) => (
              <tr key={ps.pass}>
                <th scope="row" className="small">
                  {ps.pass}
                </th>
                {an.bars.map((b) => {
                  const lv = b.levels[k],
                    sc = b.scores[k];
                  return (
                    <td key={b.idx} className={lv ? 'rate-' + lv : 'lr-none'} title={lv ? `Pass ${ps.pass}, bar ${b.bar}: ${sc}` : `Pass ${ps.pass}: not rated`}>
                      <span className="sr-only">{lv ?? 'not rated'}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="rp-legend small muted">
        <span>
          <i className="rate-good" />
          good
        </span>
        <span>
          <i className="rate-fair" />
          check
        </span>
        <span>
          <i className="rate-poor" />
          work on it
        </span>
        <span>Underlined bar numbers stayed weak. Tap one to practise from it.</span>
      </p>
      {an.trouble.length > 0 && (
        <ul className="lr-detail small">
          {an.bars
            .filter((b) => b.kind === 'trouble')
            .map((b) => (
              <li key={b.idx}>
                <b>Bar {b.bar}</b>: average {b.mean}
                {b.missed ? ` · ${b.missed} not heard` : ''}
                {b.wrong ? ` · different notes: ${b.wrongNotes.join(', ')}` : ''}
                {b.devMs != null && Math.abs(b.devMs) >= 30 ? ` · ${b.devMs > 0 ? 'late' : 'early'} ${Math.abs(b.devMs)} ms` : ''}
              </li>
            ))}
        </ul>
      )}
      {an.recurring.length > 0 && (
        <>
          <h3 className="lr-h">Came up in more than one pass</h3>
          <ul className="lr-detail small">
            {an.recurring.slice(0, 5).map((r) => (
              <li key={r.title}>
                <b>{r.title}</b> ({r.count} passes){r.text ? `: ${r.text}` : ''}
              </li>
            ))}
          </ul>
        </>
      )}

      {picked?.ok && (
        <div className="lr-pass">
          <h3 className="lr-h">Pass {x.pick! + 1}</h3>
          <PieceResult res={picked} run={x.s.run} onPickBar={x.onPickBar} />
        </div>
      )}
    </div>
  );
}

function PieceResult({ res, run, onPickBar }: { res: Rated; run: Run; onPickBar(idx: number): void }) {
  const S = res.scores,
    M = res.metrics,
    metro = run.mode === 'metronome';
  const facts = [
    `${M.hit} of ${res.expected} note groups right` +
      (M.near ? `, ${M.near} nearly (octave)` : '') +
      (M.missed ? `, ${M.missed} not heard` : '') +
      (M.wrong ? `, ${M.wrong} different` : ''),
    metro
      ? `timing ${M.timingMean > 0 ? '+' : ''}${M.timingMean} ms on average (± ${M.timingSd})`
      : `your tempo ♩ ≈ ${M.bpm} (${M.bpmLow}–${M.bpmHigh})`,
  ];
  const subs: [string, number][] = [
    ['Notes', S.notes],
    [metro ? 'Timing' : 'Rhythm & tempo', S.timing],
    ['Tone', S.tone],
  ];
  return (
    <div className="rt-result">
      <div className="rt-top">
        <div className={'rt-score ' + (S.overall >= 85 ? 'good' : S.overall >= 65 ? 'fair' : 'poor')}>
          <b>{S.overall}</b>
          <span>{S.label}</span>
        </div>
        <div className="rt-subs">
          {subs.map(([k, v]) => (
            <div key={k} className="rt-sub">
              <span>{k}</span>
              <span className="rt-bar">
                <i style={{ width: v + '%' }} />
              </span>
              <span className="mono">{v}</span>
            </div>
          ))}
        </div>
      </div>
      <p className="small rp-facts">
        {[run.label, metro ? `with metronome at ♩ = ${run.bpm}` : 'free take', ...facts].join(' · ')}
      </p>
      <div className="rp-strip" role="list" aria-label="Bar by bar">
        {res.bars.map((x) => (
          <button
            key={x.idx}
            role="listitem"
            className={'rate-' + x.level}
            onClick={() => onPickBar(x.idx)}
            title={
              `Bar ${x.bar}: ${x.hit}/${x.n} right` +
              (x.missed ? `, ${x.missed} not heard` : '') +
              (x.wrong ? `, ${x.wrong} different` : '') +
              (metro ? `, ${x.devMs > 0 ? '+' : ''}${x.devMs} ms` : x.bpm ? `, ♩ ≈ ${x.bpm}` : '')
            }
          >
            {x.bar}
          </button>
        ))}
      </div>
      <p className="rp-legend small muted">
        <span>
          <i className="rate-good" />
          good
        </span>
        <span>
          <i className="rate-fair" />
          check
        </span>
        <span>
          <i className="rate-poor" />
          work on it
        </span>
        <span>Tap a bar to practise from it.</span>
      </p>
      <ul className="pointers">
        {res.pointers.map((x) => (
          <li key={x.title} className={'s' + x.sev}>
            <b>{x.title}</b>
            {x.text}
          </li>
        ))}
      </ul>
    </div>
  );
}
