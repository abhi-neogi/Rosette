// Progress from the practice log: today, streaks, weekly totals and scores, minutes per day, the practice calendar,
// each exercise's history, time per book, and the grade book's speed targets. Ported from the original app's
// progress.js (the same rules: a day counts for a streak with at least a minute; best tempo only from takes ≥ 75).

import { TEMPLATE_EXERCISES } from './catalog';
import { dayKey, type PracticeSession, type Take } from './log';

const DAY = 86_400_000;
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const dayStart = (t: number | Date) => {
  const x = new Date(t);
  x.setHours(0, 0, 0, 0);
  return x;
};
const avg = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);

/** Seconds practised per local day ("2026-11-13" -> seconds). */
export function secondsByDay(sessions: PracticeSession[]): Record<string, number> {
  const m: Record<string, number> = {};
  for (const s of sessions) m[s.day] = (m[s.day] || 0) + (s.seconds || 0);
  return m;
}

export interface Summary {
  todaySeconds: number;
  /** days in a row with at least a minute, up to today (or yesterday, if today has none yet) */
  streak: number;
  bestStreak: number;
  weekSeconds: number;
  prevWeekSeconds: number;
  totalSeconds: number;
  sessions: number;
  /** average take score over the last 7 days, and the 7 before */
  avgScore: number | null;
  prevAvgScore: number | null;
  takes: number;
}

export function summary(sessions: PracticeSession[], now = Date.now()): Summary {
  const by = secondsByDay(sessions);
  const today = new Date(now);
  let streak = 0,
    d = today;
  if (!(by[dayKey(d)] >= 60)) d = addDays(d, -1);
  while (by[dayKey(d)] >= 60) {
    streak++;
    d = addDays(d, -1);
  }
  let best = 0,
    run = 0,
    prev: number | null = null;
  for (const k of Object.keys(by)
    .filter((k) => by[k] >= 60)
    .sort()) {
    const t = new Date(k + 'T00:00').getTime();
    run = prev != null && Math.round((t - prev) / DAY) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = t;
  }
  const span = (a: number, b: number) => {
    let s = 0;
    for (let i = a; i < b; i++) s += by[dayKey(addDays(today, -i))] || 0;
    return s;
  };
  const since = now - 7 * DAY;
  const takes = sessions.flatMap((s) => s.takes || []);
  const recent = takes.filter((t) => t.t >= since).map((t) => t.score);
  const before = takes.filter((t) => t.t < since && t.t >= since - 7 * DAY).map((t) => t.score);
  return {
    todaySeconds: by[dayKey(today)] || 0,
    streak,
    bestStreak: best,
    weekSeconds: span(0, 7),
    prevWeekSeconds: span(7, 14),
    totalSeconds: sessions.reduce((a, s) => a + (s.seconds || 0), 0),
    sessions: sessions.length,
    avgScore: avg(recent),
    prevAvgScore: avg(before),
    takes: recent.length,
  };
}

/** The last `n` days, oldest first, with minutes practised. */
export function dailyMinutes(sessions: PracticeSession[], n = 30, now = Date.now()) {
  const by = secondsByDay(sessions);
  const out: { day: string; date: Date; minutes: number }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const date = addDays(dayStart(now), -i);
    out.push({ day: dayKey(date), date, minutes: (by[dayKey(date)] || 0) / 60 });
  }
  return out;
}

/** Calendar shade 0–4: none, under a quarter of the goal, under half, under the goal, goal met. */
export const heatLevel = (minutes: number, goalMin: number) =>
  minutes <= 0 ? 0 : minutes < goalMin * 0.25 ? 1 : minutes < goalMin * 0.5 ? 2 : minutes < goalMin ? 3 : 4;

/** `weeks` columns (Monday to Sunday) ending with this week; days after today are null. */
export function calendar(sessions: PracticeSession[], weeks = 26, now = Date.now()) {
  const by = secondsByDay(sessions);
  const end = dayStart(now);
  const start = addDays(end, -((end.getDay() + 6) % 7) - (weeks - 1) * 7);
  return Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const date = addDays(start, w * 7 + d);
      return date > end ? null : { day: dayKey(date), date, minutes: (by[dayKey(date)] || 0) / 60, today: +date === +end };
    }),
  );
}

export interface ExerciseHistory {
  key: string;
  title: string;
  itemId: string;
  book: string;
  sessions: PracticeSession[];
  seconds: number;
  last: number;
  /** fastest tempo with a take scoring 75 or more */
  bestBpm: number | null;
  bestScore: number | null;
  takes: Take[];
}

/** Sessions grouped by exercise (same exercise key), most recently practised first. */
export function exerciseHistory(sessions: PracticeSession[]): ExerciseHistory[] {
  const g = new Map<string, ExerciseHistory>();
  for (const s of sessions) {
    const k = s.exKey || s.itemId + '|' + (s.key || '');
    let e = g.get(k);
    if (!e) g.set(k, (e = { key: k, title: s.title, itemId: s.itemId, book: s.book, sessions: [], seconds: 0, last: 0, bestBpm: null, bestScore: null, takes: [] }));
    e.sessions.push(s);
    e.seconds += s.seconds || 0;
    if ((s.start || 0) >= e.last) {
      e.last = s.start || 0;
      e.title = s.title; // the newest name
    }
    for (const t of s.takes || []) {
      e.takes.push(t);
      if (t.score != null) e.bestScore = Math.max(e.bestScore ?? 0, t.score);
      if (t.bpm && t.score >= 75) e.bestBpm = Math.max(e.bestBpm ?? 0, t.bpm);
    }
  }
  for (const e of g.values()) e.takes.sort((a, b) => a.t - b.t);
  return [...g.values()].sort((a, b) => b.last - a.last);
}

/** Seconds per book over the last `days` days. */
export function secondsByBook(sessions: PracticeSession[], days = 30, now = Date.now()): Record<string, number> {
  const since = dayKey(now - (days - 1) * DAY);
  const by: Record<string, number> = {};
  for (const s of sessions) if (s.day >= since) by[s.book] = (by[s.book] || 0) + (s.seconds || 0);
  return by;
}

/** The grade book's exercises with a marked speed, and the best tempo reached on each (takes ≥ 75). */
export function gradeTargets(sessions: PracticeSession[]) {
  const best: Record<string, number> = {};
  for (const s of sessions) for (const t of s.takes || []) if (t.bpm && t.score >= 75) best[s.itemId] = Math.max(best[s.itemId] || 0, t.bpm);
  return TEMPLATE_EXERCISES.filter((e) => e.book === 'grades' && e.bpm).map((e) => ({
    id: e.id,
    title: e.title,
    group: e.group,
    target: e.bpm!,
    best: best[e.id] || 0,
  }));
}
