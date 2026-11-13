// Hearing a take: where notes start (spectral flux onsets), what pitch each one is (YIN cross-checked with the
// "new note" spectrum), how loud and how long it sounds. Ported from the original app's listen.js.

import { clamp, db, fft, median, midiFreq, yin } from './dsp';

export interface Onset {
  sample: number;
  strength: number;
  /** how much the energy below 1.2 kHz jumps: a pluck does, a metronome click doesn't */
  lowRise: number;
}
export interface Detection {
  onsets: Onset[];
  /** loudness per frame */
  rms: Float32Array;
  hop: number;
  N: number;
  noiseRms: number;
}

/** A note heard in a take. Times are seconds from the start of the recording (latency already taken off). */
export interface HeardNote {
  t: number;
  /** time to the next onset */
  ioi: number;
  f0: number;
  clarity: number;
  lowRise: number;
  growth: number | null;
  strength: number;
  midi: number | null;
  cents: number | null;
  /** peak loudness, dB */
  level: number;
  /** share of the gap to the next note that still sounds */
  sustain: number;
  // filled in when grading against a click
  dev?: number;
  beat?: number;
  sub?: number;
  bar?: number;
  beatInBar?: number;
  offGrid?: boolean;
  wrong?: boolean;
  skip?: boolean;
  repeat?: boolean;
}

// ---------- onset detection ----------
export function detectOnsets(x: Float32Array, sr: number): Detection {
  const N = 1024,
    hop = 256;
  const frames = Math.max(0, Math.floor((x.length - N) / hop));
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const re = new Float32Array(N),
    im = new Float32Array(N);
  let prev = new Float32Array(N / 2),
    cur = new Float32Array(N / 2);
  const flux = new Float32Array(frames),
    lowE = new Float32Array(frames),
    rms = new Float32Array(frames);
  const kLo = Math.floor((60 * N) / sr),
    kHi = Math.min(N / 2, Math.floor((6000 * N) / sr)),
    kMid = Math.floor((1200 * N) / sr);
  for (let f = 0; f < frames; f++) {
    const o = f * hop;
    let e = 0;
    for (let i = 0; i < N; i++) {
      const v = x[o + i];
      re[i] = v * win[i];
      im[i] = 0;
      e += v * v;
    }
    rms[f] = Math.sqrt(e / N);
    fft(re, im);
    let s = 0,
      le = 0;
    for (let k = kLo; k < kHi; k++) {
      const mag = Math.hypot(re[k], im[k]);
      if (k < kMid) le += mag * mag;
      const m = Math.log1p(100 * mag);
      cur[k] = m;
      const dlt = m - prev[k];
      if (dlt > 0) s += dlt;
    }
    flux[f] = s;
    lowE[f] = le;
    const t = prev;
    prev = cur;
    cur = t;
  }
  // adaptive threshold: local median + a fraction of the overall spread
  const sorted = Array.from(flux).sort((a, b) => a - b);
  const p90 = sorted[Math.floor(sorted.length * 0.9)] || 0;
  // room noise = the quietest 10% of the take; in a long take with no pauses that is still music,
  // so the noise floor never comes closer than 20 dB to the typical level
  const rmsSorted = Array.from(rms).sort((a, b) => a - b);
  const noiseRms = Math.min(rmsSorted[Math.floor(frames * 0.1)], 0.1 * rmsSorted[Math.floor(frames * 0.5)]) || 1e-5;
  let peaks: { f: number; v: number }[] = [];
  const minGap = Math.round((0.045 * sr) / hop);
  const W = 12;
  for (let f = 2; f < frames - 2; f++) {
    if (!(flux[f] > flux[f - 1] && flux[f] >= flux[f + 1])) continue;
    const lo = Math.max(0, f - W),
      hi = Math.min(frames, f + W);
    const loc: number[] = [];
    for (let k = lo; k < hi; k++) loc.push(flux[k]);
    const thr = median(loc) * 1.25 + 0.12 * p90;
    if (flux[f] < thr) continue;
    // the note must be louder than the room noise shortly after, and louder than just before
    let after = 0;
    for (let k = f; k < Math.min(frames, f + 8); k++) after = Math.max(after, rms[k]);
    if (after < noiseRms * 2.5 || after < 0.002) continue;
    const before = rms[Math.max(0, f - 4)];
    if (after < before * 1.12) continue;
    if (peaks.length && f - peaks[peaks.length - 1].f < minGap) {
      if (flux[f] > peaks[peaks.length - 1].v) peaks[peaks.length - 1] = { f, v: flux[f] };
      continue;
    }
    peaks.push({ f, v: flux[f] });
  }
  // drop weak peaks relative to nearby notes (ringing and string noise inside a note)
  const span = Math.round((1.0 * sr) / hop);
  peaks = peaks.filter((p) => {
    const near = peaks.filter((q) => q !== p && Math.abs(q.f - p.f) < span).map((q) => q.v);
    return !near.length || p.v >= 0.22 * median(near);
  });
  // refine each onset to the steepest rise of a 1.5 ms envelope near the frame centre
  const env = Math.max(8, Math.round(0.0015 * sr));
  const energy = (i: number) => {
    let e = 0;
    for (let k = 0; k < env; k++) e += Math.abs(x[i + k]);
    return e;
  };
  const onsets = peaks.map((p) => {
    const c = p.f * hop + N / 2;
    const a = Math.max(env, c - Math.round(0.03 * sr)),
      b = Math.min(x.length - env, c + Math.round(0.012 * sr));
    const stepS = Math.max(1, env >> 2);
    let best = c,
      bestRise = -Infinity,
      prevE = energy(a - env);
    for (let i = a; i < b; i += stepS) {
      const e = energy(i);
      const rise = e - prevE;
      prevE = e;
      if (rise > bestRise) {
        bestRise = rise;
        best = i;
      }
    }
    // does energy below 1.2 kHz jump? A pluck does; a metronome click (all high frequencies) doesn't.
    let after = 0;
    for (let k = p.f; k <= Math.min(frames - 1, p.f + 3); k++) after = Math.max(after, lowE[k]);
    const before = lowE[Math.max(0, p.f - 5)] + 1e-6;
    return { sample: best, strength: p.v, lowRise: after / before };
  });
  return { onsets, rms, hop, N, noiseRms };
}

