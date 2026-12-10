// Your tempo in a free take comes from the bars you were heard playing. Stopping early leaves the rest of the
// chosen bars unplayed: they get no tempo, and a few sounds after stopping don't move it.

import { describe, expect, it } from 'vitest';

import { expectedEvents, guitarParts, parseMusicXml, ratePiece } from '../src';
import { note, score } from './helpers';
import { Take, rng } from './synth';

const SR = 44100;
const tune = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'B4', 'A4', 'G4', 'F4', 'E4', 'D4', 'C4', 'E4'];
const part = guitarParts(
  parseMusicXml(
    score({
      bars: Array.from({ length: 16 }, (_, b) =>
        [0, 1, 2, 3].map((i) => note({ pitch: tune[(b * 4 + i) % 16], dur: 1 })).join(''),
      ),
    }),
  ),
).parts[0];
const ms = part.measures;
const events = expectedEvents(part, ms[0].start, ms[15].start + ms[15].length);

/** bars 1–5 of 16 at ♩ = 80, then stop; `after`: sounds once stopped (`inScore`: pitches from later bars) */
function earlyStop(after: number, inScore: boolean) {
  const spq = 0.75,
    lead = 1.5,
    end = lead + 20 * spq;
  const take = new Take(end + 3, SR, 3);
  const r = rng(3);
  for (const e of events.filter((e) => e.barIdx < 5))
    take.pluck({ t: lead + (e.q - events[0].q) * spq + (r() - 0.5) * 0.02, midi: e.midis[0], dur: 0.6, vel: 0.22 });
  for (let k = 0; k < after; k++)
    take.pluck({
      t: end + 0.4 + k * (inScore ? 0.12 : 0.5),
      midi: inScore ? events[(20 + k * 3) % events.length].midis[0] : 40 + k * 7,
      dur: 0.3,
      vel: 0.15,
    });
  take.noise(0.001);
  const res = ratePiece({ samples: take.x, sr: SR }, events, { mode: 'free', latency: 0, bars: ms });
  if (!res.ok) throw new Error('not rated: ' + res.reason);
  return res;
}

describe('tempo of a free take stopped early', () => {
  it('comes from the bars played, and the bars not played have none', () => {
    const res = earlyStop(0, false);
    expect(res.metrics.bpm).toBe(80);
    expect(res.bars.filter((b) => b.idx < 5).every((b) => b.bpm === 80)).toBe(true);
    expect(res.bars.filter((b) => b.idx >= 5).every((b) => b.bpm == null)).toBe(true);
  });

  it.each([
    ['knocks', 3, false],
    ['notes of later bars ringing on', 6, true],
    ['a quick run of notes from later bars', 12, true],
  ] as const)('is not moved by %s after stopping', (_, n, inScore) => {
    const res = earlyStop(n, inScore);
    expect(res.metrics.bpm).toBe(80);
    expect(res.bars.filter((b) => b.idx >= 7).every((b) => b.bpm == null)).toBe(true);
  });
});

// an arpeggio study: the same few pitches in every bar, as in most guitar studies. Matched by pitch alone, a few
// bars of it fit anywhere in the piece.
const arp = ['C3', 'G3', 'C4', 'E4', 'G4', 'E4', 'C4', 'G3'];
const studyPart = guitarParts(
  parseMusicXml(
    score({ bars: Array.from({ length: 16 }, () => arp.map((p) => note({ pitch: p, dur: 0.5 })).join('')) }),
  ),
).parts[0];
const studyBars = studyPart.measures;
const studyEvents = expectedEvents(studyPart, studyBars[0].start, studyBars[15].start + studyBars[15].length);

describe('tempo of a repeating study stopped early', () => {
  it.each([3, 5, 8])('is the tempo played after %i of 16 bars, not the piece squeezed into the take', (played) => {
    const spq = 0.75, // ♩ = 80
      lead = 1.5;
    const take = new Take(lead + played * 4 * spq + 2, SR, 5);
    const r = rng(11);
    for (const e of studyEvents.filter((e) => e.barIdx < played))
      take.pluck({
        t: lead + (e.q - studyEvents[0].q) * spq + (r() - 0.5) * 0.02,
        midi: e.midis[0],
        dur: 0.8,
        vel: 0.2,
      });
    take.noise(0.001);
    const res = ratePiece({ samples: take.x, sr: SR }, studyEvents, { mode: 'free', latency: 0, bars: studyBars });
    if (!res.ok) throw new Error('not rated: ' + res.reason);
    expect(Math.abs(res.metrics.bpm! - 80)).toBeLessThanOrEqual(4);
    expect(res.bars.filter((b) => b.idx >= played + 1).every((b) => b.bpm == null)).toBe(true);
  });
});
