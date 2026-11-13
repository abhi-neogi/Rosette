// Playing a piece: shapes the notes (packages/core), schedules them all on the Web Audio clock, and reports
// the current score position for the cursor.
//
// Web Audio schedules sound ahead of time on its own clock, so playback stays exact even when the page is
// busy. The cursor reads that clock on every animation frame; nothing waits on timers.

import { EXPRESSION, shapeNotes, timeWarp, type ExpressionName, type Part, type Placement } from '@rosette/core';

import { guitarVoice } from './voice';

export type PlayState = 'idle' | 'loading' | 'playing';

export interface PlayRequest {
  /** every part to play (the shown one louder) */
  parts: Part[];
  current: Part;
  assign: Map<string, Placement>;
  fromBar: number;
  bpm: number;
  expression: ExpressionName;
  capo?: number;
}

type Listener = () => void;

export class Player {
  private actx: AudioContext | null = null;
  private sources: AudioScheduledSourceNode[] = [];
  private raf = 0;
  private run = 0; // increases on every play/stop, so a slow load can't start an old request
  private listeners = new Set<Listener>();
  private posListeners = new Set<(q: number | null) => void>();
  state: PlayState = 'idle';
  /** the bar playing now (index), for the controls */
  bar: number | null = null;
  /** what the controls show; a new object on every change (React compares snapshots by identity) */
  snapshot: { state: PlayState; bar: number | null } = { state: 'idle', bar: null };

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

  private set(state: PlayState) {
    this.state = state;
    this.changed();
  }
  private changed() {
    this.snapshot = { state: this.state, bar: this.bar };
    this.listeners.forEach((f) => f());
  }

  /** Must be called from a click or tap: browsers (iOS especially) only allow sound to start after one. */
  async play(o: PlayRequest) {
    this.stop();
    const run = ++this.run;
    this.actx ??= new AudioContext({ latencyHint: 'interactive' });
    void this.actx.resume();
    const actx = this.actx;
    const voice = guitarVoice(actx);
    this.set('loading');
    await voice.load(o.parts.flatMap((p) => p.notes.filter((n) => !n.deleted).map((n) => n.midi)));
    if (run !== this.run) return;

    const ms = o.current.measures;
    const X = EXPRESSION[o.expression];
    const spq = 60 / o.bpm;
    const all = shapeNotes(o.parts, ms, X, { current: o.current, assign: o.assign, capo: o.capo });
    const W = timeWarp(o.parts, ms, spq, X, o.expression === 'plain');
    voice.setRoom(X.room);
    const start = ms[Math.max(0, Math.min(ms.length - 1, o.fromBar))].start;
    const playing = all.filter((n) => n.end > start + 1e-6);
    if (!playing.length) return this.stop();
    const endQ = Math.max(...playing.map((n) => n.end));
    const t0 = actx.currentTime + 0.15;
    const at = (q: number) => t0 + W.secs(q) - W.secs(start);
    for (const n of playing) {
      // a note already ringing at the start bar (a tie, a held bass) comes in at the bar line, without its pluck shape
      const ns = Math.max(n.start, start),
        struck = ns === n.start;
      const ts = Math.max(t0, at(ns) + (struck ? n.roll + n.jitter : 0));
      const src = voice.note({
        t: ts,
        end: Math.max(ts + 0.04, at(n.end)),
        midi: n.midi,
        vel: n.vel,
        string: n.string,
        fret: n.fret,
        legato: n.legato && struck,
        release: n.final ? 0.9 : 0.12,
        pan: n.string != null ? (n.string - 2.5) * -0.05 : 0,
      });
      this.sources.push(src);
    }
    this.set('playing');
    const total = W.secs(endQ) - W.secs(start);
    const tick = () => {
      if (run !== this.run) return;
      const e = actx.currentTime - t0;
      if (e > total + 0.2 * spq) return this.stop();
      const q = e < 0 ? start : W.quarters(W.secs(start) + e);
      const bar = ms.findLastIndex((m) => m.start <= q + 1e-6);
      if (bar !== this.bar) {
        this.bar = bar;
        this.changed();
      }
      this.posListeners.forEach((f) => f(q));
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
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
    this.bar = null;
    this.posListeners.forEach((f) => f(null));
    if (this.state !== 'idle') this.set('idle');
    else if (this.snapshot.bar !== null) this.changed();
  }
}