// ---------- the pitch of a new note over ringing ones ----------
// In legato playing earlier notes keep ringing under the new one, and a pitch tracker looking at the whole
// sound lands between them (C and D ringing together read as C#). Instead, compare the spectrum just after the
// pluck with the one just before it: only the new note's harmonics grow.
const NFFT = 16384,
  LO_MIDI = 38,
  HI_MIDI = 90;
const hann: Record<number, Float32Array> = {};
function magSpectrum(x: Float32Array, s0: number, len: number): Float32Array | null {
  const re = new Float32Array(NFFT),
    im = new Float32Array(NFFT);
  if (s0 < 0 || len < 256) return null;
  len = Math.min(len, NFFT, x.length - s0);
  if (len < 256) return null;
  const w = hann[len] || (hann[len] = Float32Array.from({ length: len }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1))));
  for (let i = 0; i < len; i++) re[i] = x[s0 + i] * w[i];
  fft(re, im);
  const m = new Float32Array(NFFT / 2);
  for (let k = 0; k < m.length; k++) m[k] = Math.hypot(re[k], im[k]);
  return m;
}

export function newNotePitch(x: Float32Array, sr: number, start: number, end: number) {
  const len = Math.min(Math.round(0.085 * sr), Math.max(0, end - start - Math.round(0.03 * sr)));
  if (len < 0.035 * sr) return null;
  const after = magSpectrum(x, start + Math.round(0.03 * sr), len);
  if (!after) return null;
  const before = magSpectrum(x, start - Math.round(0.004 * sr) - len, len);
  const bin = sr / NFFT;
  const kLo = Math.floor(70 / bin),
    kHi = Math.min(after.length - 1, Math.ceil(5000 / bin));
  const diff = new Float32Array(after.length);
  let eNew = 0,
    eAll = 0;
  for (let k = kLo; k <= kHi; k++) {
    diff[k] = Math.max(0, after[k] - (before ? before[k] : 0));
    eNew += diff[k] * diff[k];
    eAll += after[k] * after[k];
  }
  // a repeated note can hide its own growth; then read the plain spectrum
  const spec = eNew > eAll * 0.08 ? diff : after;
  const peakNear = (f: number, cents: number) => {
    const a = Math.max(kLo, Math.floor((f * Math.pow(2, -cents / 1200)) / bin)),
      b = Math.min(kHi, Math.ceil((f * Math.pow(2, cents / 1200)) / bin));
    let best = 0,
      bk = -1;
    for (let k = a; k <= b; k++)
      if (spec[k] > best) {
        best = spec[k];
        bk = k;
      }
    return { v: best, k: bk };
  };
  const score = (m: number) => {
    let s = 0;
    for (let h = 1; h <= 8; h++) {
      const f = midiFreq(m) * h;
      if (f > 5000) break;
      s += Math.sqrt(peakNear(f, 40).v) / Math.pow(h, 0.35);
    }
    return s;
  };
  const scores: Record<number, number> = {};
  let bestM = -1,
    bestS = 0;
  for (let m = LO_MIDI; m <= HI_MIDI; m++) {
    scores[m] = score(m);
    if (scores[m] > bestS) {
      bestS = scores[m];
      bestM = m;
    }
  }
  if (bestM < 0 || bestS <= 0) return null;
  // a note an octave (or a twelfth) lower collects the true note's harmonics too: prefer the higher one
  let moved = true;
  while (moved) {
    moved = false;
    for (const up of [12, 19, 24]) {
      const m2 = bestM + up;
      if (m2 <= HI_MIDI && scores[m2] >= scores[bestM] * 0.8) {
        bestM = m2;
        moved = true;
        break;
      }
    }
  }
  // exact frequency from the strongest low harmonics (parabolic peak interpolation)
  let wsum = 0,
    fsum = 0,
    eHarm = 0;
  for (let h = 1; h <= 8; h++) {
    const f = midiFreq(bestM) * h;
    if (f > 5000) break;
    const p = peakNear(f, 45);
    if (p.k <= 0) continue;
    // all the energy in this harmonic's band, not just its top bin
    const a0 = Math.max(kLo, Math.floor((f * Math.pow(2, -45 / 1200)) / bin)),
      b0 = Math.min(kHi, Math.ceil((f * Math.pow(2, 45 / 1200)) / bin));
    for (let k = a0; k <= b0; k++) eHarm += spec[k] * spec[k];
    if (h > 4) continue;
    const a = spec[p.k - 1],
      b = spec[p.k],
      c = spec[p.k + 1],
      den = a - 2 * b + c;
    const kk = p.k + (den !== 0 ? (0.5 * (a - c)) / den : 0);
    const w = p.v / Math.sqrt(h);
    fsum += w * ((kk * bin) / h);
    wsum += w;
  }
  const tot = spec === diff ? eNew : eAll;
  // share of the note's energy on its harmonics: close to 1 for a clean note, lower for buzz or noise
  return {
    midi: bestM,
    f0: wsum > 0 ? fsum / wsum : midiFreq(bestM),
    conf: tot > 0 ? clamp(eHarm / tot, 0, 1) : 0,
    growth: eAll > 0 ? eNew / eAll : 0,
  };
}

