// Rating a performance of a whole piece: hears the take, lines the heard notes up with the score, and reports
// notes, timing and tone, bar by bar. Ported from the original app's rate.js; the parity test checks it.
//
// What a microphone can tell: when each note group starts and the main new pitch in it. Inner notes of a chord
// aren't checked one by one.

import type { Measure, Part } from '../musicxml/types';
import { clamp, mean, median, midiFreq, midiName, sd } from './dsp';
import { scoreLabel, type Metrics } from './grade';
import { detectOnsets, measureNotes, type HeardNote } from './hear';

/** A note group of the score: the notes starting together. */
export interface ScoreEvent {
  q: number;
  midis: number[];
  barIdx: number;
  bar: string;
  beat: number;
}
interface Ev extends ScoreEvent {
  t?: number;
  tol?: number;
  rescued?: { t: number; midi: number; clarity: number; level: null };
  heard?: HeardNote | { t: number; midi: number; clarity: number; level: null };
  dev?: number;
  status?: 'hit' | 'near' | 'unclear' | 'wrong' | 'missed';
}

export interface RateOptions {
  mode: 'metronome' | 'free';
  /** seconds per quarter (metronome) */
  spq?: number;
  /** recording time of the first event (metronome) */
  start?: number;
  /** recording times of the clicks */
  clicks?: number[];
  latency?: number;
  bpm?: number | null;
  markedBpm?: number | null;
  /** the measures rated */
  bars: Measure[];
}
export interface BarRating {
  idx: number;
  bar: string;
  n: number;
  hit: number;
  near: number;
  missed: number;
  wrong: number;
  wrongNotes: { heard: string; want: string }[];
  devMs: number;
  bpm: number | null;
  score: number;
  level: 'good' | 'fair' | 'poor';
}
export interface PiecePointer {
  sev: number;
  title: string;
  text: string;
}
export type PieceRating =
  | { ok: false; reason: 'short' | 'quiet' | 'silent'; mode?: string; expected?: number; heard?: number }
  | {
      ok: true;
      mode: 'metronome' | 'free';
      expected: number;
      heard: number;
      metrics: Metrics;
      scores: { notes: number; timing: number; tone: number; overall: number; label: string };
      bars: BarRating[];
      pointers: PiecePointer[];
      events: { q: number; bar: string; status: string; devMs: number | null }[];
    };

// ---------- the score: note groups ----------
export function expectedEvents(part: Part, qFrom: number, qTo: number): ScoreEvent[] {
  const ms = part.measures,
    groups = new Map<number, { q: number; midis: number[] }>();
  const barOf = (q: number) => {
    let k = 0;
    for (let i = 0; i < ms.length; i++) {
      if (ms[i].start <= q + 1e-6) k = i;
      else break;
    }
    return k;
  };
  for (const n of part.notes) {
    if (n.deleted || n.grace || n.start < qFrom - 1e-6 || n.start >= qTo - 1e-6) continue;
    const k = Math.round(n.start * 960);
    if (!groups.has(k)) groups.set(k, { q: n.start, midis: [] });
    if (!groups.get(k)!.midis.includes(n.midi)) groups.get(k)!.midis.push(n.midi);
  }
  return [...groups.values()]
    .sort((a, b) => a.q - b.q)
    .map((e) => {
      e.midis.sort((a, b) => a - b);
      const bi = barOf(e.q),
        m = ms[bi];
      const bq = m.beatType === 8 && m.beats % 3 === 0 ? 1.5 : 4 / m.beatType;
      return { ...e, barIdx: bi, bar: m.number, beat: Math.floor((e.q - m.start) / bq + 1e-6) + 1 };
    });
}

// ---------- hearing the take ----------
function hear(take: { samples: Float32Array; sr: number }, clicks: number[] | undefined, latency: number): HeardNote[] {
  const det = detectOnsets(take.samples, take.sr);
  let notes = measureNotes(
    take.samples,
    take.sr,
    det,
    (clicks || []).map((c) => c + latency),
  );
  notes.forEach((n) => {
    n.t -= latency;
  });
  // metronome bleed: onsets on a click without a clear guitar pitch of their own
  if (clicks && clicks.length) {
    const kept: HeardNote[] = [];
    for (const n of notes) {
      const near = clicks.some((c) => Math.abs(c - n.t) < 0.03),
        prev = kept[kept.length - 1];
      const samePitch = prev && prev.midi != null && n.midi === prev.midi;
      if (near && (n.clarity < 0.6 || !n.f0 || (samePitch && n.lowRise < 1.6))) continue;
      kept.push(n);
    }
    notes = kept;
  }
  // phantom onsets from strings ringing together
  if (notes.length > 4) {
    const med = median(notes.map((n) => n.strength));
    notes = notes.filter((n) => !(n.strength < med * 0.3 && (n.growth == null || n.growth < 0.15)));
  }
  return notes;
}

