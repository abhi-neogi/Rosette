// Rating an exercise take (practice room): timing against the click (or evenness without one), notes in the key,
// skips and repeats in scales, tone (even loudness, clarity, legato, right-hand balance), and practice pointers.
// Ported from the original app's listen.js (analyze, score, pointers); the parity test checks it's identical.

import { clamp, mean, median, midiName, sd } from './dsp';
import { detectOnsets, measureNotes, type HeardNote } from './hear';

export interface Grid {
  /** recording time of the first downbeat */
  first: number;
  beatDur: number;
  /** where notes fall in a beat (the metronome rhythm), e.g. [0, 0.5] */
  positions: readonly number[];
  beats: number;
}
export interface AnalyzeOptions {
  grid?: Grid | null;
  /** recording times of the clicks (to discard their bleed) */
  clicks?: number[];
  /** seconds from the speakers to the microphone and back */
  latency?: number;
  pitchClasses?: Set<number> | null;
  kind?: string;
  /** a stream of notes on every grid slot (scales): gaps and doubled notes count */
  continuous?: boolean;
  /** right-hand pattern, e.g. "i m" */
  rh?: string | null;
  bpm?: number | null;
}
export interface Pointer {
  /** 3 = most important … 0 = a tip */
  sev: number;
  title: string;
  detail: string;
}
export interface Scores {
  timing?: number;
  notes?: number;
  tone?: number;
  overall: number;
  label: string;
}
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Metrics = Record<string, any>;
export type Analysis =
  | { ok: false; reason: 'silent' | 'too-few'; notes: HeardNote[] }
  | { ok: true; notes: HeardNote[]; metrics: Metrics; pointers: Pointer[]; scores: Scores; good: string[] };

export const scoreLabel = (s: number) => (s >= 90 ? 'Excellent' : s >= 78 ? 'Good' : s >= 62 ? 'Getting there' : 'Needs work');

