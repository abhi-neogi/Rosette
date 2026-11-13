// Playing a piece: shapes the notes (packages/core), schedules them on the Web Audio clock, and reports the
// current score position for the cursor. Optional one-bar count-in, and looping a range of bars.
//
// Web Audio schedules sound ahead of time on its own clock, so playback stays exact even when the page is
// busy. The cursor reads that clock on every animation frame. Loop passes are queued a moment before they're
// due, so the repeat is seamless and a long practice loop never piles up thousands of sounds.

import { EXPRESSION, shapeNotes, timeWarp, type ExpressionName, type Measure, type Part, type Placement } from '@rosette/core';

import { guitarVoice } from './voice';

export type PlayState = 'idle' | 'loading' | 'playing';

export interface PlayRequest {
  /** every part to play (the shown one louder) */
  parts: Part[];
  current: Part;
  assign: Map<string, Placement>;
  fromBar: number;
  /** repeat bars [a..b] (indexes) until stopped */
  loop?: { a: number; b: number } | null;
  countIn?: boolean;
  bpm: number;
  expression: ExpressionName;
  capo?: number;
  /** the simple plucked-string synth instead of the recorded guitar */
  synth?: boolean;
  /** practising: strict time, no rolled chords, and a click on every beat */
  practice?: boolean;
  /** in practice: the notes, the click only, or both (notes a little softer) */
  practiceSound?: 'notes' | 'click' | 'both';
  /** recording a take to rate: the click only (the notes would get into the microphone), in strict time,
   * once through to quarter `qTo`, no loop */
  rec?: { qTo: number };
  /** the music reached its end (not called when stopped) */
  onFinished?(): void;
}

/** When a run started: the audio time `t0` of score position `start` (quarters), at `spq` seconds per quarter. */
export interface RunTiming {
  t0: number;
  start: number;
  spq: number;
}

export interface PlayerSnapshot {
  state: PlayState;
  /** the bar playing now (index) */
  bar: number | null;
  countingIn: boolean;
  practice: boolean;
}

type Listener = () => void;
const beatOf = (m: Measure) => (m.beatType === 8 && m.beats % 3 === 0 ? 1.5 : 4 / m.beatType);

export class Player {
  private actx: AudioContext | null = null;
  private sources: AudioScheduledSourceNode[] = [];
  private raf = 0;
  private run = 0; // increases on every play/stop, so a slow load can't start an old request
  private listeners = new Set<Listener>();
  private posListeners = new Set<(q: number | null) => void>();
  private last: PlayRequest | null = null;
  private posAt: ((e: number) => number) | null = null;
  private t0 = 0;
  private startBar = 0;
  /** while recording: the audio time of every click, and the run's timing */
  clickLog: number[] | null = null;
  timing: RunTiming | null = null;
  snapshot: PlayerSnapshot = { state: 'idle', bar: null, countingIn: false, practice: false };

  /** For React's useSyncExternalStore. */
  subscribe = (fn: Listener) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getSnapshot = () => this.snapshot;
  /** Called with the score position (quarters) on every frame while playing, and null when it stops. */
  onPosition(fn: (q: number | null) => void) {
    this.posListeners.add(fn);
    return () => void this.posListeners.delete(fn);
  }
  get playing() {
    return this.snapshot.state !== 'idle';
  }

  private update(p: Partial<PlayerSnapshot>) {
    const next = { ...this.snapshot, ...p };
    const a = this.snapshot;
    if (next.state === a.state && next.bar === a.bar && next.countingIn === a.countingIn && next.practice === a.practice) return;
    this.snapshot = next;
    this.listeners.forEach((f) => f());
  }

  /** The bar playing now, or the one it started from during the count-in. */
  currentBar(): number | null {
    if (!this.playing || !this.last) return null;
    return this.snapshot.bar ?? this.startBar;
  }

  /** Play again from another bar with the same settings (seek, loop changes). No count-in. */
  restart(fromBar: number, changes: Partial<PlayRequest> = {}) {
    if (!this.last) return;
    void this.play({ ...this.last, ...changes, fromBar, countIn: changes.countIn ?? false });
  }