// ---------- lining up heard notes with the score ----------
// Dynamic programming over (score group i, heard note j), keeping both in order (like Needleman–Wunsch).
// With times (E[i].t), a match must also be close in time; without, pitch order alone decides.
function pitchScore(e: Ev, d: { midi: number | null; clarity: number }) {
  if (d.midi == null || d.clarity < 0.5) return 0.6; // a pluck with no clear pitch
  if (e.midis.includes(d.midi)) return 2;
  if (e.midis.some((m) => (m - d.midi!) % 12 === 0)) return 1.3; // an octave slip of the pitch reading
  return -0.6; // a different note at this spot
}
function align(E: Ev[], D: HeardNote[], timed: boolean) {
  const n = E.length,
    m = D.length,
    W = m + 1;
  const dp = new Float64Array((n + 1) * W).fill(-Infinity),
    bt = new Uint8Array((n + 1) * W);
  const GAP_E = -0.7,
    GAP_D = -0.45;
  dp[0] = 0;
  for (let j = 1; j <= m; j++) {
    dp[j] = dp[j - 1] + GAP_D;
    bt[j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    dp[i * W] = dp[(i - 1) * W] + GAP_E;
    bt[i * W] = 1;
    const e = E[i - 1];
    for (let j = 1; j <= m; j++) {
      let best = dp[(i - 1) * W + j] + GAP_E,
        how = 1; // score group missed
      const skip = dp[i * W + j - 1] + GAP_D;
      if (skip > best) {
        best = skip;
        how = 2;
      } // extra heard note
      const d = D[j - 1];
      let s = pitchScore(e, d);
      if (timed) {
        const dt = Math.abs(d.t - e.t!);
        if (dt > e.tol! * 4 + 0.25) s = -Infinity;
        else s -= (dt / e.tol!) ** 2 * 0.5;
      }
      const mt = dp[(i - 1) * W + j - 1] + s;
      if (mt > best) {
        best = mt;
        how = 3;
      }
      dp[i * W + j] = best;
      bt[i * W + j] = how;
    }
  }
  // Stopping early is allowed: the score groups after the last one played cost almost nothing to leave out.
  // At the full cost of a missed group, leaving them out at the end cost the same as skipping groups in between,
  // so a take stopped after a few bars could be spread over the whole piece (by pitch alone, notes recur), which
  // made the tempo several times too fast.
  const GAP_TAIL = -0.1;
  let end = n;
  for (let k = 0; k < n; k++) if (dp[k * W + m] + (n - k) * GAP_TAIL > dp[end * W + m] + (n - end) * GAP_TAIL) end = k;
  const pairs: (number | null)[] = new Array(n).fill(null),
    extra: number[] = [];
  let i = end,
    j = m;
  while (i > 0 || j > 0) {
    const how = bt[i * W + j];
    if (how === 3) {
      pairs[i - 1] = j - 1;
      i--;
      j--;
    } else if (how === 1) i--;
    else {
      extra.push(j - 1);
      j--;
    }
  }
  return { pairs, extra: extra.reverse() };
}

// tempo map for a free take: score position (quarters) -> recording time, from the confidently matched notes
function tempoMap(E: Ev[], D: HeardNote[], pairs: (number | null)[]) {
  let pts: { q: number; t: number }[] = [];
  pairs.forEach((j, i) => {
    if (j != null && pitchScore(E[i], D[j]) >= 2) pts.push({ q: E[i].q, t: D[j].t });
  });
  if (pts.length < 4)
    pairs.forEach((j, i) => {
      if (j != null && !pts.some((p) => p.q === E[i].q)) pts.push({ q: E[i].q, t: D[j].t });
    });
  pts.sort((a, b) => a.q - b.q);
  // drop points that disagree with their neighbours' tempo (wrong matches), then smooth
  for (let pass = 0; pass < 3 && pts.length > 6; pass++) {
    const k = 4;
    const slopeAt = (idx: number) => {
      const s: number[] = [];
      for (let a = Math.max(0, idx - k); a <= Math.min(pts.length - 1, idx + k); a++)
        for (let b = a + 1; b <= Math.min(pts.length - 1, idx + k); b++)
          if (pts[b].q - pts[a].q > 0.4) s.push((pts[b].t - pts[a].t) / (pts[b].q - pts[a].q));
      return s.length ? median(s) : null;
    };
    const res = pts.map((p, idx) => {
      const sl = slopeAt(idx);
      if (sl == null || sl <= 0) return 0;
      const preds: number[] = [];
      for (let a = Math.max(0, idx - k); a <= Math.min(pts.length - 1, idx + k); a++) if (a !== idx) preds.push(pts[a].t + (p.q - pts[a].q) * sl);
      return Math.abs(p.t - median(preds)) / sl; // in quarters
    });
    const keep = pts.filter((_, idx) => res[idx] < 0.5);
    if (keep.length === pts.length || keep.length < 6) break;
    pts = keep;
  }
  // smoothed times: each point predicted from its neighbours (light smoothing keeps rubato, removes jitter)
  const sm = pts.map((p, idx) => {
    const a = Math.max(0, idx - 2),
      b = Math.min(pts.length - 1, idx + 2);
    if (b - a < 2) return p.t;
    const sl = (pts[b].t - pts[a].t) / Math.max(1e-6, pts[b].q - pts[a].q);
    const preds: number[] = [];
    for (let c = a; c <= b; c++) preds.push(pts[c].t + (p.q - pts[c].q) * sl);
    return median(preds);
  });
  for (let idx = 1; idx < sm.length; idx++) if (sm[idx] < sm[idx - 1]) sm[idx] = sm[idx - 1] + 1e-3;
  const Q = pts.map((p) => p.q);
  const edge = (a: number, b: number) => (sm[b] - sm[a]) / Math.max(1e-6, Q[b] - Q[a]);
  const at = (q: number) => {
    if (!Q.length) return 0;
    if (Q.length === 1) return sm[0];
    if (q <= Q[0]) return sm[0] + (q - Q[0]) * edge(0, Math.min(Q.length - 1, 3));
    if (q >= Q[Q.length - 1]) {
      const z = Q.length - 1;
      return sm[z] + (q - Q[z]) * edge(Math.max(0, z - 3), z);
    }
    let lo = 0,
      hi = Q.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (Q[mid] <= q) lo = mid;
      else hi = mid;
    }
    return sm[lo] + ((q - Q[lo]) * (sm[hi] - sm[lo])) / Math.max(1e-6, Q[hi] - Q[lo]);
  };
  return { at, points: pts.length };
}