/** Rate an exercise take. x: mono samples, sr: sample rate. */
export function analyze(x: Float32Array, sr: number, opts: AnalyzeOptions = {}): Analysis {
  const det = detectOnsets(x, sr);
  const latency = opts.latency || 0;
  // click times as they reach the microphone (with the same delay as the speakers)
  let notes = measureNotes(
    x,
    sr,
    det,
    (opts.clicks || []).map((c) => c + latency),
  );
  notes.forEach((n) => {
    n.t -= latency;
  });

  // metronome bleed: onsets on a click without a clear guitar pitch
  const clicks = opts.clicks || [];
  if (clicks.length) {
    const kept: HeardNote[] = [];
    notes.forEach((n) => {
      const near = clicks.some((c) => Math.abs(c - n.t) < 0.03);
      const prev = kept[kept.length - 1];
      const samePitch = prev && prev.midi != null && n.midi === prev.midi;
      // a click over silence has no pitch; a click over a ringing note just shows that note's pitch again
      const isClick = near && (n.clarity < 0.6 || !n.f0 || (samePitch && n.lowRise < 1.6));
      if (isClick) {
        if (prev) prev.ioi += n.ioi;
      } else kept.push(n);
    });
    notes = kept;
  }
  // phantom onsets: strings ringing together beat and wobble in loudness, which can look like a pluck.
  // A phantom adds nothing new to the spectrum and is much weaker than a real pluck.
  if (notes.length > 4) {
    const medStrength = median(notes.map((n) => n.strength));
    const kept: HeardNote[] = [];
    notes.forEach((n) => {
      const phantom = n.strength < medStrength * 0.3 && (n.growth == null || n.growth < 0.15);
      if (phantom && kept.length) kept[kept.length - 1].ioi += n.ioi;
      else if (!phantom) kept.push(n);
    });
    notes = kept;
  }
  // ignore anything before the first downbeat (the count-in)
  if (opts.grid) notes = notes.filter((n) => n.t > opts.grid!.first - opts.grid!.beatDur * 0.5);
  if (notes.length < 4) return { ok: false, reason: notes.length ? 'too-few' : 'silent', notes };

  const M: Metrics = {};
  const res = { ok: true as const, notes, metrics: M, pointers: [] as Pointer[], scores: {} as Scores, good: [] as string[] };
  M.count = notes.length;
  M.duration = notes[notes.length - 1].t - notes[0].t;

  // ----- timing -----
  if (opts.grid) {
    const g = opts.grid,
      pos = g.positions;
    const step = g.beatDur * Math.min(...pos.map((p, i) => (pos[i + 1] != null ? pos[i + 1] : 1) - p));
    const tol = Math.max(0.015, Math.min(0.03, step * 0.08));
    const slot = (t: number) => {
      const rel = (t - g.first) / g.beatDur;
      const b = Math.floor(rel);
      let best: { gt: number; beat: number; si: number } | null = null;
      for (const bb of [b - 1, b, b + 1])
        for (let si = 0; si < pos.length; si++) {
          const gt = g.first + (bb + pos[si]) * g.beatDur;
          if (!best || Math.abs(t - gt) < Math.abs(t - best.gt)) best = { gt, beat: bb, si };
        }
      return best!;
    };
    const used = new Map<number, number>();
    notes.forEach((n) => {
      const s = slot(n.t);
      n.dev = n.t - s.gt;
      n.beat = s.beat;
      n.sub = s.si;
      n.bar = Math.floor(s.beat / g.beats) + 1;
      n.beatInBar = (((s.beat % g.beats) + g.beats) % g.beats) + 1;
      n.offGrid = Math.abs(n.dev) > step * 0.38;
      const key = s.beat * 100 + s.si;
      used.set(key, (used.get(key) || 0) + 1);
    });
    const devs = notes.filter((n) => !n.offGrid).map((n) => n.dev! * 1000);
    M.timingMean = mean(devs);
    M.timingSd = sd(devs);
    M.stepMs = step * 1000;
    M.tolMs = tol * 1000;
    M.tight = notes.filter((n) => Math.abs(n.dev!) <= tol).length / notes.length;
    M.loose = notes.filter((n) => Math.abs(n.dev!) <= tol * 2).length / notes.length;
    M.offGrid = notes.filter((n) => n.offGrid).length;
    // drift: slope of deviation over time (ms per 10 s)
    const ts = notes.filter((n) => !n.offGrid);
    if (ts.length > 6) {
      const mx = mean(ts.map((n) => n.t)),
        my = mean(ts.map((n) => n.dev!));
      let num = 0,
        den = 0;
      ts.forEach((n) => {
        num += (n.t - mx) * (n.dev! - my);
        den += (n.t - mx) ** 2;
      });
      M.driftMsPer10s = den > 0 ? (num / den) * 10000 : 0;
    }
    // continuous streams: count empty and doubled slots between the first and last note
    if (opts.continuous) {
      const firstSlot = Math.min(...used.keys()),
        lastSlot = Math.max(...used.keys());
      let missing = 0;
      const gaps: { bar: number; beat: number }[] = [];
      const fb = Math.floor(firstSlot / 100),
        lb = Math.floor(lastSlot / 100);
      for (let b = fb; b <= lb; b++)
        for (let si = 0; si < pos.length; si++) {
          const k = b * 100 + si;
          if (k < firstSlot || k > lastSlot) continue;
          if (!used.has(k)) {
            missing++;
            if (gaps.length < 4) gaps.push({ bar: Math.floor(b / g.beats) + 1, beat: (((b % g.beats) + g.beats) % g.beats) + 1 });
          }
        }
      M.missing = missing;
      M.gapSpots = gaps;
      M.doubled = [...used.values()].filter((v) => v > 1).reduce((s, v) => s + v - 1, 0);
    }
    // strong beats vs off-beats
    const on = notes.filter((n) => n.sub === 0 && !n.offGrid).map((n) => n.dev! * 1000);
    const off = notes.filter((n) => n.sub! > 0 && !n.offGrid).map((n) => n.dev! * 1000);
    if (on.length > 3 && off.length > 3) {
      M.onBeatMean = mean(on);
      M.offBeatMean = mean(off);
    }
    // late arrivals (often position shifts or string crossings)
    M.lateNotes = notes
      .filter((n) => !n.offGrid && n.dev! > tol * 1.6)
      .sort((a, b) => b.dev! - a.dev!)
      .slice(0, 4);
  } else {
    // no click: judge how even the stream itself is
    const iois = notes.slice(1).map((n, i) => n.t - notes[i].t);
    const med = median(iois);
    const steady = iois.filter((v) => v < med * 1.6 && v > med * 0.4);
    M.ioiCv = med > 0 ? sd(steady) / mean(steady) : 0;
    M.pauses = iois.filter((v) => v >= med * 1.6).length;
    M.estBpm = med > 0 ? 60 / med : 0;
    const half = Math.floor(steady.length / 2);
    if (half > 4) M.tempoChange = mean(steady.slice(0, half)) / mean(steady.slice(half)) - 1;
  }

  // ----- pitch -----
  const pitched = notes.filter((n) => n.midi != null && n.clarity >= 0.6);
  M.unclear = notes.length - pitched.length;
  // A guitar tuned about half a semitone off makes in-key notes round to out-of-key neighbours (C major heard
  // as C#, Eb, Bb...). Find the overall tuning shift that best fits the key and, if it clearly explains the
  // notes, grade them as if the guitar were in tune.
  if (opts.pitchClasses && pitched.length >= 6) {
    const pcs = opts.pitchClasses;
    const exact = (n: HeardNote) => n.midi! + n.cents! / 100;
    const fit = (o: number) => pitched.filter((n) => pcs.has(((Math.round(exact(n) - o) % 12) + 12) % 12)).length;
    // among equally good shifts, take the one the notes sit closest to
    const spread = (o: number) =>
      pitched.reduce((s, n) => {
        const r = exact(n) - o;
        return s + (r - Math.round(r)) ** 2;
      }, 0);
    const base = fit(0);
    let best = 0,
      bestFit = base,
      bestSpread = spread(0);
    for (let o = -0.5; o <= 0.501; o += 0.05) {
      const f = fit(o),
        sp = spread(o);
      if (f > bestFit || (f === bestFit && sp < bestSpread)) {
        best = o;
        bestFit = f;
        bestSpread = sp;
      }
    }
    if (Math.abs(best) >= 0.2 && bestFit >= base + Math.max(2, pitched.length * 0.2)) {
      pitched.forEach((n) => {
        const m = exact(n),
          note = Math.round(m - best);
        n.midi = note;
        n.cents = Math.round((m - note) * 100);
      });
      M.tuningCents = Math.round(mean(pitched.map((n) => n.cents!)));
    }
  }
  if (pitched.length) {
    M.lowest = Math.min(...pitched.map((n) => n.midi!));
    M.highest = Math.max(...pitched.map((n) => n.midi!));
    const cents = pitched.map((n) => n.cents!);
    M.centsMean = mean(cents);
    M.centsAbs = mean(cents.map(Math.abs));
  }
  if (opts.pitchClasses && pitched.length) {
    const pcs = opts.pitchClasses;
    const wrong = pitched.filter((n) => !pcs.has(((n.midi! % 12) + 12) % 12));
    M.inKey = 1 - wrong.length / pitched.length;
    M.wrongNotes = wrong.slice(0, 6).map((n) => ({ name: midiName(n.midi!), t: n.t, bar: n.bar, beat: n.beatInBar }));
    wrong.forEach((n) => {
      n.wrong = true;
    });
    if (opts.kind === 'scale') {
      // a skip = a scale note lies between two consecutive notes (small leaps only; bigger ones are restarts)
      let skips = 0,
        repeats = 0;
      M.skipSpots = [];
      M.repeatSpots = [];
      const isPitched = new Set(pitched);
      for (let i = 1; i < notes.length; i++) {
        const a = notes[i - 1],
          b = notes[i];
        // only notes heard one after the other, both clearly
        if (!isPitched.has(a) || !isPitched.has(b)) continue;
        if (b.t - a.t > 1.2) continue; // a break, not a skip
        if (a.wrong || b.wrong) continue; // already reported as a wrong note
        const lo = Math.min(a.midi!, b.midi!),
          hi = Math.max(a.midi!, b.midi!);
        if (hi === lo) {
          repeats++;
          b.repeat = true;
          if (M.repeatSpots.length < 3) M.repeatSpots.push(b);
          continue;
        }
        // a step of 1–2 semitones never leaves a note out (melodic minor allows both F and F#, so E→F# is fine)
        if (hi - lo < 3 || hi - lo > 7) continue;
        let between = false;
        for (let m = lo + 1; m < hi; m++) if (pcs.has(m % 12)) between = true;
        if (between) {
          skips++;
          b.skip = true;
          if (M.skipSpots.length < 3) M.skipSpots.push({ from: a, to: b });
        }
      }
      M.skips = skips;
      M.repeats = repeats;
    }
  }

  // ----- tone -----
  const levels = notes.map((n) => n.level);
  M.levelSd = sd(levels);
  M.levelMean = mean(levels);
  M.weakNotes = notes.filter((n) => n.level < M.levelMean - 9).length;
  M.detached = notes.slice(0, -1).filter((n) => n.sustain < 0.6 && n.ioi > 0.06).length / Math.max(1, notes.length - 1);
  // right-hand balance: alternate notes belong to alternate fingers
  if (opts.rh) {
    const fingers = opts.rh.trim().split(/\s+/);
    if (fingers.length >= 2) {
      const by: Record<string, number[]> = {};
      notes.forEach((n, i) => {
        const f = fingers[i % fingers.length];
        (by[f] = by[f] || []).push(n.level);
      });
      const avg = Object.entries(by)
        .map(([f, l]) => ({ f, l: mean(l) }))
        .sort((a, b) => b.l - a.l);
      if (avg.length >= 2) M.fingerBalance = { loud: avg[0].f, soft: avg[avg.length - 1].f, diff: avg[0].l - avg[avg.length - 1].l };
    }
  }

  score(M, res.scores, opts);
  const p = pointers(M, res.scores, opts);
  res.pointers = p.pointers;
  res.good = p.good;
  return res;
}

