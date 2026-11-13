import { describe, expect, it } from 'vitest';

import {
  ACCENT,
  MUTE,
  NORMAL,
  bestFor,
  dayKey,
  defaultPattern,
  fmtClock,
  nextBeatState,
  noteBpm,
  tapTempo,
  tempoName,
  today,
  trainerNext,
  worthSaving,
  type PracticeSession,
} from '../src';

const session = (o: Partial<PracticeSession>): PracticeSession => ({
  id: 'x', start: 0, day: dayKey(Date.now()), seconds: 0, itemId: 'free-scale', book: 'free', kind: 'scale',
  title: 'Any scale', exKey: 'free-scale|C', bpms: [], maxBpm: null, takes: [], note: '', ...o,
}); // prettier-ignore

describe('metronome rules', () => {
  it('accents 1, and every group of three in compound time', () => {
    expect(defaultPattern(4, 4)).toEqual([ACCENT, NORMAL, NORMAL, NORMAL]);
    expect(defaultPattern(6, 8)).toEqual([ACCENT, NORMAL, NORMAL, ACCENT, NORMAL, NORMAL]);
    expect(defaultPattern(3, 8)).toEqual([ACCENT, NORMAL, NORMAL]);
  });
  it('cycles a beat through accented, normal and silent', () => {
    expect([nextBeatState(ACCENT), nextBeatState(NORMAL), nextBeatState(MUTE)]).toEqual([NORMAL, MUTE, ACCENT]);
  });
  it('speed trainer steps towards the target and stops there', () => {
    const t = { on: true, step: 4, every: 2, target: 90 };
    expect(trainerNext(80, t)).toBe(84);
    expect(trainerNext(88, t)).toBe(90);
    expect(trainerNext(90, t)).toBe(90);
    expect(trainerNext(100, t)).toBe(96); // slowing down works too
  });
  it('names tempos and taps them', () => {
    expect([tempoName(50), tempoName(80), tempoName(130)]).toEqual(['Largo', 'Andante', 'Allegro']);
    expect(tapTempo([0, 500])).toBeNull();
    expect(tapTempo([0, 500, 1000, 1500])).toBe(120);
  });
});

describe('practice log', () => {
  it('counts sessions of at least 20 s, or with a take', () => {
    expect(worthSaving(session({ seconds: 19 }))).toBe(false);
    expect(worthSaving(session({ seconds: 20 }))).toBe(true);
    expect(worthSaving(session({ seconds: 5, takes: [{ t: 0, bpm: 60, score: 80 }] }))).toBe(true);
  });
  it("adds up today's practice, the session in progress included", () => {
    const old = session({ id: 'a', seconds: 600, day: '2020-01-01' });
    const a = session({ id: 'b', seconds: 300, title: 'C major' });
    const cur = session({ id: 'c', seconds: 120, title: 'C major' });
    const t = today([old, a], cur);
    expect(t.seconds).toBe(420);
    expect(t.titles).toEqual([['C major', 420]]);
  });
  it('keeps the tempos used and the best rated tempo', () => {
    const s = session({});
    noteBpm(s, 60);
    noteBpm(s, 72);
    noteBpm(s, 60);
    expect([s.bpms, s.maxBpm]).toEqual([[60, 72], 72]);
    s.takes = [
      { t: 1, bpm: 80, score: 70 },
      { t: 2, bpm: 72, score: 90 },
    ];
    expect(bestFor([s], 'free-scale')).toEqual({ bpm: 72, score: 90 });
  });
  it('formats time', () => {
    expect([fmtClock(65), fmtClock(3725)]).toEqual(['1:05', '1:02:05']);
    expect(dayKey(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});

describe('book exercises', () => {
  it('lists a known book’s built-in exercises, then the user’s own', async () => {
    const { bookExercises } = await import('../src');
    const seg = bookExercises({ id: 'segovia', template: 'segovia', exercises: [{ id: 'x1', title: 'Extra', page: 10, kind: 'scale', key: 'C' }] });
    expect(seg).toHaveLength(25);
    expect(seg[0]).toMatchObject({ id: 'seg-1', book: 'segovia', title: 'C major', page: 3 });
    expect(seg[24]).toMatchObject({ id: 'x1', custom: true, keys: ['C'], mode: 'major', group: 'My exercises', continuous: true });
  });
  it('offers "Read through" for a book with no exercises yet', async () => {
    const { bookExercises } = await import('../src');
    expect(bookExercises({ id: 'b-1', template: null, exercises: [] }).map((e) => e.id)).toEqual(['read-b-1']);
  });
});
