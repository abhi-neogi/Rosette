// Latency calibration: how long the metronome's clicks take to go out of the speakers and back into the mic.
// Rather than spotting each click on its own, it slides the whole known click pattern along the recording and
// takes the delay where the most sound starts line up: faint clicks still add up, and long delays (Bluetooth
// speakers can take half a second) are fine. Ported from the original app's listen.js.

import { db, median } from './dsp';

export type LatencyResult =
  | { ok: true; latency: number; heard: number; strength: number; level: number }
  | { ok: false; reason: 'short' | 'silent' | 'no-clicks'; level?: number; heard?: number; strength?: number };

/** samples/sr/startTime: the recording; times: when each click was scheduled (the same clock as startTime). */
export function measureLatency(samples: Float32Array, sr: number, startTime: number, times: number[], maxLag = 0.9): LatencyResult {
  const hop = Math.max(1, Math.round(sr * 0.001)); // 1 ms frames
  const nF = Math.floor(samples.length / hop);
  if (nF < 50 || !times.length) return { ok: false, reason: 'short' };
  // high-passed loudness per frame (clicks are bright; room rumble and hum are not)
  const env = new Float32Array(nF);
  let peak = 0;
  for (let f = 0; f < nF; f++) {
    let e = 0;
    for (let i = f * hop + 1; i < (f + 1) * hop; i++) {
      const d = samples[i] - samples[i - 1];
      e += d * d;
      if (Math.abs(samples[i]) > peak) peak = Math.abs(samples[i]);
    }
    env[f] = Math.sqrt(e / hop);
  }
  // how sharply the sound rises at each frame
  const rise = new Float32Array(nF);
  for (let f = 3; f < nF; f++) rise[f] = Math.max(0, env[f] - Math.max(env[f - 2], env[f - 3]));
  const idx = (t: number) => Math.round(((t - startTime) * sr) / hop);
  const at = (f: number) => {
    let m = 0;
    for (let k = f - 1; k <= f + 1; k++) if (k >= 0 && k < nF && rise[k] > m) m = rise[k];
    return m;
  };
  const lagMax = Math.round((maxLag * sr) / hop);
  const sums = new Float32Array(lagMax + 1);
  for (let L = 0; L <= lagMax; L++) {
    let s = 0;
    for (const t of times) s += at(idx(t) + L);
    sums[L] = s;
  }
  let best = 0;
  for (let L = 1; L <= lagMax; L++) if (sums[L] > sums[best]) best = L;
  const sorted = Array.from(sums).sort((a, b) => a - b),
    med = sorted[sorted.length >> 1] || 1e-12;
  const strength = sums[best] / Math.max(med, 1e-12);
  // per click: was there a clear rise at that delay, compared with the frames around it?
  const noise = median(Array.from(rise).filter((_, f) => f % 7 === 0)) + 1e-9;
  const heard = times.filter((t) => at(idx(t) + best) > noise * 6).length;
  const level = db(peak);
  if (level < -60) return { ok: false, reason: 'silent', level };
  if (strength < 4 || heard < Math.min(4, Math.ceil(times.length * 0.6))) return { ok: false, reason: 'no-clicks', level, heard, strength };
  // refine to the first frame of the click's attack near the best delay
  const fine = times
    .map((t) => {
      const c = idx(t) + best;
      let m = c;
      for (let k = c - 4; k <= c + 4; k++) if (k >= 0 && k < nF && rise[k] > rise[m]) m = k;
      return ((m - idx(t)) * hop) / sr;
    })
    .sort((a, b) => a - b);
  return { ok: true, latency: fine[fine.length >> 1], heard, strength, level };
}