function score(M: Metrics, S: Scores, opts: AnalyzeOptions) {
  if (opts.grid) {
    let t = 100 * (0.6 * M.tight + 0.4 * M.loose);
    if (M.missing != null) t -= Math.min(30, M.missing * 5);
    if (M.doubled) t -= Math.min(15, M.doubled * 3);
    S.timing = clamp(Math.round(t), 0, 100);
  } else {
    S.timing = clamp(Math.round(100 * (1 - Math.max(0, M.ioiCv - 0.04) / 0.26)), 0, 100);
  }
  if (M.inKey != null) {
    // penalties per slip, scaled so a long take isn't punished just for being long
    const per = 20 / Math.max(20, M.count - M.unclear);
    const n = 100 * M.inKey - ((M.skips || 0) * 5 + (M.repeats || 0) * 4) * per;
    S.notes = clamp(Math.round(n), 0, 100);
  }
  const clar = 1 - M.unclear / M.count;
  let tone = 100 - Math.max(0, M.levelSd - 2.5) * 7 - (1 - clar) * 60 - M.detached * 25;
  if (M.fingerBalance) tone -= Math.max(0, M.fingerBalance.diff - 2) * 3;
  S.tone = clamp(Math.round(tone), 0, 100);
  const parts = (
    [
      [S.timing, 0.45],
      [S.notes, 0.3],
      [S.tone, 0.25],
    ] as [number | undefined, number][]
  ).filter((p) => p[0] != null) as [number, number][];
  const w = parts.reduce((s, p) => s + p[1], 0);
  S.overall = Math.round(parts.reduce((s, p) => s + p[0] * p[1], 0) / w);
  S.label = scoreLabel(S.overall);
}

