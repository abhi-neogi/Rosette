// Learning mode: the same bars played several times in one recording, each pass rated like a take of a piece
// (rate.ts), then read together. One take says how a run went; several say what is reliable, what keeps going
// wrong, and whether the playing got better or worse as the session went on.

import { mean, sd } from './dsp';
import type { BarRating, PieceRating } from './rate';

type Rated = Extract<PieceRating, { ok: true }>;
type Level = BarRating['level'];

export interface PassSummary {
  /** 1-based */
  pass: number;
  ok: boolean;
  /** why a pass couldn't be rated */
  reason?: string;
  overall?: number;
  notes?: number;
  timing?: number;
  tone?: number;
  label?: string;
  /** right note groups out of the expected */
  hit?: number;
  expected?: number;
  /** metronome: average timing (ms, + late) and its spread */
  timingMean?: number | null;
  timingSd?: number | null;
  /** your tempo (free), or the tempo played at */
  bpm?: number | null;
}

export interface BarAcrossPasses {
  idx: number;
  bar: string;
  /** one per pass; null where the pass wasn't rated */
  levels: (Level | null)[];
  scores: (number | null)[];
  mean: number;
  /** solid: good every time · shaky: mixed · trouble: weak in most passes · improved / slipped: changed over the session */
  kind: 'solid' | 'shaky' | 'trouble' | 'improved' | 'slipped';
  missed: number;
  wrong: number;
  /** the wrong notes heard most often, e.g. "F♯4 for G4" */
  wrongNotes: string[];
  /** metronome: average timing in this bar over the passes (ms, + late) */
  devMs: number | null;
}

export interface LearningAdvice {
  /** 0 good news · 1 worth knowing · 2 work on it */
  sev: number;
  title: string;
  text: string;
}

export interface LearningAnalysis {
  mode: 'metronome' | 'free';
  passes: PassSummary[];
  rated: number;
  average: { overall: number; notes: number; timing: number; tone: number };
  first: number;
  last: number;
  best: number;
  /** the pass with the best overall score (1-based) */
  bestPass: number;
  trend: 'improving' | 'steady' | 'declining' | 'uneven';
  bars: BarAcrossPasses[];
  /** stretches of bars that were weak in most passes, e.g. "bars 9–10" */
  trouble: string[];
  /** the weakest stretch to loop next (bar indexes), if there is one */
  focus: { a: number; b: number } | null;
  /** the take's pointers that came up in more than one pass */
  recurring: { title: string; count: number; text: string }[];
  advice: LearningAdvice[];
}

const round = (x: number) => Math.round(x);
const r5 = (x: number) => Math.max(20, Math.round(x / 5) * 5);

/** Least-squares slope of ys against 0, 1, 2… (points per pass). */
function slope(ys: number[]) {
  if (ys.length < 2) return 0;
  const mx = (ys.length - 1) / 2,
    my = mean(ys);
  let num = 0,
    den = 0;
  ys.forEach((y, i) => {
    num += (i - mx) * (y - my);
    den += (i - mx) ** 2;
  });
  return den ? num / den : 0;
}

/** Consecutive bar indexes as "bar 5" / "bars 9–11". */
function stretches(list: BarAcrossPasses[]) {
  const out: { a: BarAcrossPasses; b: BarAcrossPasses }[] = [];
  for (const x of list) {
    const last = out[out.length - 1];
    if (last && x.idx === last.b.idx + 1) last.b = x;
    else out.push({ a: x, b: x });
  }
  return out;
}
const named = (s: { a: BarAcrossPasses; b: BarAcrossPasses }) => (s.a === s.b ? 'bar ' + s.a.bar : 'bars ' + s.a.bar + '–' + s.b.bar);

function classify(levels: (Level | null)[], scores: (number | null)[]): BarAcrossPasses['kind'] {
  const L = levels.filter((x): x is Level => x != null);
  const S = scores.filter((x): x is number => x != null);
  const good = L.filter((x) => x === 'good').length,
    poor = L.filter((x) => x === 'poor').length,
    weak = L.length - good;
  if (good === L.length) return 'solid';
  if (L.length >= 3) {
    const half = Math.ceil(L.length / 2);
    const early = mean(S.slice(0, half)),
      late = mean(S.slice(-half));
    // came together: weak at first, good by the end (or the reverse)
    if (L[L.length - 1] === 'good' && L[0] !== 'good' && late - early >= 15) return 'improved';
    if (L[0] === 'good' && L[L.length - 1] !== 'good' && early - late >= 15) return 'slipped';
  } else if (L.length === 2) {
    if (L[0] !== 'good' && L[1] === 'good') return 'improved';
    if (L[0] === 'good' && L[1] !== 'good') return 'slipped';
  }
  if (weak > L.length / 2 && (poor > 0 || weak === L.length)) return 'trouble';
  return 'shaky';
}

