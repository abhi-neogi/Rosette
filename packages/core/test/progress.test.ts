import { describe, expect, it } from 'vitest';

import { calendar, dailyMinutes, dayKey, exerciseHistory, gradeTargets, heatLevel, secondsByBook, summary, type PracticeSession } from '../src';

const NOW = new Date('2026-11-13T18:00:00').getTime();
const DAY = 86_400_000;
let n = 0;
function s(daysAgo: number, seconds: number, extra: Partial<PracticeSession> = {}): PracticeSession {
  const start = NOW - daysAgo * DAY - 3600_000;
  return {
    id: 's' + n++, start, day: dayKey(start), seconds, itemId: 'g5-maj', book: 'grades', kind: 'scale', title: 'D major',
    exKey: 'g5-maj|D', bpms: [], maxBpm: null, takes: [], note: '', ...extra,
  }; // prettier-ignore
}

describe('progress', () => {
  it('counts streaks, weeks and scores like the original app', () => {
    const log = [
      s(0, 600), s(1, 1200), s(2, 90), s(3, 30), // a 30 s day breaks the streak
      s(5, 900), s(6, 900), s(7, 900), s(8, 900), // the best run: 5–8
      s(9, 600),
      s(1, 0, { takes: [{ t: NOW - DAY, bpm: 80, score: 90 }, { t: NOW - DAY, bpm: 90, score: 70 }] }),
      s(10, 0, { takes: [{ t: NOW - 10 * DAY, bpm: 70, score: 60 }] }),
    ];
    const x = summary(log, NOW);
    expect(x.todaySeconds).toBe(600);
    expect(x.streak).toBe(3);
    expect(x.bestStreak).toBe(5);
    expect(x.weekSeconds).toBe(600 + 1200 + 90 + 30 + 900 + 900);
    expect(x.prevWeekSeconds).toBe(900 + 900 + 600);
    expect(x.avgScore).toBe(80);
    expect(x.prevAvgScore).toBe(60);
    expect(x.takes).toBe(2);
    // no practice yet today: the streak still counts up to yesterday
    expect(summary(log.slice(1), NOW).streak).toBe(2);
  });

  it('lays out days and the calendar', () => {
    const log = [s(0, 1800), s(2, 300)];
    const days = dailyMinutes(log, 30, NOW);
    expect(days).toHaveLength(30);
    expect(days[29]).toMatchObject({ day: '2026-11-13', minutes: 30 });
    expect(days[27].minutes).toBe(5);
    const cal = calendar(log, 26, NOW);
    expect(cal).toHaveLength(26);
    expect(cal[0][0]!.date.getDay()).toBe(1); // weeks start on Monday
    const last = cal[25];
    expect(last.find((c) => c?.today)?.day).toBe('2026-11-13'); // a Friday
    expect(last.filter((c) => c === null)).toHaveLength(2); // Saturday and Sunday haven't come yet
    expect([0, 5, 10, 20, 30].map((m) => heatLevel(m, 30))).toEqual([0, 1, 2, 3, 4]);
  });

  it('groups exercises with their best tempo from good takes', () => {
    const log = [
      s(3, 300, { takes: [{ t: NOW - 3 * DAY, bpm: 100, score: 74 }] }),
      s(1, 300, { title: 'D major (Grade 5)', takes: [{ t: NOW - DAY, bpm: 92, score: 80 }] }),
      s(2, 60, { exKey: 'free-scale|C', itemId: 'free-scale', book: 'free', title: 'Any scale' }),
    ];
    const [d, free] = exerciseHistory(log);
    expect(d).toMatchObject({ title: 'D major (Grade 5)', seconds: 600, bestBpm: 92, bestScore: 80 });
    expect(d.takes.map((t) => t.bpm)).toEqual([100, 92]);
    expect(free.title).toBe('Any scale');
    expect(secondsByBook(log, 30, NOW)).toEqual({ grades: 600, free: 60 });
    const t = gradeTargets(log).find((x) => x.id === 'g5-maj')!;
    expect(t.best).toBe(92);
    expect(t.target).toBeGreaterThan(0);
  });
});