// how tight a match must be: a fraction of the gap to the neighbouring groups
function setTolerance(E: Ev[], secsPerQ: (q: number) => number) {
  E.forEach((e, i) => {
    const prev = i > 0 ? e.q - E[i - 1].q : Infinity,
      next = i + 1 < E.length ? E[i + 1].q - e.q : Infinity;
    const gap = Math.min(prev, next, 2) * secsPerQ(e.q);
    e.tol = clamp(gap * 0.35, 0.05, 0.22);
  });
}

// ---------- a second, targeted listen ----------
// A soft note right after a loud chord (an open string in an arpeggio) can hide from the general onset detector.
// Knowing which pitch should sound and roughly when, look for its harmonics getting louder there.
function energyAt(x: Float32Array, sr: number, start: number, len: number, freq: number) {
  // Goertzel with a Hann window
  if (start < 0 || start + len > x.length) return 0;
  const w = (2 * Math.PI * freq) / sr,
    c = 2 * Math.cos(w);
  let s1 = 0,
    s2 = 0;
  for (let i = 0; i < len; i++) {
    const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1));
    const s0 = x[start + i] * h + c * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2);
}
function pluckAt(take: { samples: Float32Array; sr: number }, e: Ev, floor: number) {
  const { samples: x, sr } = take,
    N = 2048;
  let best: { t: number; gain: number; after: number } | null = null;
  for (let dt = -e.tol!; dt <= e.tol! + 1e-9; dt += 0.01) {
    const t = e.t! + dt,
      s = Math.round(t * sr);
    let before = 0,
      after = 0;
    for (const m of e.midis)
      for (let h = 1; h <= 4; h++) {
        const f = midiFreq(m) * h;
        if (f > sr / 2 - 200) break;
        const wgt = 1 / h;
        before += wgt * energyAt(x, sr, s - Math.round(0.012 * sr) - N, N, f);
        after += wgt * energyAt(x, sr, s + Math.round(0.015 * sr), N, f);
      }
    const gain = 10 * Math.log10((after + 1e-12) / (before + 1e-12));
    if (after > floor && (!best || gain > best.gain)) best = { t, gain, after };
  }
  return best && best.gain > 4 ? best : null;
}