/**
 * Reads the passes of a learning session together. `ratings[k]` is pass k+1's rating (rate.ts). `bpm` is the
 * metronome's tempo (metronome mode), used to suggest the next tempo.
 */
export function analyseLearning(ratings: PieceRating[], o: { mode: 'metronome' | 'free'; bpm?: number | null }): LearningAnalysis {
  const passes: PassSummary[] = ratings.map((r, k) =>
    r.ok
      ? {
          pass: k + 1,
          ok: true,
          overall: r.scores.overall,
          notes: r.scores.notes,
          timing: r.scores.timing,
          tone: r.scores.tone,
          label: r.scores.label,
          hit: r.metrics.hit,
          expected: r.expected,
          timingMean: o.mode === 'metronome' ? (r.metrics.timingMean ?? null) : null,
          timingSd: o.mode === 'metronome' ? (r.metrics.timingSd ?? null) : null,
          bpm: o.mode === 'metronome' ? (o.bpm ?? null) : (r.metrics.bpm ?? null),
        }
      : {
          pass: k + 1,
          ok: false,
          reason: r.reason === 'silent' ? 'nothing heard' : r.reason === 'quiet' ? 'too few notes heard' : 'too short',
        },
  );
  const ok = ratings.map((r) => (r.ok ? r : null));
  const rated = ok.filter((r): r is Rated => !!r);
  const empty: LearningAnalysis = {
    mode: o.mode,
    passes,
    rated: rated.length,
    average: { overall: 0, notes: 0, timing: 0, tone: 0 },
    first: 0,
    last: 0,
    best: 0,
    bestPass: 0,
    trend: 'steady',
    bars: [],
    trouble: [],
    focus: null,
    recurring: [],
    advice: [],
  };
  if (!rated.length) return empty;

  const overall = rated.map((r) => r.scores.overall);
  const avg = (f: (r: Rated) => number) => round(mean(rated.map(f)));
  const average = { overall: avg((r) => r.scores.overall), notes: avg((r) => r.scores.notes), timing: avg((r) => r.scores.timing), tone: avg((r) => r.scores.tone) };
  const first = overall[0],
    last = overall[overall.length - 1],
    best = Math.max(...overall);
  const bestPass = passes.find((p) => p.ok && p.overall === best)!.pass;
  const s = slope(overall),
    spread = sd(overall);
  const trend: LearningAnalysis['trend'] =
    rated.length < 2
      ? 'steady'
      : s >= 2.5 && last - first >= 5
        ? 'improving'
        : s <= -2.5 && first - last >= 5
          ? 'declining'
          : spread >= 8
            ? 'uneven'
            : 'steady';

  // ----- bar by bar, across the passes -----
  const byIdx = new Map<number, BarAcrossPasses & { devs: number[]; wn: Map<string, number> }>();
  ok.forEach((r, k) => {
    if (!r) return;
    for (const b of r.bars) {
      if (!byIdx.has(b.idx))
        byIdx.set(b.idx, { idx: b.idx, bar: b.bar, levels: ratings.map(() => null), scores: ratings.map(() => null), mean: 0, kind: 'solid', missed: 0, wrong: 0, wrongNotes: [], devMs: null, devs: [], wn: new Map() }); // prettier-ignore
      const x = byIdx.get(b.idx)!;
      x.levels[k] = b.level;
      x.scores[k] = Math.max(0, b.score);
      x.missed += b.missed;
      x.wrong += b.wrong;
      if (b.n > b.missed) x.devs.push(b.devMs);
      for (const w of b.wrongNotes) {
        const key = w.heard + ' for ' + w.want;
        x.wn.set(key, (x.wn.get(key) ?? 0) + 1);
      }
    }
  });
  const bars: BarAcrossPasses[] = [...byIdx.values()]
    .sort((a, b) => a.idx - b.idx)
    .map(({ devs, wn, ...x }) => ({
      ...x,
      mean: round(mean(x.scores.filter((v): v is number => v != null))),
      kind: classify(x.levels, x.scores),
      devMs: o.mode === 'metronome' && devs.length ? round(mean(devs)) : null,
      wrongNotes: [...wn.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([k, n]) => (n > 1 ? `${k} (${n}×)` : k)),
    }));
  const troubleBars = bars.filter((b) => b.kind === 'trouble');
  const troubleRuns = stretches(troubleBars);
  const trouble = troubleRuns.map(named);
  // the stretch to loop next: the weakest trouble stretch (lowest average), widened by a bar each side so it joins up
  let focus: LearningAnalysis['focus'] = null;
  if (troubleRuns.length) {
    const worst = troubleRuns
      .map((t) => ({ t, m: mean(troubleBars.filter((b) => b.idx >= t.a.idx && b.idx <= t.b.idx).map((b) => b.mean)) }))
      .sort((a, b) => a.m - b.m)[0].t;
    const lo = bars[0].idx,
      hi = bars[bars.length - 1].idx;
    focus = { a: Math.max(lo, worst.a.idx - 1), b: Math.min(hi, worst.b.idx + 1) };
  }

  // ----- the takes' pointers that kept coming back -----
  const seen = new Map<string, { title: string; count: number; text: string; sev: number }>();
  for (const r of rated)
    for (const p of r.pointers) {
      if (p.sev < 1) continue;
      const key = p.title.replace(/\d+(\.\d+)?/g, '#');
      const x = seen.get(key);
      if (x) {
        x.count++;
        x.text = p.text;
      } else seen.set(key, { title: p.title, count: 1, text: p.text, sev: p.sev });
    }
  const recurring = [...seen.values()]
    .filter((x) => x.count > 1)
    .sort((a, b) => b.count - a.count || b.sev - a.sev)
    .map(({ title, count, text }) => ({ title, count, text }));

  // ----- advice -----
  const A: LearningAdvice[] = [];
  const n = rated.length;
  const bpm = o.mode === 'metronome' ? (o.bpm ?? null) : round(mean(rated.map((r) => r.metrics.bpm || 0).filter(Boolean))) || null;
  for (const t of troubleRuns.slice(0, 3)) {
    const these = troubleBars.filter((b) => b.idx >= t.a.idx && b.idx <= t.b.idx);
    const weakIn = Math.max(...these.map((b) => b.levels.filter((l) => l && l !== 'good').length));
    const missed = these.reduce((s, b) => s + b.missed, 0),
      wrong = these.reduce((s, b) => s + b.wrong, 0);
    const devs = these.map((b) => b.devMs).filter((d): d is number => d != null);
    const dev = devs.length ? round(mean(devs)) : 0;
    const what: string[] = [];
    if (missed) what.push(`${missed} note group${missed === 1 ? '' : 's'} not heard`);
    if (wrong) {
      const w = these.flatMap((b) => b.wrongNotes).slice(0, 2);
      what.push(`${wrong} different note${wrong === 1 ? '' : 's'}` + (w.length ? ` (${w.join(', ')})` : ''));
    }
    if (o.mode === 'metronome' && Math.abs(dev) >= 50) what.push(`${dev > 0 ? 'late' : 'early'} by ${Math.abs(dev)} ms on average`);
    A.push({
      sev: 2,
      title: `Weak in ${weakIn} of ${n} passes: ${named(t)}`,
      text:
        (what.length ? 'Over the session: ' + what.join(', ') + '. ' : '') +
        `Loop ${named(t)} on its own${bpm ? ` at about ♩ = ${r5(bpm * 0.8)}` : ' slowly'}, then join it to the bar before and after.`,
    });
  }
  const shaky = bars.filter((b) => b.kind === 'shaky');
  if (shaky.length)
    A.push({
      sev: 1,
      title: `Hit and miss: ${stretches(shaky).slice(0, 4).map(named).join(', ')}`,
      text: 'Good in some passes and not in others. These bars are nearly there; slow, careful repetitions make them reliable.',
    });
  const slipped = bars.filter((b) => b.kind === 'slipped');
  if (trend === 'declining')
    A.push({
      sev: 2,
      title: `Scores fell during the session (${first} → ${last})`,
      text: 'The later passes were weaker: usually tiredness or wandering attention. Take a short break, and try sessions of two or three focused passes.',
    });
  else if (slipped.length)
    A.push({
      sev: 1,
      title: `Slipped later on: ${stretches(slipped).slice(0, 4).map(named).join(', ')}`,
      text: 'Good at first, weaker in the last passes. Keep your attention on these bars as you repeat them.',
    });
  const improved = bars.filter((b) => b.kind === 'improved');
  if (trend === 'improving')
    A.push({
      sev: 0,
      title: `You improved over the session (${first} → ${last})`,
      text: improved.length ? `${stretches(improved).slice(0, 4).map(named).join(', ')} came together as you went.` : 'Each pass was better than the one before.',
    });
  else if (improved.length)
    A.push({ sev: 0, title: `Came together: ${stretches(improved).slice(0, 4).map(named).join(', ')}`, text: 'Weak at first, good by the last pass.' });

  if (o.mode === 'metronome') {
    const means = rated.map((r) => r.metrics.timingMean).filter((x): x is number => x != null);
    const late = means.filter((x) => x >= 25).length,
      early = means.filter((x) => x <= -25).length;
    if (means.length && late >= Math.ceil(means.length * 0.6))
      A.push({ sev: 1, title: `Behind the click in ${late} of ${means.length} passes`, text: `On average ${round(mean(means))} ms late (dragging). Listen ahead and place each note on the click, not after it.` });
    else if (means.length && early >= Math.ceil(means.length * 0.6))
      A.push({ sev: 1, title: `Ahead of the click in ${early} of ${means.length} passes`, text: `On average ${-round(mean(means))} ms early (rushing). Let each beat arrive; feel the space before the next note.` });
  } else {
    const tempos = rated.map((r) => r.metrics.bpm).filter((x): x is number => !!x);
    if (tempos.length >= 2) {
      const ts = slope(tempos);
      if (Math.abs(ts) >= 2 && Math.abs(tempos[tempos.length - 1] - tempos[0]) >= 5)
        A.push({
          sev: 1,
          title: `Your tempo ${ts > 0 ? 'crept up' : 'dropped'}: ♩ ≈ ${tempos.join(' → ')}`,
          text: ts > 0 ? 'Getting faster as the bars feel familiar is natural, but pick a tempo and keep it so the hard bars get the same care.' : 'Slowing down over the session can mean tiredness, or that the hard bars set the pace.',
        });
    }
  }

  // the next tempo
  const allGood = rated.every((r) => r.scores.overall >= 80);
  if (average.overall >= 85 && allGood && !troubleRuns.length)
    A.push({
      sev: 0,
      title: 'Ready to go faster',
      text: bpm ? `Every pass was strong. Next time try ♩ = ${r5(bpm * 1.07)}, or add the next bars.` : 'Every pass was strong. Next time try a little faster, or add the next bars.',
    });
  else if (average.overall < 65)
    A.push({
      sev: 2,
      title: 'Slow down for now',
      text: bpm
        ? `At this tempo the notes aren't settled yet. Try ♩ = ${r5(bpm * 0.85)} until every pass scores over 75, then speed up again.`
        : 'The notes aren’t settled yet. Play slower until every pass is clean, then speed up again.',
    });
  if (!A.length) A.push({ sev: 0, title: 'Consistent', text: 'Your passes were much alike. Keep the tempo and repeat until every bar is green.' });
  A.sort((a, b) => b.sev - a.sev);

  return { ...empty, average, first, last, best, bestPass, trend, bars, trouble, focus, recurring, advice: A };
}

