// Learning mode: one recording of the same bars played several times, split into passes, each rated, then read
// together. The synthetic guitar plays three passes with planted mistakes the analysis must find.

import { describe, expect, it } from 'vitest';

import {
  analyseLearning,
  expectedEvents,
  freePassWindows,
  guitarParts,
  metronomePassWindows,
  parseMusicXml,
  ratePiece,
  slicePass,
  type PieceRating,
} from '../src';
import { note, score } from './helpers';
import { Take, rng } from './synth';

const SR = 44100;
const tune = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'B4', 'A4', 'G4', 'F4', 'E4', 'D4', 'C4', 'E4', 'G4', 'E4', 'C4', 'D4', 'F4', 'A4', 'G4', 'E4'];
const part = guitarParts(
  parseMusicXml(score({ bars: Array.from({ length: 6 }, (_, b) => tune.slice(b * 4, b * 4 + 4).map((p) => note({ pitch: p, dur: 1 })).join('')) })),
).parts[0];
const ms = part.measures;
const events = expectedEvents(part, ms[0].start, ms[5].start + ms[5].length);

/** three passes of bars 1–6 at ♩ = 100 with a bar's rest between; bar 4 never played, bar 2 wrong in pass 1 only */
function session(rest: boolean) {
  const spq = 0.6,
    lead = 1.2,
    latency = 0.03,
    passSecs = 24 * spq,
    restSecs = rest ? 4 * spq : 0;
  const starts = [0, 1, 2].map((k) => lead + k * (passSecs + restSecs));
  const take = new Take(starts[2] + passSecs + 2, SR, 3);
  const r = rng(9);
  const clicks: number[] = [];
  for (let t = lead - 4 * spq; t < starts[2] + passSecs; t += spq) {
    clicks.push(t);
    take.click(t + latency, 0.05);
  }
  starts.forEach((at, k) => {
    for (const e of events) {
      if (e.barIdx === 3) continue;
      const midi = e.barIdx === 1 && k === 0 ? e.midis[0] + 2 : e.midis[0];
      take.pluck({ t: at + (e.q - events[0].q) * spq + latency + (r() - 0.5) * 0.012, midi, dur: 0.5, vel: 0.22 });
    }
  });
  take.noise(0.001);
  return { take: { samples: take.x, sr: SR }, starts, passSecs, clicks, spq, latency };
}

describe('learning mode', () => {
  it('splits a metronome recording into passes and finds what went wrong', () => {
    const s = session(true);
    const wins = metronomePassWindows(s.starts, s.passSecs, true, s.take.samples.length / SR);
    expect(wins).toHaveLength(3);
    const ratings: PieceRating[] = wins.map((w) => {
      const p = slicePass(s.take, w, s.clicks);
      return ratePiece(p.take, events, { mode: 'metronome', latency: s.latency, bars: ms, bpm: 100, spq: s.spq, start: p.start, clicks: p.clicks });
    });
    ratings.forEach((r) => expect(r.ok).toBe(true));
    const level = (k: number, idx: number) => (ratings[k] as Extract<PieceRating, { ok: true }>).bars.find((b) => b.idx === idx)!.level;
    for (let k = 0; k < 3; k++) {
      expect(level(k, 3)).toBe('poor'); // never played
      expect(level(k, 0)).toBe('good');
    }
    expect(level(0, 1)).not.toBe('good'); // wrong notes in pass 1
    expect(level(2, 1)).toBe('good');

    const a = analyseLearning(ratings, { mode: 'metronome', bpm: 100 });
    expect(a.rated).toBe(3);
    expect(a.trouble).toEqual(['bar 4']);
    expect(a.focus).toEqual({ a: 2, b: 4 });
    expect(a.bars.find((b) => b.idx === 3)!.kind).toBe('trouble');
    expect(a.bars.find((b) => b.idx === 1)!.kind).toBe('improved');
    expect(a.bars.find((b) => b.idx === 0)!.kind).toBe('solid');
    expect(a.advice[0].sev).toBe(2);
    expect(a.advice[0].title).toContain('bar 4');
    expect(a.advice[0].title).toContain('3 of 3');
    expect(a.last).toBeGreaterThanOrEqual(a.first);
  });

  it('rates passes played straight on, with no rest', () => {
    const s = session(false);
    const wins = metronomePassWindows(s.starts, s.passSecs, false, s.take.samples.length / SR);
    const ratings = wins.map((w) => {
      const p = slicePass(s.take, w, s.clicks);
      return ratePiece(p.take, events, { mode: 'metronome', latency: s.latency, bars: ms, bpm: 100, spq: s.spq, start: p.start, clicks: p.clicks });
    });
    const a = analyseLearning(ratings, { mode: 'metronome', bpm: 100 });
    expect(a.rated).toBe(3);
    expect(a.trouble).toEqual(['bar 4']);
  });

  it('leaves out a pass the recording stopped in', () => {
    expect(metronomePassWindows([1, 11, 21], 9, true, 25)).toHaveLength(2);
    expect(metronomePassWindows([1, 10, 19], 9, false, 40).map((w) => [w.from, w.to])).toEqual([
      [0, 10.12],
      [9.88, 19.12],
      [18.88, 29.5],
    ]);
  });

  it('splits a free recording where "Next pass" was pressed', () => {
    expect(freePassWindows([10, 20.5], 31)).toEqual([
      { from: 0, to: 10.25 },
      { from: 9.85, to: 20.75 },
      { from: 20.35, to: 31 },
    ]);
    expect(freePassWindows([10, 10.4], 20)).toHaveLength(2); // a double press doesn't make an empty pass
  });

  it('reads the trend and suggests the next tempo', () => {
    const fake = (overall: number, poorBar?: number): PieceRating => ({
      ok: true,
      mode: 'metronome',
      expected: 20,
      heard: 20,
      metrics: { hit: 20, near: 0, unclear: 0, wrong: 0, missed: 0, extra: 0, timingMean: 40, timingSd: 20 },
      scores: { notes: overall, timing: overall, tone: overall, overall, label: '' },
      bars: [0, 1, 2].map((idx) => ({ idx, bar: String(idx + 1), n: 4, hit: 4, near: 0, missed: 0, wrong: 0, wrongNotes: [], devMs: 40, bpm: null, score: idx === poorBar ? 40 : 95, level: idx === poorBar ? 'poor' : 'good' })),
      pointers: [{ sev: 1, title: 'Dragging: 40 ms behind the click', text: '' }],
      events: [],
    });
    const up = analyseLearning([fake(70, 1), fake(80), fake(92)], { mode: 'metronome', bpm: 80 });
    expect(up.trend).toBe('improving');
    expect(up.bars[1].kind).toBe('improved');
    expect(up.advice.some((x) => x.title.startsWith('Behind the click in 3 of 3'))).toBe(true);
    expect(up.recurring[0].count).toBe(3);

    const down = analyseLearning([fake(90), fake(80), fake(70)], { mode: 'metronome', bpm: 80 });
    expect(down.trend).toBe('declining');
    expect(down.advice[0].title).toContain('fell');

    const great = analyseLearning([fake(90), fake(91), fake(92)], { mode: 'metronome', bpm: 80 });
    expect(great.advice.find((x) => x.title === 'Ready to go faster')!.text).toContain('♩ = 85');

    const failed = analyseLearning([{ ok: false, reason: 'silent' }, fake(90)], { mode: 'metronome', bpm: 80 });
    expect(failed.rated).toBe(1);
    expect(failed.passes[0]).toMatchObject({ ok: false, reason: 'nothing heard' });
  });
});
