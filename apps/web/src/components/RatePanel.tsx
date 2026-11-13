// Record & rate a piece (special feature "Rate pieces"): play the chosen bars with the metronome or freely, and
// see notes, timing and tone against the score, bar by bar. Takes can be saved to My recordings.
// Loaded only for accounts with the feature (a separate file, not part of the main download).

import {
  encodeWav,
  expectedEvents,
  ratePiece,
  type Part,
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
import { toast } from './Toaster';
import './RecordTake.css';
import './RatePanel.css';

type Level = 'good' | 'fair' | 'poor';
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
  onRating(levels: Map<number, Level> | null): void;
  onPickBar(idx: number): void;
  onTake(t: Take): void;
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
}
interface Shown {
  res: PieceRating;
  run: Run;
  wav: Blob | null;
  /** the take's samples, compressed when it's saved */
  take: { samples: Float32Array; sr: number };
  url: string | null;
  duration: number;
  saved: boolean;
}

export default function RatePanel(p: Props) {
  const [mode, setMode] = useState<'metronome' | 'free'>('metronome');
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState('');
  const [shown, setShown] = useState<Shown | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const rec = useRef<Recorder | null>(null);
  const runRef = useRef<Run | null>(null);
  const level = useRef<HTMLSpanElement>(null);
  const raf = useRef(0);
  const saved = useQuery({ queryKey: ['recordings', p.pieceId], queryFn: () => listRecordings(p.pieceId) });
  const props = useRef(p);
  props.current = p;

  const ms = p.part.measures;
  const a = p.fromBar,
    b = p.loopEnd != null && p.loopEnd >= a ? p.loopEnd : ms.length - 1;
  const label = a === b ? 'bar ' + ms[a].number : 'bars ' + ms[a].number + '–' + ms[b].number;
  const lat = getLatency(p.player.context, rec.current);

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

  // with the metronome, the take ends when playback does (the end of the bars, or Stop)
  useEffect(
    () =>
      p.player.subscribe(() => {
        const r = runRef.current;
        if (r?.mode === 'metronome' && p.player.snapshot.state === 'idle') void finish();
      }),
    [p.player], // eslint-disable-line react-hooks/exhaustive-deps
  );

  async function start() {
    if (busy || runRef.current) return;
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
    const r: Run = { mode, a, b, label, bpm: p.bpm, events, began: ctx.currentTime };
    p.player.stop();
    setShown(null);
    p.onRating(null);
    rec.current.start();
    p.onRecording(true);
    runRef.current = r;
    setRun(r);
    if (mode === 'metronome') void p.player.play({ ...p.request(a), rec: { qTo: ms[b].start + ms[b].length } });
    else setState('Recording… play when you’re ready, then press Stop.');
    const tick = () => {
      const lv = rec.current?.live();
      if (lv && level.current) level.current.style.width = Math.max(0, Math.min(100, (lv.level + 60) * 1.8)) + '%';
      const secs = ctx.currentTime - r.began;
      setState(
        (mode === 'metronome' && p.player.snapshot.countingIn ? 'Count-in · ' : '') +
          'recording ' +
          Math.floor(secs / 60) +
          ':' +
          String(Math.floor(secs % 60)).padStart(2, '0'),
      );
      raf.current = requestAnimationFrame(tick);
    };
    tick();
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
    await new Promise((res) => setTimeout(res, 40));
    let res: PieceRating;
    try {
      const opts: Parameters<typeof ratePiece>[2] = {
        mode: r.mode,
        latency: getLatency(p.player.context, rec.current).s,
        bars: ms.slice(r.a, r.b + 1),
        bpm: r.bpm,
        markedBpm: p.markedBpm,
      };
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
    const wav = take.samples.length ? new Blob([encodeWav(take.samples, take.sr)], { type: 'audio/wav' }) : null;
    setShown({
      res,
      run: r,
      wav,
      take: { samples: take.samples, sr: take.sr },
      url: wav ? URL.createObjectURL(wav) : null,
      duration: take.samples.length / (take.sr || 1),
      saved: false,
    });
    setName('');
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
    p.onTake({ t: Date.now(), bpm: r.mode === 'metronome' ? r.bpm : res.metrics.bpm, score: res.scores.overall, timing: res.scores.timing, notes: res.scores.notes,
      tone: res.scores.tone, withClick: r.mode === 'metronome', piece: true, bars: r.label }); // prettier-ignore
  }

  async function save() {
    if (!shown?.wav || !shown.res.ok || shown.saved) return;
    const { res, run: r } = shown;
    setSaving(true);
    try {
      // compressed here (Opus, ~7× smaller upload); a browser without the encoder sends the WAV, compressed on the server
      const audio = (await encodeOpus(shown.take.samples, shown.take.sr).catch(() => null)) ?? shown.wav;
      await saveRecording(audio, {
        pieceId: p.pieceId, title: p.title, composer: p.composer, part: p.partName, name: name.trim(), mode: r.mode,
        bpm: r.mode === 'metronome' ? r.bpm : res.metrics.bpm, bars: r.label, barFrom: ms[r.a].number, barTo: ms[r.b].number,
        scores: res.scores, metrics: { expected: res.expected, hit: res.metrics.hit, missed: res.metrics.missed, wrong: res.metrics.wrong, bpm: res.metrics.bpm, timingMean: res.metrics.timingMean ?? null },
        barLevels: res.bars.map((x) => [x.bar, x.level]), pointers: res.pointers.slice(0, 5), duration: Math.round(shown.duration),
      }); // prettier-ignore
      setShown({ ...shown, saved: true });
      void saved.refetch();
      toast('Saved to My recordings.');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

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
              {run ? '■ Stop' : '● Start recording'}
            </button>
            <span className="rt-meter">
              <span ref={level} />
            </span>
          </div>
          <p className="small rp-help">
            {mode === 'metronome' ? (
              <>
                Records <b>{label}</b> at ♩ = {p.bpm} after a bar of count-in, with a click on every beat. Headphones
                keep the click out of the recording. Recording stops at the end.
                {!lat.calibrated && (
                  <>
                    {' '}
                    Tip: calibrate once in the practice room (Record & rate → Calibrate) so timing is measured exactly.
                  </>
                )}
              </>
            ) : (
              <>
                Play <b>{label}</b> at your own tempo, with rubato if you like, and press Stop when you finish. You’re
                rated on the notes, your rhythm against your own pulse, and how steady your tempo is.
              </>
            )}{' '}
            <span className="muted">Choose the bars with the bar numbers (play from) and the loop.</span>
          </p>
          <p className="small rt-state" role="status">
            {state}
          </p>
        </>
      )}

      {shown?.res.ok && <PieceResult s={shown} onPickBar={p.onPickBar} />}
      {shown?.url && (
        <div className="row">
          <audio controls src={shown.url} aria-label="This take" />
          <a
            className="btn sm"
            href={shown.url}
            download={p.title + ' take.wav'}
            title="The take exactly as recorded (uncompressed)"
          >
            Download WAV (original quality)
          </a>
        </div>
      )}
      {shown?.res.ok && shown.wav && (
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
            placeholder="Name this take (optional), e.g. Slow run-through"
            aria-label="Name for this recording"
            disabled={shown.saved}
          />
          <button className="btn primary sm" disabled={saving || shown.saved}>
            {shown.saved ? 'Saved ✓' : saving ? 'Saving…' : 'Save recording'}
          </button>
          <span className="muted small rp-format">
            Saved as Opus, 96 kbps: sounds the same, about 7× smaller. For the uncompressed original, download the WAV
            before you leave.
          </span>
        </form>
      )}
      {shown?.res.ok && (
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

function PieceResult({ s, onPickBar }: { s: Shown; onPickBar(idx: number): void }) {
  const res = s.res as Extract<PieceRating, { ok: true }>;
  const S = res.scores,
    M = res.metrics,
    metro = s.run.mode === 'metronome';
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
        {[s.run.label, metro ? `with metronome at ♩ = ${s.run.bpm}` : 'free take', ...facts].join(' · ')}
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