// ---------- one recording, several passes ----------

/** A pass's part of the recording (seconds from the take's start). `at` is when its bars begin (metronome). */
export interface PassWindow {
  from: number;
  to: number;
  at?: number;
}

/**
 * Where each pass is in a metronome recording. `starts` are the passes' first beats (seconds into the take), `secs`
 * how long the bars take. With a rest between passes a window runs from just after the previous pass (its
 * count-in included, like a single take's); straight on, the windows meet at the bar line with a small overlap.
 * A pass the recording stopped in the middle of is left out.
 */
export function metronomePassWindows(starts: number[], secs: number, rest: boolean, takeSecs: number): PassWindow[] {
  const out: PassWindow[] = [];
  starts.forEach((at, k) => {
    const end = at + secs;
    if (end > takeSecs + 0.05) return;
    const prevEnd = k ? starts[k - 1] + secs : 0;
    const from = k === 0 ? 0 : rest ? prevEnd + 0.3 : Math.max(0, at - 0.12);
    const next = starts[k + 1];
    const to = Math.min(takeSecs, next == null ? end + 1.5 : rest ? end + Math.min(0.6, (next - end) / 2) : end + 0.12);
    out.push({ from, to, at });
  });
  return out;
}

/** Where each pass is in a free recording: `marks` are the times "Next pass" was pressed, and the take's end. */
export function freePassWindows(marks: number[], takeSecs: number): PassWindow[] {
  const ends = [...marks.filter((m) => m > 0 && m < takeSecs), takeSecs].sort((a, b) => a - b);
  const out: PassWindow[] = [];
  let from = 0;
  for (const end of ends) {
    if (end - from >= 1) out.push({ from: Math.max(0, from - 0.15), to: Math.min(takeSecs, end + 0.25) });
    from = end;
  }
  return out;
}

/** The part of a take (and of its clicks and start time) inside a window, ready for ratePiece. */
export function slicePass(take: { samples: Float32Array; sr: number }, w: PassWindow, clicks?: number[]) {
  const s0 = Math.max(0, Math.round(w.from * take.sr)),
    s1 = Math.min(take.samples.length, Math.round(w.to * take.sr));
  const off = s0 / take.sr;
  return {
    take: { samples: take.samples.subarray(s0, s1), sr: take.sr },
    start: w.at != null ? w.at - off : undefined,
    clicks: clicks?.filter((c) => c >= off && c <= w.to).map((c) => c - off),
  };
}
