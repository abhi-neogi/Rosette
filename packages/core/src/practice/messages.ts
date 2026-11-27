// A few words for the Home page, drawn from the practice log: one that encourages (what is going well) and one
// that suggests (what to try next). The streak is already shown beside it, so progress on the music itself
// (a faster tempo, better takes) comes before it. Each rule that applies offers a message with a priority; the highest wins, and
// equals take turns by the day, so the page changes from day to day but not from visit to visit.

import { type PracticeSession } from './log';
import { summary } from './progress';

export interface HomeMessage {
  kind: 'cheer' | 'idea';
  /** which rule made it (for tests, and for telling messages apart) */
  rule: string;
  text: string;
  /** where acting on it starts: an app path */
  to?: string;
}

const DAY = 86_400_000;
const STREAK_MILESTONES = [3, 5, 7, 10, 14, 21, 30, 50, 75, 100, 150, 200, 365];
const HOUR_MILESTONES = [1, 5, 10, 25, 50, 100, 200, 500, 1000];

const mins = (s: number) => Math.round(s / 60);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const daysAgo = (t: number, now: number) => Math.floor((startOf(now) - startOf(t)) / DAY);
function startOf(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

interface Item {
  key: string;
  title: string;
  pieceId: string | null;
  sessions: PracticeSession[]; // oldest first
}

/** Sessions grouped by what was practised (an exercise in a key, or a piece). */
function items(sessions: PracticeSession[]): Item[] {
  const m = new Map<string, Item>();
  for (const s of [...sessions].sort((a, b) => a.start - b.start)) {
    const key = s.pieceId ? `piece|${s.pieceId}` : s.exKey || s.title;
    if (!key) continue;
    const it = m.get(key) ?? { key, title: s.title || 'this exercise', pieceId: s.pieceId ?? null, sessions: [] };
    it.title = s.title || it.title;
    it.sessions.push(s);
    m.set(key, it);
  }
  return [...m.values()];
}

const linkTo = (it: Item) => (it.pieceId ? `/pieces/${it.pieceId}` : '/practice');

/** The messages for today: at most one of each kind. `goalMin`: the daily goal; `now`: the time (tests). */
export function homeMessages(sessions: PracticeSession[], goalMin: number, now = Date.now()): HomeMessage[] {
  const cheers: (HomeMessage & { p: number })[] = [];
  const ideas: (HomeMessage & { p: number })[] = [];
  const cheer = (p: number, rule: string, text: string, to?: string) =>
    cheers.push({ kind: 'cheer', p, rule, text, to });
  const idea = (p: number, rule: string, text: string, to?: string) => ideas.push({ kind: 'idea', p, rule, text, to });

  const log = sessions.filter((s) => s.start <= now);
  if (!log.length) {
    cheer(10, 'first', 'Every guitarist starts with a first minute. Today could be yours.');
    idea(20, 'first-step', 'Start with a scale at an easy tempo: C major at 60 BPM is a good first step.', '/practice');
    return pick(cheers, ideas, now);
  }

  const x = summary(log, now);
  const todayMin = mins(x.todaySeconds);
  const last = Math.max(...log.map((s) => s.start));
  const away = daysAgo(last, now);
  const all = items(log);
  const hour = new Date(now).getHours();

  // ---------- encouraging ----------
  if (todayMin >= goalMin)
    cheer(90, 'goal-met', `You've reached today's goal: ${plural(todayMin, 'minute')}. Lovely work.`);
  else if (todayMin > 0)
    cheer(
      60,
      'goal-near',
      `${plural(todayMin, 'minute')} in today. ${plural(goalMin - todayMin, 'more minute')} and you've met your goal.`,
    );

  if (x.streak >= 3 && x.streak === x.bestStreak)
    cheer(72, 'streak-best', `${x.streak} days in a row: your longest streak yet.`);
  else if (STREAK_MILESTONES.includes(x.streak))
    cheer(72, 'streak', `${x.streak} days in a row. That's how a habit is made.`);
  else if (x.streak >= 2) cheer(55, 'streak', `${x.streak} days in a row. Keep it going.`);

  // a faster tempo this week than ever before, on something practised before this week
  const weekAgo = now - 7 * DAY;
  for (const it of all) {
    const before = it.sessions.filter((s) => s.start < weekAgo && s.maxBpm);
    const recent = it.sessions.filter((s) => s.start >= weekAgo && s.maxBpm);
    if (!before.length || !recent.length) continue;
    const was = Math.max(...before.map((s) => s.maxBpm!));
    const now_ = Math.max(...recent.map((s) => s.maxBpm!));
    if (now_ > was)
      cheer(
        80 + Math.min(9, now_ - was) / 10,
        'tempo-up',
        `${it.title} is up to ${now_} BPM, from ${was}.`,
        linkTo(it),
      );
  }

  if (x.avgScore != null && x.prevAvgScore != null && x.avgScore >= x.prevAvgScore + 5)
    cheer(75, 'scores-up', `Your rated takes average ${x.avgScore} this week, up from ${x.prevAvgScore}.`);

  if (x.weekSeconds >= 15 * 60 && x.prevWeekSeconds > 0 && x.weekSeconds >= x.prevWeekSeconds * 1.2)
    cheer(70, 'week-up', `${mins(x.weekSeconds)} minutes this week, more than last week's ${mins(x.prevWeekSeconds)}.`);

  const hours = x.totalSeconds / 3600;
  const milestone = [...HOUR_MILESTONES].reverse().find((h) => hours >= h);
  if (milestone && x.totalSeconds - x.todaySeconds < milestone * 3600)
    cheer(88, 'hours', `You've now practised for over ${plural(milestone, 'hour')} with Rosette.`); // crossed today

  if (!todayMin && away >= 2)
    cheer(50, 'welcome-back', 'Welcome back. Even ten minutes today keeps your fingers fresh.', '/practice');
  cheer(5, 'steady', 'Steady practice beats long practice. A little today counts.');
  cheer(5, 'steady', `${plural(x.sessions, 'session')} in your log so far. Each one adds up.`);

  // ---------- suggestions ----------
  if (!todayMin && x.streak >= 2 && hour >= 17)
    idea(
      95,
      'streak-at-risk',
      `Your ${x.streak}-day streak is still going. A few minutes tonight keeps it.`,
      '/practice',
    );

  for (const it of all) {
    // shaky takes: the last three rated takes, in the last two weeks, average under 65
    const takes = it.sessions.flatMap((s) => s.takes || []).filter((t) => t.t >= now - 14 * DAY);
    const lastTakes = takes.slice(-3);
    if (lastTakes.length >= 2) {
      const avg = Math.round(lastTakes.reduce((a, t) => a + t.score, 0) / lastTakes.length);
      const bpm = lastTakes[lastTakes.length - 1].bpm;
      if (avg < 65) {
        const slower = bpm ? ` (about ${Math.round((bpm * 0.9) / 2) * 2} BPM)` : '';
        idea(
          90,
          'slow-down',
          `Your last takes of ${it.title} averaged ${avg}. Try it a little slower${slower} until it's clean, then build back up.`,
          linkTo(it),
        );
      }
    }
    // a piece left alone for a while
    const lastTime = it.sessions[it.sessions.length - 1].start;
    const gap = daysAgo(lastTime, now);
    if (it.pieceId && it.sessions.length >= 2 && gap >= 7 && gap <= 45)
      idea(
        80 + Math.min(gap, 30) / 100,
        'revisit',
        `You haven't played ${it.title} for ${gap} days. A quick run-through keeps it in your hands.`,
        linkTo(it),
      );
    // a tempo that hasn't moved in the last four sessions
    const withBpm = it.sessions.filter((s) => s.maxBpm && s.start >= now - 21 * DAY).slice(-4);
    if (withBpm.length === 4 && withBpm.every((s) => s.maxBpm === withBpm[0].maxBpm) && !it.pieceId) {
      const b = withBpm[0].maxBpm!;
      idea(
        70,
        'plateau',
        `${it.title} has been at ${b} BPM for a while. Try a few minutes at ${b + 4}, then come back down.`,
        linkTo(it),
      );
    }
  }

  // most of the week on one thing
  const week = log.filter((s) => s.start >= weekAgo);
  const weekSec = week.reduce((a, s) => a + (s.seconds || 0), 0);
  if (weekSec >= 30 * 60 && week.length >= 3) {
    const byItem = new Map<string, { title: string; sec: number }>();
    for (const s of week) {
      const k = s.pieceId ? `piece|${s.pieceId}` : s.exKey || s.title;
      const e = byItem.get(k) ?? { title: s.title, sec: 0 };
      e.sec += s.seconds || 0;
      byItem.set(k, e);
    }
    const top = [...byItem.values()].sort((a, b) => b.sec - a.sec)[0];
    if (byItem.size >= 1 && top.sec >= weekSec * 0.7)
      idea(
        60,
        'variety',
        `Most of this week went to ${top.title}. Mix in a scale or another piece to keep things fresh.`,
        '/practice',
      );
  }

  const recentSessions = log.filter((s) => s.start >= now - 14 * DAY);
  if (recentSessions.length >= 3 && !recentSessions.some((s) => s.takes?.length))
    idea(
      50,
      'record',
      "Record a take of what you're working on: its rating shows how your timing is coming along.",
      '/practice',
    );

  const lastWeek = log.filter((s) => s.start >= weekAgo);
  if (lastWeek.length >= 3 && lastWeek.reduce((a, s) => a + s.seconds, 0) / lastWeek.length < 5 * 60)
    idea(30, 'longer', 'Short sessions add up. Once a week, try one longer, focused session so a piece can settle.');

  idea(
    10,
    'loop-a-bar',
    'Pick the one bar that trips you up and loop it slowly five times before playing on.',
    '/practice',
  );
  idea(
    10,
    'warm-up',
    'Start with two minutes of a slow scale: it warms the hands and sets the tempo for the rest.',
    '/practice',
  );
  idea(
    10,
    'listen',
    'Before you play a piece, listen to it once with the score. It is easier to play what you can hear.',
  );

  return pick(cheers, ideas, now);
}

/** The best of each kind; equals take turns by the day. */
function pick(
  cheers: (HomeMessage & { p: number })[],
  ideas: (HomeMessage & { p: number })[],
  now: number,
): HomeMessage[] {
  const day = Math.floor(startOf(now) / DAY);
  const best = (list: (HomeMessage & { p: number })[]) => {
    if (!list.length) return null;
    const top = Math.floor(Math.max(...list.map((m) => m.p)));
    const tied = list.filter((m) => Math.floor(m.p) === top).sort((a, b) => b.p - a.p);
    const { p: _p, ...m } = tied[day % tied.length];
    void _p;
    return m;
  };
  return [best(cheers), best(ideas)].filter((m): m is HomeMessage => !!m);
}
