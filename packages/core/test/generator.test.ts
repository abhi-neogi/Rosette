import { describe, expect, it } from 'vitest';

import { buildExercise, fingerExercise, layoutStaff, nameOf, scaleInfo, scaleInfoText } from '../src';

const names = (ex: ReturnType<typeof buildExercise>) => ex.events.map((e) => e.map((n) => nameOf(n.L, n.acc) + n.oct).join('+'));

describe('theory', () => {
  it('spells scales for their key', () => {
    const f = buildExercise({ type: 'scale', option: 'major', root: 'F', octaves: 1, direction: 'up' });
    expect(names(f)).toEqual(['F2', 'G2', 'A2', 'B♭2', 'C3', 'D3', 'E3', 'F3']);
    expect(f.sig).toBe(-1);
    expect(f.label).toBe('F major scale, 1 octave');
    const fs = buildExercise({ type: 'scale', option: 'harmonic', root: 'G#', octaves: 1, direction: 'up' });
    expect(names(fs)[6]).toBe('F𝄪3'); // the raised 7th of G♯ minor is F double-sharp
  });

  it('goes up and down, with melodic minor coming down natural', () => {
    const m = buildExercise({ type: 'scale', option: 'melodic', root: 'A', octaves: 1 });
    expect(names(m)).toEqual(['A2', 'B2', 'C3', 'D3', 'E3', 'F♯3', 'G♯3', 'A3', 'G3', 'F3', 'E3', 'D3', 'C3', 'B2', 'A2']);
  });

  it('keeps exercises on the neck', () => {
    const b = buildExercise({ type: 'scale', option: 'major', root: 'B', octaves: 3, start: 'middle' });
    expect(b.octaves).toBeLessThan(3);
    expect(b.label).toMatch(/won't fit on the neck/);
    expect(Math.max(...b.events.flat().map((n) => n.midi))).toBeLessThanOrEqual(84);
  });

  it('builds intervals, together or one after the other, and chords', () => {
    const thirds = buildExercise({ type: 'interval', option: '3', root: 'C', octaves: 1, together: true, direction: 'up' });
    expect(names(thirds).slice(0, 2)).toEqual(['C3+E3', 'D3+F3']);
    const seq = buildExercise({ type: 'interval', option: '3', root: 'C', octaves: 1, direction: 'up' });
    expect(names(seq).slice(0, 4)).toEqual(['C3', 'E3', 'D3', 'F3']);
    const triads = buildExercise({ type: 'triad', option: 'diatonicMinor', root: 'A', octaves: 1, direction: 'up' });
    expect(names(triads).slice(0, 6)).toEqual(['A2', 'C3', 'E3', 'B2', 'D3', 'F3']);
    expect(triads.label).toBe('Diatonic triads in A minor, 1 octave');
    const dom7 = buildExercise({ type: 'seventh', option: 'dom7', root: 'G', octaves: 1, direction: 'up' });
    expect(names(dom7)).toEqual(['G2', 'B2', 'D3', 'F3', 'G3']);
  });
});

describe('fingering', () => {
  it("fingers C major the way Segovia's book does", () => {
    const ex = buildExercise({ type: 'scale', option: 'major', root: 'C', octaves: 2, direction: 'up' });
    const f = fingerExercise(ex, { fingering: 'shape:segovia', rootString: 'auto', counts: '' });
    expect(f.fingering).toBe('shape:segovia');
    expect(f.placed).toEqual({ string: 5, fret: 3 });
    const STR = ['e', 'B', 'G', 'D', 'A', 'E'];
    const byString: Record<string, string[]> = {};
    f.assign.forEach(([a]) => (byString[STR[a!.s]] ||= []).push(`${a!.f}(${a!.fg})`));
    expect(byString).toEqual({
      A: ['3(2)', '5(4)'],
      D: ['2(1)', '3(2)', '5(4)'],
      G: ['2(1)', '4(3)', '5(1)', '7(3)'],
      B: ['5(1)', '6(2)', '8(4)'],
      e: ['5(1)', '7(3)', '8(4)'],
    });
  });

  it('offers positions and solver fingerings, and marks shapes that do not fit', () => {
    const ex = buildExercise({ type: 'scale', option: 'major', root: 'G', octaves: 2 });
    const f = fingerExercise(ex, { fingering: 'pos:2', rootString: 'auto', counts: '' });
    expect(f.options.some((o) => o.value.startsWith('pos:'))).toBe(true);
    expect(f.assign.every((e) => e.every((a) => a))).toBe(true);
    const chords = buildExercise({ type: 'triad', option: 'major', root: 'C' });
    const c = fingerExercise(chords, { fingering: 'shape:segovia', rootString: 'auto', counts: '' });
    expect(c.options.every((o) => !o.value.startsWith('shape:'))).toBe(true); // shapes are for single-line scales
    expect(c.fingering).toBe(c.options[0].value);
  });
});

describe('notation layout', () => {
  it('fills whole bars, wraps lines, and shows accidentals only when needed', () => {
    const ex = buildExercise({ type: 'scale', option: 'harmonic', root: 'A', octaves: 2 });
    const f = fingerExercise(ex, { fingering: 'shape:segovia', rootString: 'auto', counts: '' });
    const lay = layoutStaff(ex, { assign: f.assign, beats: 4, unit: 4, rhythm: '2', width: 600 });
    expect(lay.systems.length).toBeGreaterThan(1);
    const all = lay.systems.flatMap((s) => s.prims);
    const sharps = all.filter((p) => p.t === 'text' && p.text === '♯' && p.ev != null).length;
    expect(sharps).toBeGreaterThan(0); // the raised 7th
    expect(new Set(all.filter((p) => p.ev != null).map((p) => p.ev)).size).toBe(ex.events.length);
  });
});

describe('about this scale', () => {
  it('explains a mode with its parent scale', () => {
    const i = scaleInfo({ type: 'mode', option: 'dorian', root: 'D', together: false })!;
    expect(i.title).toBe('About this mode: D Dorian');
    expect(i.rows[0].notes.map((n) => n.name + n.degree)).toEqual(['D1', 'E2', 'F♭3', 'G4', 'A5', 'B6', 'C♭7', 'D8']);
    expect(Object.fromEntries(i.facts)['Parent scale']).toBe('the notes of C major, played from its 2nd note');
    expect(scaleInfoText(i)).toContain('no sharps or flats, the same as C major');
  });
  it('lists the chords of a key', () => {
    const i = scaleInfo({ type: 'triad', option: 'diatonicMajor', root: 'G', together: false })!;
    expect(i.chords!.list.map((c) => c.numeral + ':' + c.name).join(' ')).toBe('I:G ii:Am iii:Bm IV:C V:D vi:Em vii°:F♯°');
  });
});
