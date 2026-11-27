import { describe, expect, it } from 'vitest';

import { dayKey, homeMessages, type PracticeSession } from '../src';

const DAY = 86_400_000;
const NOW = new Date('2026-11-13T18:00:00').getTime(); // an evening
const MORNING = new Date('2026-11-13T09:00:00').getTime();
let n = 0;
function s(daysAgo: number, seconds: number, extra: Partial<PracticeSession> = {}, now = NOW): PracticeSession {
  const start = now - daysAgo * DAY - 600_000;
  return {
    id: 's' + n++, start, day: dayKey(start), seconds, itemId: 'scale', book: 'free', kind: 'scale', title: 'C minor scale',
    exKey: 'scale|C|minor', bpms: [], maxBpm: null, takes: [], note: '', ...extra,
  }; // prettier-ignore
}
const rules = (log: PracticeSession[], goal = 30, now = NOW) => homeMessages(log, goal, now).map((m) => m.rule);
const of = (log: PracticeSession[], kind: 'cheer' | 'idea', goal = 30, now = NOW) =>
  homeMessages(log, goal, now).find((m) => m.kind === kind)!;

describe('homeMessages', () => {
  it('gives one encouraging message and one suggestion', () => {
    const m = homeMessages([s(0, 600)], 30, NOW);
    expect(m.map((x) => x.kind)).toEqual(['cheer', 'idea']);
    expect(m.every((x) => x.text.length > 10)).toBe(true);
  });

  it('welcomes someone with no practice yet', () => {
    expect(rules([])).toEqual(['first', 'first-step']);
  });

  it('cheers a goal met today above everything but a milestone', () => {
    expect(of([s(0, 1900)], 'cheer').rule).toBe('goal-met');
    expect(of([s(0, 600)], 'cheer').text).toBe("10 minutes in today. 20 more minutes and you've met your goal.");
  });

  it('cheers a best streak', () => {
    const log = [s(0, 300), s(1, 300), s(2, 300), s(3, 300)];
    expect(of(log, 'cheer').text).toBe('4 days in a row: your longest streak yet.');
  });

  it('puts progress on the music before the streak, which Home already shows', () => {
    const log = [
      s(10, 600, { maxBpm: 84 }),
      s(3, 600, { maxBpm: 88 }),
      s(2, 600, { maxBpm: 92 }),
      s(1, 600, { maxBpm: 96 }),
    ];
    expect(of(log, 'cheer').rule).toBe('tempo-up');
  });

  it('cheers a faster tempo than ever before', () => {
    const log = [s(10, 600, { maxBpm: 84 }), s(9, 600, { maxBpm: 84 }), s(1, 600, { maxBpm: 96 })];
    const c = of(log, 'cheer');
    expect(c.rule).toBe('tempo-up');
    expect(c.text).toBe('C minor scale is up to 96 BPM, from 84.');
  });

  it('cheers rated takes that are better than the week before', () => {
    const log = [
      s(9, 300, { takes: [{ t: NOW - 9 * DAY, bpm: 80, score: 60 }] }),
      s(2, 300, { takes: [{ t: NOW - 2 * DAY, bpm: 80, score: 80 }] }),
    ];
    expect(rules(log)).toContain('scores-up');
  });

  it('welcomes someone back after a few days away', () => {
    expect(of([s(5, 600), s(4, 600)], 'cheer', 30, MORNING).rule).toBe('welcome-back');
  });

  it('suggests saving a streak in the evening, not in the morning', () => {
    const log = [s(1, 600), s(2, 600), s(3, 600)];
    expect(of(log, 'idea').rule).toBe('streak-at-risk');
    expect(of(log, 'idea').text).toBe('Your 3-day streak is still going. A few minutes tonight keeps it.');
    const morning = [s(1, 600, {}, MORNING), s(2, 600, {}, MORNING), s(3, 600, {}, MORNING)];
    expect(of(morning, 'idea', 30, MORNING).rule).not.toBe('streak-at-risk');
  });

  it('suggests slowing down after shaky takes, with a tempo to try', () => {
    const takes = [
      { t: NOW - 2 * DAY, bpm: 100, score: 55 },
      { t: NOW - DAY, bpm: 100, score: 60 },
    ];
    const i = of([s(0, 300, { takes })], 'idea');
    expect(i.rule).toBe('slow-down');
    expect(i.text).toContain('averaged 58');
    expect(i.text).toContain('about 90 BPM');
    expect(i.to).toBe('/practice');
  });

  it('suggests going back to a piece left alone, linking to it', () => {
    const piece = { pieceId: 'p1', book: 'tabs', title: 'Lágrima', exKey: 'piece|p1' };
    const i = of([s(20, 600, piece), s(12, 600, piece), s(0, 300)], 'idea', 30, MORNING);
    expect(i.rule).toBe('revisit');
    expect(i.text).toBe("You haven't played Lágrima for 12 days. A quick run-through keeps it in your hands.");
    expect(i.to).toBe('/pieces/p1');
  });

  it('suggests a little faster when a tempo has stood still', () => {
    const log = [1, 3, 5, 7].map((d) => s(d, 600, { maxBpm: 72 }));
    expect(of([...log, s(0, 300)], 'idea').text).toBe(
      'C minor scale has been at 72 BPM for a while. Try a few minutes at 76, then come back down.',
    );
  });

  it('suggests some variety when one thing took the whole week', () => {
    const log = [s(1, 900), s(2, 900), s(3, 900), s(0, 300)];
    expect(rules(log)).toContain('variety');
  });

  it('only looks at sessions up to now, and changes its general words from day to day', () => {
    const later = s(-2, 3000);
    expect(rules([later])).toEqual(['first', 'first-step']);
    const quiet = [s(30, 600, { takes: [{ t: NOW - 30 * DAY, bpm: 60, score: 90 }] })];
    const texts = new Set([0, 1, 2].map((d) => of(quiet, 'idea', 30, NOW + d * DAY).text));
    expect(texts.size).toBeGreaterThan(1);
    expect(of(quiet, 'idea').text).toBe(of(quiet, 'idea', 30, NOW + 3600_000).text); // the same all day
  });
});
