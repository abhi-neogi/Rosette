import { describe, expect, it } from 'vitest';

import { EXPRESSION, beamGroups, layoutBars, packSystems, parseMusicXml, rhythmMarks, shapeNotes, solve, timeWarp } from '../src';
import { note, q, score } from './helpers';

const eighths = ['E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5', 'E5']
  .map((p, i) => note({ pitch: p, dur: 1, type: 'eighth', beam: i % 2 ? 'end' : 'begin' }))
  .join('');
const xml = score({ divisions: 2, bars: [eighths, q('E4', { dur: 8, type: 'whole' })] });

describe('tab layout', () => {
  const p = parseMusicXml(xml).parts[0];
  const res = solve(p);
  const bars = layoutBars(p, res);

  it('places every moment of a bar left to right', () => {
    expect(bars[0].events).toHaveLength(8);
    const xs = [...bars[0].xs.values()];
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(bars[0].width).toBeGreaterThan(bars[1].width);
  });

  it('wraps bars into lines that fit', () => {
    expect(packSystems([300, 300, 300], 700, 40)).toEqual([[0, 1], [2]]);
    expect(packSystems([900], 300, 40)).toEqual([[0]]); // a bar wider than the line still gets its own line
  });

  it('shows eighths with one flag, beamed in pairs within each beat', () => {
    const marks = rhythmMarks(bars[0]);
    expect(marks.every((m) => m.len === 0.5 && m.flags === 1)).toBe(true);
    expect(beamGroups(bars[0], marks)).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
      [6, 7],
    ]);
    expect(rhythmMarks(bars[1])[0]).toMatchObject({ len: 4, flags: 0 });
  });
});

describe('playback shaping', () => {
  const p = parseMusicXml(xml).parts[0];
  const res = solve(p);

  it('plays plain notes evenly, with the string and fret of the fingering', () => {
    const notes = shapeNotes([p], p.measures, EXPRESSION.plain, { current: p, assign: res.assign, random: () => 0.5 });
    expect(notes).toHaveLength(9);
    expect(new Set(notes.slice(1, 8).map((n) => n.vel))).toEqual(new Set([0.66]));
    expect(notes[0].vel).toBe(0.66); // plain: no downbeat accent
    expect(notes[0].string).toBe(res.assign.get(p.notes[0].id)!.s);
    expect(notes[8].final).toBe(true);
  });

  it('accents downbeats in natural expression', () => {
    const notes = shapeNotes([p], p.measures, EXPRESSION.natural, { current: p, assign: res.assign, random: () => 0.5 });
    expect(notes[0].vel).toBeGreaterThan(notes[1].vel);
  });

  it('converts between score time and seconds', () => {
    const w = timeWarp([p], p.measures, 0.5, EXPRESSION.plain, true); // 120 bpm: half a second per quarter
    expect(w.secs(4)).toBeCloseTo(2);
    expect(w.quarters(2)).toBeCloseTo(4);
    const stretched = timeWarp([p], p.measures, 0.5, EXPRESSION.natural, false);
    expect(stretched.secs(8)).toBeGreaterThan(4); // the last bar slows down a little
  });
});