// ---------- per-note measurements ----------
/** clicks: recording times of metronome clicks (their bleed doesn't count as a note still sounding). */
export function measureNotes(x: Float32Array, sr: number, det: Detection, clicks?: number[]): HeardNote[] {
  const { onsets, rms, hop, N, noiseRms } = det;
  // decimate by 2 for pitch work (plenty for a guitar's fundamentals)
  const ds = 2,
    sr2 = sr / ds;
  return onsets.map((o, i) => {
    const start = o.sample;
    const end = i + 1 < onsets.length ? onsets[i + 1].sample : Math.min(x.length, start + sr);
    const segLen = end - start;
    // pitch: skip the pluck (and any metronome click) and read a few windows
    const skip = Math.round(0.03 * sr);
    const winLen = 2048;
    const pitches: number[] = [],
      clar: number[] = [];
    for (let w = 0; w < 3; w++) {
      const s0 = start + skip + w * Math.round(0.03 * sr);
      if (s0 + Math.min(winLen, 1200) > end && w > 0) break;
      const len = Math.min(winLen, x.length - s0);
      if (len < 700) break;
      const b = new Float32Array(Math.floor(len / ds));
      for (let k = 0; k < b.length; k++) b[k] = (x[s0 + k * ds] + x[s0 + k * ds + 1]) * 0.5;
      const r = yin(b, sr2);
      if (r.f0 > 0) {
        pitches.push(r.f0);
        clar.push(r.clarity);
      }
    }
    let f0 = 0,
      clarity = 0;
    if (pitches.length) {
      // keep the readings that agree with the clearest one (avoids octave slips)
      let bi = 0;
      clar.forEach((c, k) => {
        if (c > clar[bi]) bi = k;
      });
      const ref = pitches[bi];
      const agree = pitches.filter((p) => Math.abs(12 * Math.log2(p / ref)) < 0.6);
      f0 = median(agree);
      clarity = Math.max(...clar);
    }
    // check the reading against the new-note spectrum; trust that one when they disagree
    const sp = newNotePitch(x, sr, start, end);
    if (sp) {
      const yinMidi = f0 > 0 ? Math.round(69 + 12 * Math.log2(f0 / 440)) : null;
      if (yinMidi !== sp.midi) {
        f0 = sp.f0;
        clarity = Math.max(sp.conf, Math.min(clarity, 0.59));
      }
      // when both agree, keep the tracker's clarity: it is what flags buzzing or muted notes
    }
    const growth = sp ? sp.growth : null;
    const midiF = f0 > 0 ? 69 + 12 * Math.log2(f0 / 440) : null;
    // loudness: peak frame RMS 30–100 ms after the onset (past any click)
    const f1 = Math.floor((start + 0.03 * sr - N / 2) / hop),
      f2 = Math.floor((start + 0.1 * sr - N / 2) / hop);
    let peak = 0;
    for (let f = Math.max(0, f1); f <= Math.min(rms.length - 1, f2); f++) peak = Math.max(peak, rms[f]);
    // sustain: how much of the gap to the next note still sounds
    const fs = Math.floor(start / hop),
      fe = Math.min(rms.length, Math.floor((end - N / 2) / hop));
    const floor = Math.max(noiseRms * 2, peak * 0.03);
    // frames hit by a metronome click (speaker bleed) don't count as the note still sounding
    const clickFrames = new Set<number>();
    (clicks || []).forEach((c) => {
      const a = Math.floor((c * sr - N) / hop),
        b = Math.ceil((c * sr + 0.05 * sr) / hop);
      if (b >= fs && a <= fe) for (let f = a; f <= b; f++) clickFrames.add(f);
    });
    let lastLoud = fs;
    for (let f = fs; f < fe; f++) if (rms[f] > floor && (!clickFrames.has(f) || f < fs + 6)) lastLoud = f;
    const soundDur = Math.max(0, (lastLoud - fs) * hop + N / 2);
    return {
      t: start / sr,
      ioi: segLen / sr,
      f0,
      clarity,
      lowRise: o.lowRise,
      growth,
      strength: o.strength,
      midi: midiF != null ? Math.round(midiF) : null,
      cents: midiF != null ? Math.round((midiF - Math.round(midiF)) * 100) : null,
      level: db(peak),
      sustain: clamp(soundDur / segLen, 0, 1),
    };
  });
}