  /** Must be called from a click or tap: browsers (iOS especially) only allow sound to start after one. */
  async play(o: PlayRequest) {
    this.stop();
    const run = ++this.run;
    this.last = o;
    this.actx ??= new AudioContext({ latencyHint: 'interactive' });
    void this.actx.resume();
    const actx = this.actx;
    const voice = guitarVoice(actx);
    this.update({ state: 'loading', practice: !!o.practice });
    if (o.rec) o = { ...o, practice: true, practiceSound: 'click', loop: null, countIn: true };
    const sound = o.practice ? (o.practiceSound ?? 'both') : 'notes';
    this.clickLog = o.rec ? [] : null;
    if (!o.synth && sound !== 'click') await voice.load(o.parts.flatMap((p) => p.notes.filter((n) => !n.deleted).map((n) => n.midi)));
    if (run !== this.run) return;

    const ms = o.current.measures;
    const X = EXPRESSION[o.expression];
    const spq = 60 / o.bpm;
    const all = shapeNotes(o.parts, ms, X, { current: o.current, assign: o.assign, capo: o.capo, practice: o.practice });
    const W = timeWarp(o.parts, ms, spq, X, o.expression === 'plain' || !!o.practice);
    const quiet = sound === 'both' ? 0.75 : 1;
    voice.setRoom(X.room);
    const lp = o.loop || null;
    let mi = Math.max(0, Math.min(ms.length - 1, o.fromBar));
    if (lp && (mi < lp.a || mi > lp.b)) mi = lp.a;
    this.startBar = mi;
    const M = ms[mi],
      start = M.start;
    const loopA = lp ? ms[lp.a].start : 0,
      loopB = lp ? ms[lp.b].start + ms[lp.b].length : 0;
    const endT = o.rec ? o.rec.qTo : lp ? loopB : Math.max(...all.filter((n) => n.end > start + 1e-6).map((n) => n.end), start);
    if (!all.some((n) => n.end > start + 1e-6 && n.start < endT - 1e-6)) return this.stop();

    // optional count-in. A pickup bar (shorter than the time signature, before the first full bar) comes in
    // on its own beat: in 4/4 with a one-beat pickup the count is 1 2 3 and the pickup is beat 4.
    const beatQ = beatOf(M),
      full = (M.beats * 4) / M.beatType;
    const pickup = mi === 0 && M.length < full - 1e-6;
    let lead = o.countIn ? (pickup ? full - M.length : M.length) : 0; // quarters of counting before the music
    if (o.countIn && pickup && lead < 2 * beatQ - 1e-6) lead += full; // too short to feel the pulse: one more bar
    const tClick = actx.currentTime + 0.15;
    for (let b = 0; b * beatQ < lead - 1e-6; b++) {
      const toDownbeat = lead + (pickup ? M.length : 0) - b * beatQ; // the count's bar lines fall where the music's do
      this.click(actx, tClick + b * beatQ * spq, Math.abs(toDownbeat / full - Math.round(toDownbeat / full)) < 1e-6);
    }
    const t0 = (this.t0 = tClick + lead * spq);
    this.timing = { t0, start, spq };

    // play the music from quarter `from` to `to`, starting at audio time `at`
    const span = (from: number, to: number, at: number) => {
      if (sound !== 'click') for (const n of all) {
        if (n.end <= from + 1e-6 || n.start >= to - 1e-6) continue;
        // notes already ringing at the start (ties, held basses) come in at the bar line; in a loop they stop at its end
        const ns = Math.max(n.start, from),
          ne = lp ? Math.min(n.end, to) : n.end;
        const struck = ns === n.start;
        const ts = Math.max(at, at + W.secs(ns) - W.secs(from) + (struck ? n.roll + n.jitter : 0));
        const te = at + W.secs(ne) - W.secs(from);
        this.sources.push(
          voice.note({
            t: ts,
            end: Math.max(ts + 0.04, te),
            midi: n.midi,
            vel: n.vel * quiet,
            string: n.string,
            fret: n.fret,
            legato: n.legato && struck,
            simple: o.synth,
            release: n.final && !lp ? 0.9 : 0.12,
            pan: n.string != null ? (n.string - 2.5) * -0.05 : 0,
          }),
        );
      }
      // practice: a click on every beat (accented on the first). A pickup bar holds the last beats of a bar,
      // so its clicks fall on those beats, with no first-beat accent.
      if (o.practice && sound !== 'notes') {
        for (let k = Math.max(0, ms.findLastIndex((m) => m.start <= from + 1e-6)); k < ms.length && ms[k].start < to - 1e-6; k++) {
          const m = ms[k],
            bq = beatOf(m),
            whole = (m.beats * 4) / m.beatType;
          const shift = k === 0 && m.length < whole - 1e-6 ? whole - m.length : 0;
          const nb = Math.max(1, Math.round((shift ? whole : m.length) / bq));
          for (let b = 0; b < nb; b++) {
            const q = m.start + b * bq - shift;
            if (q < m.start - 1e-6) continue;
            if (q >= from - 1e-6 && q < to - 1e-6) this.click(actx, at + W.secs(q) - W.secs(from), b === 0, 0.7);
          }
        }
      }
    };
    span(start, endT, t0);
    const first = W.secs(endT) - W.secs(start),
      L = lp ? W.secs(loopB) - W.secs(loopA) : 0; // seconds
    let nextPass = 1;
    const passAt = (k: number) => t0 + first + (k - 1) * L;
    const queuePasses = () => {
      if (!lp) return;
      while (passAt(nextPass) < actx.currentTime + 1.5) {
        span(loopA, loopB, passAt(nextPass));
        nextPass++;
        const now = actx.currentTime;
        this.sources = this.sources.filter((x) => (x as { endsAt?: number }).endsAt == null || (x as { endsAt?: number }).endsAt! > now);
      }
    };
    queuePasses();

    // elapsed seconds -> position in the score (follows rit. and fermatas; wraps around in a loop)
    const posAt = (this.posAt = (e: number) =>
      !lp || e < first ? W.quarters(W.secs(start) + e) : W.quarters(W.secs(loopA) + ((e - first) % L)));
    this.update({ state: 'playing', countingIn: lead > 0 });
    const tick = () => {
      if (run !== this.run) return;
      queuePasses();
      const e = actx.currentTime - t0;
      if (!lp && e > first + 0.2 * spq) {
        this.stop();
        o.onFinished?.();
        return;
      }
      if (e < 0) {
        this.update({ countingIn: true, bar: null });
      } else {
        const q = posAt(e);
        this.update({ countingIn: false, bar: ms.findLastIndex((m) => m.start <= q + 1e-6) });
        this.posListeners.forEach((f) => f(q));
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** Where playback is now (quarters), or null. */
  position(): number | null {
    if (!this.actx || !this.posAt || !this.playing) return null;
    const e = this.actx.currentTime - this.t0;
    return e < 0 ? null : this.posAt(e);
  }

  private click(actx: AudioContext, t: number, accent: boolean, level = 1) {
    this.clickLog?.push(t);
    const o = actx.createOscillator(),
      g = actx.createGain();
    o.type = 'square';
    o.frequency.value = accent ? 1600 : 1100;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12 * level, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g).connect(actx.destination);
    o.start(t);
    o.stop(t + 0.07);
    this.sources.push(o);
  }

  /** Move the cursor from elsewhere (a video following the score); null hides it. Ignored while playing. */
  showPosition(q: number | null) {
    if (!this.playing) this.posListeners.forEach((f) => f(q));
  }

  /** The audio clock (for recording against it). */
  get context(): AudioContext {
    this.actx ??= new AudioContext({ latencyHint: 'interactive' });
    return this.actx;
  }

  stop() {
    this.run++;
    cancelAnimationFrame(this.raf);
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.sources = [];
    this.posAt = null;
    this.posListeners.forEach((f) => f(null));
    this.update({ state: 'idle', bar: null, countingIn: false, practice: false });
  }
}