function pointers(M: Metrics, S: Scores, opts: AnalyzeOptions) {
  const P: Pointer[] = [];
  const bpm = opts.bpm;
  const at = (n: HeardNote) => (n.bar ? `bar ${n.bar}, beat ${n.beatInBar}` : `${n.t.toFixed(1)} s`);
  const push = (sev: number, title: string, detail: string) => P.push({ sev, title, detail });

  if (opts.grid) {
    const tol = M.tolMs;
    if (Math.abs(M.timingMean) > Math.max(12, tol * 0.6)) {
      if (M.timingMean < 0)
        push(
          2,
          `Rushing: ${Math.round(-M.timingMean)} ms ahead of the click on average`,
          'Rushing usually comes from tension. Relax the right hand and let each click land before you play. Counting the subdivisions out loud helps.',
        );
      else
        push(
          2,
          `Dragging: ${Math.round(M.timingMean)} ms behind the click on average`,
          'Prepare the next finger while the current note sounds, so it is already waiting over its string or fret when the click comes.',
        );
    }
    if (M.timingSd > Math.max(14, tol * 0.9))
      push(
        2,
        `Uneven note spacing (±${Math.round(M.timingSd)} ms)`,
        `Notes land at irregular times. Drop to ${bpm ? Math.round(bpm * 0.85) + ' BPM' : 'a slower tempo'} and switch the rhythm to eighths, then sixteenths, keeping every note exactly on the grid before speeding up again.`,
      );
    if (M.driftMsPer10s != null && Math.abs(M.driftMsPer10s) > 25)
      push(
        1,
        M.driftMsPer10s > 0 ? 'You slow down as the take goes on' : 'You speed up as the take goes on',
        M.driftMsPer10s > 0
          ? 'This is often fatigue or uncertainty in the higher positions. Practise the second half on its own, then join the halves.'
          : 'Excitement or tension builds up. Keep the click loud and listen for it on every beat, not just at the start.',
      );
    if (M.onBeatMean != null && Math.abs(M.offBeatMean - M.onBeatMean) > Math.max(15, tol * 0.8))
      push(
        1,
        M.offBeatMean < M.onBeatMean ? 'Off-beat notes come early' : 'Off-beat notes come late',
        "The notes between clicks are not evenly spaced. Turn on the sub-division clicks (eighths or sixteenths) so you can hear every note's place.",
      );
    if (M.lateNotes && M.lateNotes.length >= 2)
      push(
        1,
        'Late arrivals at ' +
          M.lateNotes
            .slice(0, 3)
            .map((n: HeardNote) => (n.midi != null ? midiName(n.midi) + ' (' : '(') + at(n) + ')')
            .join(', '),
        'These are usually position shifts or string crossings. Practise just the two notes around each spot: shift early and lightly, guiding along the string with the leading finger.',
      );
    if (M.missing >= 1)
      push(
        2,
        `${M.missing} gap${M.missing > 1 ? 's' : ''} in the stream` +
          (M.gapSpots.length
            ? ' (first at ' +
              M.gapSpots
                .map((g: { bar: number; beat: number }) => `bar ${g.bar} beat ${g.beat}`)
                .slice(0, 2)
                .join(', ') +
              ')'
            : ''),
        'Some grid slots had no note: a hesitation or a note too quiet to hear. Keep going through mistakes, and check those spots slowly.',
      );
    if (M.doubled > 1)
      push(
        1,
        `${M.doubled} extra notes`,
        'Some slots had two notes: a double pluck, a slurred or ringing open string, or a finger catching the next string. Mute strings you are not using.',
      );
  } else {
    if (M.ioiCv > 0.12)
      push(
        2,
        `Uneven note spacing (${Math.round(M.ioiCv * 100)}% variation)`,
        'Without a click the notes drift apart. Turn the metronome on at about ' + Math.round(M.estBpm * 0.9) + ' notes per minute and lock in.',
      );
    if (M.tempoChange != null && Math.abs(M.tempoChange) > 0.08)
      push(
        1,
        M.tempoChange > 0 ? 'Speeding up' : 'Slowing down',
        'Your tempo changed by ' + Math.round(Math.abs(M.tempoChange) * 100) + '% from the first half to the second. Use the metronome to hold it steady.',
      );
  }

  if (M.tuningCents != null)
    push(
      3,
      `Your guitar sounds about ${Math.abs(M.tuningCents)} cents ${M.tuningCents > 0 ? 'sharp' : 'flat'}: tune it before the next take`,
      'Most notes landed between two pitches, so they sounded like the wrong notes. This take was graded as if the guitar were in tune. Tune every string with a tuner, then record again.',
    );
  if (M.wrongNotes && M.wrongNotes.length)
    push(
      3,
      `${Math.round((1 - M.inKey) * 100)}% of notes outside the key: ` +
        M.wrongNotes
          .slice(0, 4)
          .map((w: { name: string; bar?: number }) => w.name + (w.bar ? ' (bar ' + w.bar + ')' : ''))
          .join(', '),
      'Check those notes against the book, play the passage slowly, and say each note name out loud. If the guitar is out of tune, tune it first.',
    );
  if (M.skips >= 1)
    push(
      2,
      `${M.skips} skipped scale step${M.skips > 1 ? 's' : ''}: ` +
        M.skipSpots.map((k: { from: HeardNote; to: HeardNote }) => midiName(k.from.midi!) + '→' + midiName(k.to.midi!) + (k.to.bar ? ' (bar ' + k.to.bar + ')' : '')).join(', '),
      "A note went missing between neighbours: a left-hand finger didn't land, or the right hand skipped a string. Play the scale slowly in quarter notes and watch each finger land.",
    );
  if (M.repeats >= 1)
    push(
      2,
      `${M.repeats} repeated note${M.repeats > 1 ? 's' : ''} in the scale: ` +
        M.repeatSpots.map((n: HeardNote) => midiName(n.midi!) + (n.bar ? ' (bar ' + n.bar + ')' : '')).join(', '),
      'The same pitch sounded twice in a row, which is usually a wrong fret or a double pluck. Check the fingering in the book at that spot.',
    );
  if (M.unclear > Math.max(1, M.count * 0.08))
    push(
      2,
      `${M.unclear} notes sounded unclear (buzz or muted)`,
      'Press just behind the fret with the fingertip upright, keep the left thumb low behind the neck, and make sure no other finger touches the string.',
    );
  if (M.tuningCents == null && M.centsMean != null && Math.abs(M.centsMean) > 14)
    push(
      1,
      `Notes are ${M.centsMean > 0 ? 'sharp' : 'flat'} by ${Math.round(Math.abs(M.centsMean))} cents on average`,
      M.centsMean > 0
        ? 'Pressing too hard or pushing the string sideways raises the pitch. Use only as much pressure as a clean note needs. Also check your tuning.'
        : 'The guitar may be tuned low. Check it with a tuner.',
    );
  if (M.fingerBalance && M.fingerBalance.diff > 3)
    push(
      2,
      `Right-hand ${M.fingerBalance.loud} is ${M.fingerBalance.diff.toFixed(1)} dB louder than ${M.fingerBalance.soft}`,
      `Play the scale slowly with rest strokes on ${M.fingerBalance.soft} only, matching the sound of ${M.fingerBalance.loud}, then alternate again. Segovia asks for each scale in all seven finger patterns for this reason.`,
    );
  else if (M.levelSd > 4.5)
    push(
      1,
      `Uneven volume (±${M.levelSd.toFixed(1)} dB)`,
      'Some notes jump out and others disappear. Aim for one steady volume: slow down and listen to each note as it sounds.',
    );
  if (M.detached > 0.3 && opts.kind !== 'study')
    push(
      1,
      `${Math.round(M.detached * 100)}% of notes stop before the next one`,
      "Keep each left-hand finger down until the next note sounds, and don't let the right hand land on the string early. Scales should sound legato.",
    );

  P.sort((a, b) => b.sev - a.sev);
  // praise what went well, so pointers aren't only problems
  const good: string[] = [];
  if (opts.grid && M.tight > 0.85) good.push('Notes sit right on the click');
  if (M.inKey === 1) good.push('Every note was in the key');
  if (M.levelSd < 3 && M.count > 8) good.push('Very even volume');
  if (M.fingerBalance && M.fingerBalance.diff <= 1.5) good.push(`${M.fingerBalance.loud} and ${M.fingerBalance.soft} are balanced`);
  if (S.overall >= 90 && bpm && !P.some((p) => p.sev >= 2)) good.push(`Ready for a faster tempo: try ${Math.round(bpm + Math.max(2, bpm * 0.04))} BPM`);
  if (S.overall < 62 && bpm)
    P.push({
      sev: 0,
      title: `Try ${Math.round(bpm * 0.85)} BPM`,
      detail: 'Getting it clean at a slower tempo first, then building up, saves time compared with repeating mistakes at full speed.',
    });
  return { pointers: P.slice(0, 6), good };
}
