// A synthetic guitar for listening tests: plucked notes (decaying harmonics, a short pluck noise), metronome
// clicks and room noise, deterministic (seeded), so takes with known mistakes can be rated.

export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SynthNote {
  t: number;
  midi: number;
  dur?: number;
  vel?: number;
  /** cents off */
  cents?: number;
}

export class Take {
  readonly x: Float32Array;
  private r: () => number;
  constructor(
    readonly seconds: number,
    readonly sr = 44100,
    seed = 1,
  ) {
    this.x = new Float32Array(Math.round(seconds * sr));
    this.r = rng(seed);
  }
  /** a plucked string */
  pluck({ t, midi, dur = 1.2, vel = 0.25, cents = 0 }: SynthNote) {
    const { x, sr } = this;
    const f0 = 440 * Math.pow(2, (midi - 69 + cents / 100) / 12);
    const s0 = Math.round(t * sr),
      n = Math.min(x.length - s0, Math.round((dur + 0.3) * sr));
    const H: { f: number; a: number; d: number; p: number }[] = [];
    for (let h = 1; h <= 10; h++) {
      const f = f0 * h * Math.sqrt(1 + 0.00008 * h * h);
      if (f > sr / 2 - 500) break;
      H.push({ f, a: vel / Math.pow(h, 1.1), d: 1.6 + h * 0.7, p: this.r() * 6.283 });
    }
    for (let i = 0; i < n; i++) {
      const tt = i / sr;
      const att = Math.min(1, tt / 0.002);
      const rel = tt > dur ? Math.exp(-(tt - dur) * 25) : 1;
      let v = 0;
      for (const p of H) v += p.a * Math.exp(-tt * p.d) * Math.sin(6.283185307 * p.f * tt + p.p);
      if (tt < 0.004) v += (this.r() * 2 - 1) * vel * 0.3 * (1 - tt / 0.004);
      x[s0 + i] += v * att * rel;
    }
  }
  /** a metronome click as the microphone hears it */
  click(t: number, level = 0.08, freq = 1900) {
    const { x, sr } = this;
    const s0 = Math.round(t * sr),
      n = Math.round(0.03 * sr);
    for (let i = 0; i < n && s0 + i < x.length; i++) {
      const tt = i / sr;
      x[s0 + i] += level * Math.exp(-tt * 140) * (Math.sin(6.283185307 * freq * tt) + 0.3 * (this.r() * 2 - 1));
    }
  }
  noise(level = 0.0015) {
    for (let i = 0; i < this.x.length; i++) this.x[i] += (this.r() * 2 - 1) * level;
    return this;
  }
}