// ---------- rating ----------
export function ratePiece(take: { samples: Float32Array; sr: number }, events: ScoreEvent[], opts: RateOptions): PieceRating {
  const E: Ev[] = events.map((e) => ({ ...e }));
  if (E.length < 4) return { ok: false, reason: 'short' };
  const D = hear(take, opts.clicks, opts.latency || 0);
  const base = { mode: opts.mode, expected: E.length, heard: D.length };
  if (D.length < Math.max(3, E.length * 0.15)) return { ...base, ok: false, reason: D.length ? 'quiet' : 'silent' };

  let map: { at: (q: number) => number };
  let align1: ReturnType<typeof align>;
  if (opts.mode === 'metronome') {
    const q0 = E[0].q;
    map = { at: (q) => opts.start! + (q - q0) * opts.spq! };
    E.forEach((e) => {
      e.t = map.at(e.q);
    });
    setTolerance(E, () => opts.spq!);
    align1 = align(E, D, true);
  } else {
    // free: pitch order first, then the tempo it implies, then again with times
    const first = align(E, D, false);
    map = tempoMap(E, D, first.pairs);
    E.forEach((e) => {
      e.t = map.at(e.q);
    });
    const m0 = map;
    setTolerance(E, (q) => Math.max(0.05, m0.at(q + 0.5) - m0.at(q - 0.5)));
    align1 = align(E, D, true);
    map = tempoMap(E, D, align1.pairs);
    E.forEach((e) => {
      e.t = map.at(e.q);
    });
  }
  const { pairs, extra } = align1;

  // second listen for score groups nobody matched; loud enough means above a fraction of a typical note
  {
    const ref: number[] = [];
    pairs.forEach((j, i) => {
      if (j != null && ref.length < 40) {
        const e = E[i],
          s = Math.round(D[j].t * take.sr) + Math.round(0.015 * take.sr);
        let a = 0;
        for (const m of e.midis) a += energyAt(take.samples, take.sr, s, 2048, midiFreq(m));
        ref.push(a);
      }
    });
    const floor = median(ref) * 0.01;
    E.forEach((e, i) => {
      if (pairs[i] != null || !(e.tol! > 0)) return;
      const p = pluckAt(take, e, floor);
      if (p) e.rescued = { t: p.t, midi: e.midis[e.midis.length - 1], clarity: 0.8, level: null };
    });
  }

  // ----- each group: hit, near (octave), unclear, wrong, missed -----
  E.forEach((e, i) => {
    const j = pairs[i];
    if (j == null && e.rescued) {
      e.heard = e.rescued;
      e.dev = e.rescued.t - e.t!;
      e.status = 'hit';
      return;
    }
    if (j == null) {
      e.status = 'missed';
      return;
    }
    const d = D[j],
      ps = pitchScore(e, d);
    e.heard = d;
    e.dev = d.t - e.t!;
    e.status = ps >= 2 ? 'hit' : ps >= 1.3 ? 'near' : ps > 0 ? 'unclear' : 'wrong';
  });
  const count = (s: string) => E.filter((e) => e.status === s).length;
  const M: Metrics = { hit: count('hit'), near: count('near'), unclear: count('unclear'), wrong: count('wrong'), missed: count('missed'), extra: extra.length };

  // ----- timing -----
  const timed = E.filter((e) => e.heard && e.status !== 'wrong');
  const tol = 0.035; // a polyphonic pluck can't be placed tighter than this from a microphone
  if (opts.mode === 'metronome') {
    const devs = timed.map((e) => e.dev!);
    M.timingMean = Math.round(mean(devs) * 1000);
    M.timingSd = Math.round(sd(devs) * 1000);
    M.tight = timed.filter((e) => Math.abs(e.dev!) <= tol).length / Math.max(1, timed.length);
    M.loose = timed.filter((e) => Math.abs(e.dev!) <= tol * 2.2).length / Math.max(1, timed.length);
    if (timed.length > 6) {
      const mx = mean(timed.map((e) => e.t!)),
        my = mean(devs);
      let num = 0,
        den = 0;
      timed.forEach((e) => {
        num += (e.t! - mx) * (e.dev! - my);
        den += (e.t! - mx) ** 2;
      });
      M.driftMsPer10s = Math.round(den > 0 ? (num / den) * 10000 : 0);
    }
  } else {
    // rhythm against your own pulse (rubato is followed by the tempo map), and how steady that pulse was
    const resid = timed.map((e) => Math.abs(e.dev!) / Math.max(0.15, map.at(e.q + 1) - map.at(e.q))); // in beats
    M.rhythm = mean(resid);
    M.tight = timed.filter((e) => Math.abs(e.dev!) <= tol * 1.4).length / Math.max(1, timed.length);
  }
  // tempo bar by bar (quarter-note BPM), only where you were heard. Stopping after a few bars leaves the rest
  // unplayed: the tempo map only carries on past your last note there, so those bars get no tempo of their own.
  // The stretch you played is the longest run of heard notes without a gap of more than two bars: a few
  // sounds well after you stopped (a string ringing on, a knock) don't stretch it.
  const bars = opts.bars;
  const heardQ = E.filter((e) => e.heard && e.status !== 'wrong').map((e) => e.q);
  const barLen = median(bars.map((B) => B.length)) || 4;
  let span: [number, number] | null = null;
  for (let i = 0, from = 0; i < heardQ.length; i++) {
    if (i + 1 < heardQ.length && heardQ[i + 1] - heardQ[i] <= 2 * barLen) continue;
    const count = (k: [number, number]) => heardQ.filter((q) => q >= k[0] && q <= k[1]).length;
    const run: [number, number] = [heardQ[from], heardQ[i]];
    if (!span || count(run) > count(span)) span = run;
    from = i + 1;
  }
  const heardIn = (B: Measure) => heardQ.some((q) => q >= B.start - 1e-6 && q < B.start + B.length - 1e-6);
  let barBpm: { bar: string; idx: number; bpm: number }[] = [];
  for (const B of bars) {
    if (!span || !heardIn(B) || B.start < span[0] - 1e-6 || B.start > span[1] + 1e-6) continue;
    const a = map.at(B.start),
      z = map.at(B.start + B.length);
    if (z > a) barBpm.push({ bar: B.number, idx: B.index, bpm: (60 * B.length) / (z - a) });
  }
  // a bar at more than double or under half the tempo of the rest is a mismatch, not your playing
  const mid = median(barBpm.map((x) => x.bpm));
  barBpm = barBpm.filter((x) => x.bpm <= mid * 2 && x.bpm >= mid / 2);
  // the last bar played is left out: where it ends is a guess when nothing follows it
  const coreBpm = barBpm.slice(0, Math.max(1, barBpm.length - 1)).map((x) => x.bpm);
  if (coreBpm.length) {
    M.bpm = Math.round(median(coreBpm));
    M.bpmLow = Math.round(Math.min(...coreBpm));
    M.bpmHigh = Math.round(Math.max(...coreBpm));
  }
  M.tempoCv = coreBpm.length > 2 ? sd(coreBpm) / mean(coreBpm) : 0;

  // ----- tone -----
  const heardOk = E.filter((e) => e.heard && !e.rescued).map((e) => e.heard as HeardNote);
  M.unclearShare = heardOk.length ? heardOk.filter((d) => d.midi == null || d.clarity < 0.6).length / heardOk.length : 0;
  const lv = heardOk.map((d) => d.level);
  M.levelSd = sd(lv);
  M.levelRange = lv.length ? Math.round(Math.max(...lv) - Math.min(...lv)) : 0;

  // ----- scores -----
  const n = E.length;
  const notesScore = clamp(Math.round((100 * (M.hit + 0.6 * M.near + 0.4 * M.unclear)) / n - Math.min(15, (M.extra * 40) / n)), 0, 100);
  let timing: number;
  if (opts.mode === 'metronome') timing = clamp(Math.round(100 * (0.55 * M.tight + 0.45 * M.loose) - Math.min(10, Math.abs(M.driftMsPer10s || 0) / 10)), 0, 100);
  else {
    const rhythm = 100 * (1 - clamp((M.rhythm - 0.04) / 0.22, 0, 1));
    const steady = 100 * (1 - clamp((M.tempoCv - 0.05) / 0.25, 0, 1));
    timing = clamp(Math.round(0.65 * rhythm + 0.35 * steady), 0, 100);
  }
  // chords blur the pitch reading a little, so some unclear readings are normal
  const tone = clamp(Math.round(100 - Math.max(0, M.unclearShare - 0.15) * 90 - Math.max(0, M.levelSd - 5) * 4), 0, 100);
  let overall = Math.round(0.45 * notesScore + 0.4 * timing + 0.15 * tone);

  // ----- bar by bar -----
  type Acc = { idx: number; bar: string; n: number; hit: number; near: number; unclear: number; wrong: number; missed: number; devs: number[]; wrongNotes: { heard: string; want: string }[] };
  const byBar = new Map<number, Acc>();
  for (const e of E) {
    if (!byBar.has(e.barIdx)) byBar.set(e.barIdx, { idx: e.barIdx, bar: e.bar, n: 0, hit: 0, near: 0, unclear: 0, wrong: 0, missed: 0, devs: [], wrongNotes: [] });
    const r = byBar.get(e.barIdx)!;
    r.n++;
    r[e.status!]++;
    if (e.heard && e.status !== 'wrong') r.devs.push(e.dev!);
    if (e.status === 'wrong') r.wrongNotes.push({ heard: midiName(e.heard!.midi!), want: e.midis.map(midiName).join('/') });
  }
  const bpmOf = new Map(barBpm.map((x) => [x.idx, x.bpm]));
  const barList: BarRating[] = [...byBar.values()]
    .sort((a, b) => a.idx - b.idx)
    .map((r) => {
      const dev = r.devs.length ? mean(r.devs) : 0;
      const got = (r.hit + 0.6 * r.near + 0.4 * r.unclear) / r.n;
      const timingBad = opts.mode === 'metronome' ? Math.abs(dev) > 0.06 : false;
      const score = Math.round(100 * got - (timingBad ? 25 : 0));
      return {
        idx: r.idx,
        bar: r.bar,
        n: r.n,
        hit: r.hit,
        near: r.near,
        missed: r.missed,
        wrong: r.wrong,
        wrongNotes: r.wrongNotes,
        devMs: Math.round(dev * 1000),
        bpm: bpmOf.has(r.idx) ? Math.round(bpmOf.get(r.idx)!) : null,
        score,
        level: score >= 85 && !timingBad ? 'good' : score >= 60 ? 'fair' : 'poor',
      };
    });
  // a take with bars that fell apart isn't excellent, however good the rest was
  const poor = barList.filter((b) => b.level === 'poor').length;
  overall = Math.max(0, overall - Math.min(15, poor * 3));
  const res = {
    ok: true as const,
    ...base,
    metrics: M,
    scores: { notes: notesScore, timing, tone, overall, label: scoreLabel(overall) },
    bars: barList,
    pointers: [] as PiecePointer[],
    events: E.map((e) => ({ q: e.q, bar: e.bar, status: e.status!, devMs: e.dev != null ? Math.round(e.dev * 1000) : null })),
  };
  res.pointers = piecePointers(res, opts);
  return res;
}

