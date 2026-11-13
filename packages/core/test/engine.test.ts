import { describe, expect, it } from 'vitest';

import { STYLES, TUNINGS, applyOctave, finger, noteName, parseMusicXml, solve } from '../src';
import { q, score } from './helpers';

const part = (bars: string[], clef8vb = true) => parseMusicXml(score({ clef8vb, bars })).parts[0];

describe('fingering engine', () => {
  it('plays open strings in the easiest style', () => {
    // E2 A2 D3 G3: the four lowest open strings (written an octave up, treble clef with an 8 below)
    const p = part([q('E2') + q('A2') + q('D3') + q('G3')]);
    const r = solve(p, { style: STYLES.easy });
    expect(p.notes.map((n) => r.assign.get(n.id))).toEqual([
      { s: 5, f: 0 },
      { s: 4, f: 0 },
      { s: 3, f: 0 },
      { s: 2, f: 0 },
    ]);
    expect(r.unplayable.size).toBe(0);
  });

  it('keeps a held bass note on its string while the melody moves', () => {
    // a whole-note bass A2 under a melody E4 F4 G4 A4
    const bars = [q('A2', { dur: 4, type: 'whole' }) + '<backup><duration>4</duration></backup>' + ['E4', 'F4', 'G4', 'A4'].map((x) => q(x, { voice: '2' })).join('')];
    const p = part(bars);
    const r = solve(p);
    const bass = p.notes.find((n) => n.midi === 45)!;
    const s = r.assign.get(bass.id)!.s;
    for (const n of p.notes) if (n !== bass) expect(r.assign.get(n.id)!.s).not.toBe(s);
  });

  it('respects a string the user chose', () => {
    const p = part([q('E4') + q('E4') + q('E4') + q('E4')]);
    const id = p.notes[1].id;
    const r = solve(p, { locks: new Map([[id, 1]]) }); // B string, fret 5
    expect(r.assign.get(id)).toEqual({ s: 1, f: 5 });
  });

  it('reports notes no string can reach', () => {
    const p = part([q('C2') + q('E2', { dur: 3 })]); // C2 is below the low E
    applyOctave(p, 'sounding'); // (left on auto, the low C would make the whole part move up an octave)
    const r = solve(p);
    expect(r.unplayable.has(p.notes[0].id)).toBe(true);
    expect(r.assign.has(p.notes[1].id)).toBe(true);
  });

  it('uses fewer open strings in the warm style than the easiest', () => {
    const p = part([q('E4') + q('B3') + q('G3') + q('D3'), q('A2') + q('E2') + q('B3') + q('E4')]);
    const easy = solve(p, { style: STYLES.easy }).stats.open;
    const warm = solve(p, { style: STYLES.warm }).stats.open;
    expect(warm).toBeLessThan(easy);
  });

  it('follows other tunings and a capo', () => {
    const p = part([q('D2', { dur: 4 })]);
    applyOctave(p, 'sounding');
    expect(solve(p).unplayable.size).toBe(1); // below standard tuning
    const r = solve(p, { tuning: TUNINGS.dropD.strings });
    expect(r.assign.get(p.notes[0].id)).toEqual({ s: 5, f: 0 });
    const capo = solve(part([q('F#2', { dur: 4 })]), { capo: 2 });
    expect([...capo.assign.values()][0]).toEqual({ s: 5, f: 0 }); // F#2 is the open low string with a capo on 2
  });

  it('suggests left-hand fingers and names notes', () => {
    expect(finger(0, 5)).toBe(0);
    expect(finger(7, 5)).toBe(3);
    expect(finger(9, 5)).toBe(4);
    expect(noteName(61)).toBe('C#4');
    expect(noteName(61, true)).toBe('Db4');
  });
});
