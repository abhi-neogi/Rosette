import { describe, expect, it } from 'vitest';

import { guitarParts, loadMusicXml, parseMusicXml } from '../src';
import { note, q, score, zipOf } from './helpers';

const scale = score({
  title: 'Scale',
  bars: [q('C4') + q('D4') + q('E4') + q('F4'), q('G4') + q('A4') + q('B4') + q('C5')],
});

describe('parseMusicXml', () => {
  it('reads bars and notes, with guitar music sounding an octave below the written pitch', () => {
    const s = parseMusicXml(scale);
    expect(s.title).toBe('Scale');
    const p = s.parts[0];
    expect(p.measures.map((m) => [m.number, m.start, m.length])).toEqual([
      ['1', 0, 4],
      ['2', 4, 4],
    ]);
    expect(p.notes).toHaveLength(8);
    expect(p.notes[0]).toMatchObject({ written: 60, midi: 48, start: 0, end: 1, measure: 0 });
    expect(p.offset).toBe(-12);
  });

  it('times notes even when recognition wrote a divisions or beat type of 0 (it made every time NaN)', () => {
    const s = parseMusicXml(
      score({ divisions: 0, beatType: 0, bars: [q('C4') + q('D4') + q('E4') + q('F4'), q('G4') + q('A4')] }),
      {
        repair: true,
      },
    );
    const p = s.parts[0];
    expect(p.notes.every((n) => Number.isFinite(n.start) && Number.isFinite(n.end))).toBe(true);
    expect(p.measures.every((m) => Number.isFinite(m.start) && Number.isFinite(m.length))).toBe(true);
    expect(p.notes[1]).toMatchObject({ start: 1, end: 2 });
  });

  it('keeps pitches as written under a treble clef with an 8 below', () => {
    const p = parseMusicXml(score({ clef8vb: true, bars: [q('E3') + q('A3') + q('D4') + q('G4')] })).parts[0];
    expect(p.notes.map((n) => n.midi)).toEqual([52, 57, 62, 67]);
  });

  it('merges tied notes into one note with a segment per bar', () => {
    const xml = score({
      bars: [
        q('E4', { dur: 3, type: 'half' }) + q('G4', { tie: 'start' }),
        q('G4', { tie: 'stop' }) + q('A4', { dur: 3 }),
      ],
    });
    const p = parseMusicXml(xml).parts[0];
    const g = p.notes.find((n) => n.written === 67)!;
    expect(g.start).toBe(3);
    expect(g.end).toBe(5);
    expect(g.segs.map((s) => s.measure)).toEqual([0, 1]);
  });

  it('gives notes stable ids from bar, beat and pitch', () => {
    const a = parseMusicXml(scale).parts[0].notes.map((n) => n.id);
    const b = parseMusicXml(scale).parts[0].notes.map((n) => n.id);
    expect(a).toEqual(b);
    expect(a[1]).toBe('p1m0t480s1w62');
  });

  it('reads a tempo marking', () => {
    const xml = score({
      bars: [
        '<direction><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>72</per-minute></metronome></direction-type></direction>' +
          q('C4') +
          q('C4') +
          q('C4') +
          q('C4'),
      ],
    });
    expect(parseMusicXml(xml).tempo).toEqual({ bpm: 72, text: '' });
  });

  it('flags a bar whose notes overflow the time signature', () => {
    const xml = score({ bars: [q('C4') + q('D4') + q('E4') + q('F4') + q('G4'), q('C4', { dur: 4 })] });
    const p = parseMusicXml(xml, { repair: true }).parts[0];
    expect(p.measures[0].suspect).toMatch(/more than the time signature/);
    expect(p.measures[1].suspect).toBeNull();
  });

  it('refuses something that is not MusicXML', () => {
    expect(() => parseMusicXml('<html><body>')).toThrow(/not valid MusicXML/);
  });
});

describe('repairs (recognised scores)', () => {
  // 4/4, 6 divisions per quarter. Bar 1 has marked triplets; bar 2 has the same rhythm with the marks left
  // out, so its four groups of three eighths overflow the bar.
  const eighths = (marked: boolean) =>
    ['C4', 'D4', 'E4', 'F4']
      .map((p) =>
        [0, 1, 2]
          .map((k) =>
            note({
              pitch: p,
              dur: marked ? 2 : 3,
              type: 'eighth',
              beam: k === 0 ? 'begin' : k === 1 ? 'continue' : 'end',
              triplet: marked,
            }),
          )
          .join(''),
      )
      .join('');
  const xml = score({ divisions: 6, bars: [eighths(true), eighths(false)] });

  it('restores triplet marks left out after the first bar', () => {
    const plain = parseMusicXml(xml).parts[0];
    expect(plain.measures[1].length).toBe(6); // 12 eighths in a 4/4 bar: overflow
    const s = parseMusicXml(xml, { repair: true });
    const p = s.parts[0];
    expect(s.tripletsFixed).toBe(4);
    expect(p.measures[1].length).toBe(4);
    expect(p.measures[1].suspect).toBeNull();
    const bar2 = p.notes.filter((n) => n.measure === 1).map((n) => +(n.start - 4).toFixed(4));
    expect(bar2.slice(0, 4)).toEqual([0, 0.3333, 0.6667, 1]);
  });

  it('drops a time signature change the bars after it do not follow', () => {
    const waltz = (x: string) => q(x) + q(x) + q(x);
    const xml34 = score({
      beats: 3,
      bars: [
        waltz('C4'),
        waltz('D4'),
        '<attributes><time><beats>4</beats><beat-type>4</beat-type></time></attributes>' + waltz('E4'),
        waltz('F4'),
        waltz('G4'),
        waltz('A4'),
      ],
    });
    const s = parseMusicXml(xml34, { repair: true });
    expect(s.timesFixed).toBe(1);
    expect(s.parts[0].measures.every((m) => m.beats === 3)).toBe(true);
  });

  it('takes a bar from another reading when it is healthier', () => {
    const good = score({ bars: [q('C4') + q('D4') + q('E4') + q('F4'), q('G4') + q('A4') + q('B4') + q('C5')] });
    const bad = score({ bars: [q('C4') + q('D4') + q('E4') + q('F4'), q('G4', { dur: 2 })] }); // bar 2 is missing notes
    const s = parseMusicXml(bad, { repair: true, alternates: [good] });
    expect(s.barsFromOthers).toBe(1);
    expect(s.parts[0].notes.filter((n) => n.measure === 1)).toHaveLength(4);
  });
});

describe('loadMusicXml', () => {
  it('reads compressed .mxl files', async () => {
    const buf = await zipOf('score.xml', scale);
    const xml = await loadMusicXml(buf);
    expect(parseMusicXml(xml).parts[0].notes).toHaveLength(8);
  });

  it('reads plain MusicXML', async () => {
    expect(await loadMusicXml(new TextEncoder().encode(scale).buffer as ArrayBuffer)).toBe(scale);
  });
});

describe('guitarParts', () => {
  it('names a single generic part "Guitar"', () => {
    const s = guitarParts(parseMusicXml(score({ partName: 'P1', bars: [q('C4', { dur: 4 })] })));
    expect(s.parts[0].display).toBe('Guitar');
  });
});