// ---------- what to work on ----------
function ranges(list: BarRating[]) {
  // bars in order -> "bars 9–10, bar 13"
  const out: { start: BarRating; end: BarRating }[] = [];
  for (const b of list) {
    const last = out[out.length - 1];
    if (last && b.idx === last.end.idx + 1) last.end = b;
    else out.push({ start: b, end: b });
  }
  return out.map((r) => (r.start === r.end ? 'bar ' + r.start.bar : 'bars ' + r.start.bar + '–' + r.end.bar));
}
function piecePointers(res: { heard: number; expected: number; metrics: Metrics; bars: BarRating[] }, opts: RateOptions): PiecePointer[] {
  const M = res.metrics,
    P: PiecePointer[] = [],
    bars = res.bars;
  const push = (sev: number, title: string, text: string) => P.push({ sev, title, text });
  if (res.heard < res.expected * 0.5)
    push(3, 'Hard to hear', 'Fewer than half the notes came through. Put the microphone closer to the guitar, away from the sound hole’s boom, and play a little louder.');
  const holes = bars.filter((b) => b.missed >= Math.max(2, b.n * 0.4));
  if (holes.length) push(3, 'Notes missing', 'Many notes weren’t heard in ' + ranges(holes).slice(0, 4).join(', ') + '. Slow those bars down, loop them, and make sure every note sounds.');
  // one odd pitch reading in a chord is normal; two or more in a bar is a real wrong note
  const wrongBars = bars.filter((b) => b.wrong >= 2 || (b.wrong >= 1 && b.n <= 3)).sort((a, b) => b.wrong - a.wrong);
  if (wrongBars.length) {
    const ex = wrongBars.slice(0, 3).map(
      (b) =>
        'bar ' +
        b.bar +
        ' (' +
        b.wrongNotes
          .slice(0, 2)
          .map((w) => w.heard + ' for ' + w.want)
          .join(', ') +
        ')',
    );
    push(2, 'Wrong notes', 'Different notes than written: ' + ex.join('; ') + '. Check the fingering in the tab at those spots.');
  }
  if (opts.mode === 'metronome') {
    if (Math.abs(M.timingMean) > 25)
      push(
        2,
        M.timingMean < 0 ? 'Rushing' : 'Dragging',
        'On average your notes come ' +
          Math.abs(M.timingMean) +
          ' ms ' +
          (M.timingMean < 0 ? 'ahead of' : 'behind') +
          ' the click. ' +
          (M.timingMean < 0 ? 'Wait for the click, especially after long notes.' : 'Prepare the next shift earlier.'),
      );
    const off = bars.filter((b) => Math.abs(b.devMs) > 60);
    if (off.length) push(2, 'Out of time in places', 'Timing slips in ' + ranges(off).slice(0, 4).join(', ') + '. Loop ' + (off.length > 1 ? 'those bars' : 'it') + ' with the click at a slower tempo.');
    if (Math.abs(M.driftMsPer10s || 0) > 25) push(1, M.driftMsPer10s < 0 ? 'Speeding up' : 'Slowing down', 'You drift ' + Math.abs(M.driftMsPer10s) + ' ms every 10 s against the click.');
  } else {
    if (M.bpm) push(0, 'Your tempo', 'About ♩ = ' + M.bpm + (opts.markedBpm ? ' (marked ' + opts.markedBpm + ')' : '') + ', between ' + M.bpmLow + ' and ' + M.bpmHigh + ' bar to bar.');
    const slow = bars.filter((b, k) => b.bpm && M.bpm && b.bpm < M.bpm * 0.86 && k < bars.length - 1);
    if (slow.length)
      push(2, 'Slowing at hard spots', 'You slow down in ' + ranges(slow).slice(0, 4).join(', ') + '. Practise them until they flow at the same tempo as the rest; a loop with the click helps.');
    if (M.tempoCv > 0.15) push(1, 'Uneven tempo', 'The tempo changes a lot from bar to bar. Some rubato is musical; try a take with the metronome to check the pulse.');
    if (M.rhythm > 0.15) push(1, 'Rhythm', 'Some notes are placed unevenly within the beat. Count the subdivisions (for triplets: 1-trip-let) while you play.');
  }
  if (M.unclearShare > 0.3)
    push(1, 'Unclear notes', Math.round(M.unclearShare * 100) + '% of notes had no clear pitch: buzzing, muted or cut short. Press just behind the fret and let notes ring their full length.');
  if (M.extra > res.expected * 0.15)
    push(1, 'Extra notes', M.extra + ' sounds weren’t in the score: repeated plucks, catching other strings, or open strings ringing. Mute strings you aren’t playing.');
  if (!P.length || P.every((p) => p.sev === 0)) push(0, 'Well played', 'Notes and timing match the score closely. Try a faster tempo, or work on dynamics and tone colour.');
  return P.sort((a, b) => b.sev - a.sev);
}
