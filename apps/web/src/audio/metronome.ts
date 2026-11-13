// Metronome: clicks scheduled a little ahead on the Web Audio clock (a "lookahead scheduler"), so the beat is
// exact even when the page is busy. A timer wakes up every 25 ms and queues any click due in the next 120 ms.
// The musical rules (rhythms, accents, speed trainer) come from packages/core.

import {
  ACCENT,
  DEFAULT_TRAINER,
  MUTE,
  RHYTHMS,
  defaultPattern,
  trainerNext,
  type BeatState,
  type RhythmName,
  type Trainer,
} from '@rosette/core';

export type ClickSound = 'wood' | 'beep';

export interface Tick {
  /** audio-clock time of the click */
  time: number;
  beat: number;
  /** which subdivision of the beat (0 = the beat itself) */
  sub: number;
  subs: number;
  bar: number;
  counting: boolean;
  state: BeatState;
  beatDur: number;
}
export type MetronomeEvent =
  | { type: 'start'; time: number; firstDownbeat: number }
  | { type: 'stop' }
  | { type: 'tempo'; bpm: number; time: number }
  | ({ type: 'tick' } & Tick);

export class Metronome {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  bpm = 80;
  beats = 4;
  unit = 4;
  rhythm: RhythmName = '1';
  pattern: BeatState[] = defaultPattern(4, 4);
  volume = 0.8;
  subVolume = 0.45;
  sound: ClickSound = 'wood';
  countInBars = 1;
  trainer: Trainer = { ...DEFAULT_TRAINER };
  running = false;
  private listeners = new Set<(e: MetronomeEvent) => void>();
  private timer = 0;
  private nextBeatTime = 0;
  private beatIndex = 0;
  private countInBeats = 0;
  private trainerBars = 0;
  private noise: AudioBuffer | null = null;
  private readonly lookahead = 0.12;

  async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    return this.ctx;
  }

  on(fn: (e: MetronomeEvent) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private emit(e: MetronomeEvent) {
    this.listeners.forEach((f) => f(e));
  }
  get beatDur() {
    return 60 / this.bpm;
  }
  get positions(): readonly number[] {
    return (RHYTHMS[this.rhythm] || RHYTHMS['1']).pos;
  }

  /** Change the beats per bar; a new length gets the default accents. */
  setBeats(n: number) {
    n = Math.max(1, Math.min(16, Math.round(n)));
    if (n !== this.beats || this.pattern.length !== n) this.pattern = defaultPattern(n, this.unit);
    this.beats = n;
  }

  /** Start (from a tap or click: browsers only allow sound after one). -> audio time of the first downbeat */
  async start(opts: { countIn?: number } = {}): Promise<number> {
    const ctx = await this.ensureContext();
    if (this.running) this.stop();
    this.running = true;
    const startTime = ctx.currentTime + 0.12;
    this.nextBeatTime = startTime;
    this.beatIndex = 0;
    this.countInBeats = (opts.countIn ?? this.countInBars) * this.beats;
    this.trainerBars = 0;
    const firstDownbeat = startTime + this.countInBeats * this.beatDur;
    this.tick();
    this.timer = window.setInterval(() => this.tick(), 25);
    this.emit({ type: 'start', time: startTime, firstDownbeat });
    return firstDownbeat;
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    window.clearInterval(this.timer);
    this.emit({ type: 'stop' });
  }

  private tick() {
    const ctx = this.ctx!;
    while (this.running && this.nextBeatTime < ctx.currentTime + this.lookahead) {
      const abs = this.beatIndex;
      const counting = abs < this.countInBeats;
      const beat = abs % this.beats;
      const bar = Math.floor((abs - this.countInBeats) / this.beats);
      const t0 = this.nextBeatTime;
      // speed trainer: change tempo at bar lines
      if (!counting && beat === 0 && this.trainer.on && bar > 0 && ++this.trainerBars >= this.trainer.every) {
        this.trainerBars = 0;
        const nb = trainerNext(this.bpm, this.trainer);
        if (nb !== this.bpm) {
          this.bpm = nb;
          this.emit({ type: 'tempo', bpm: nb, time: t0 });
        }
      }
      const state: BeatState = counting ? (beat === 0 ? ACCENT : 1) : this.pattern[beat] ?? 1;
      const positions = counting ? [0] : this.positions;
      positions.forEach((p, sub) => {
        const t = t0 + p * this.beatDur;
        if (sub === 0) {
          if (state !== MUTE) this.click(t, state === ACCENT ? 'accent' : 'beat');
        } else if (this.subVolume > 0) this.click(t, 'sub');
        this.emit({ type: 'tick', time: t, beat, sub, subs: positions.length, bar, counting, state, beatDur: this.beatDur });
      });
      this.beatIndex++;
      this.nextBeatTime += this.beatDur;
    }
  }

  /** One click at an audio time (the generator's count-in before playing an exercise). */
  async ping(t: number, kind: 'accent' | 'beat' = 'beat') {
    await this.ensureContext();
    this.click(t, kind);
  }

  private click(t: number, kind: 'accent' | 'beat' | 'sub') {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.connect(this.master!);
    const vol = (kind === 'sub' ? this.subVolume * 0.55 : kind === 'accent' ? 1 : 0.7) * this.volume;
    // pitches above the guitar's range, so clicks and notes are easy to tell apart
    const freq = { accent: 2600, beat: 1900, sub: 1500 }[kind];
    if (this.sound === 'beep') {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.06);
      o.connect(g);
      o.start(t);
      o.stop(t + 0.07);
      return;
    }
    // woodblock: a short filtered noise burst and a resonant ping
    const len = Math.floor(ctx.sampleRate * 0.03);
    if (!this.noise || this.noise.sampleRate !== ctx.sampleRate) {
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = 6;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.8, t + 0.03);
    const og = ctx.createGain();
    og.gain.setValueAtTime(vol * 0.5, t);
    og.gain.exponentialRampToValueAtTime(0.0008, t + 0.035);
    g.gain.value = vol * 1.6;
    n.connect(bp).connect(g);
    o.connect(og).connect(this.master!);
    n.start(t);
    o.start(t);
    o.stop(t + 0.04);
  }
}
