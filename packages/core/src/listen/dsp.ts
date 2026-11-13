// Signal tools for listening: an FFT, the YIN pitch tracker, and small statistics helpers.
// Ported from the original app's listen.js; the parity test checks results are identical.

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/** 60 -> "C4" (rounds a fractional MIDI number first). */
export const midiName = (m: number) => NAMES[((Math.round(m) % 12) + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1);

export const median = (a: ArrayLike<number>) => {
  if (!a.length) return 0;
  const s = Array.from(a).sort((x, y) => x - y);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
export const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
/** Sample standard deviation. */
export const sd = (a: number[]) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1));
};
export const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-9));
/** Frequency of a MIDI note (A4 = 440 Hz). */
export const midiFreq = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Radix-2 FFT in place (length a power of two). */
export function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len,
      wr = Math.cos(ang),
      wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1,
        ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k,
          b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci,
          xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/** YIN pitch detection. clarity = 1 − the best normalised difference (about 0.9+ for a clean string). */
export function yin(buf: ArrayLike<number>, sr: number, fmin = 70, fmax = 1400, threshold = 0.15): { f0: number; clarity: number } {
  const n = buf.length;
  const tauMax = Math.min(Math.floor(sr / fmin), Math.floor(n / 2));
  const tauMin = Math.max(2, Math.floor(sr / fmax));
  if (tauMax <= tauMin + 2) return { f0: 0, clarity: 0 };
  const W = n - tauMax;
  const d = new Float32Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0;
    for (let i = 0; i < W; i++) {
      const x = buf[i] - buf[i + tau];
      s += x * x;
    }
    d[tau] = s;
  }
  // cumulative mean normalised difference
  const c = new Float32Array(tauMax + 1);
  c[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    run += d[tau];
    c[tau] = run > 0 ? (d[tau] * tau) / run : 1;
  }
  let tau = -1;
  for (let t = tauMin; t < tauMax; t++) {
    if (c[t] < threshold) {
      while (t + 1 < tauMax && c[t + 1] < c[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) {
    // no dip under the threshold: take the global minimum, with low clarity
    let best = tauMin;
    for (let t = tauMin; t < tauMax; t++) if (c[t] < c[best]) best = t;
    tau = best;
  }
  const cl = 1 - c[tau];
  // parabolic interpolation
  let better = tau;
  if (tau > 1 && tau < tauMax) {
    const a = c[tau - 1],
      b = c[tau],
      g = c[tau + 1],
      den = a + g - 2 * b;
    if (den !== 0) better = tau + (a - g) / (2 * den);
  }
  return { f0: sr / better, clarity: clamp(cl, 0, 1) };
}
