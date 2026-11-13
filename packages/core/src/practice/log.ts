// Practice sessions: what was practised, for how long, at which tempos, with any rated takes.
// The same shape as the original app's practice log, so the old log imports as it is.

export interface Take {
  t: number;
  bpm: number | null;
  score: number;
  timing?: number;
  notes?: number;
  tone?: number;
  count?: number;
  rh?: string | null;
  withClick?: boolean;
  timingMean?: number | null;
  top?: string[];
  /** a take of a piece: the bars played, and the saved recording */
  piece?: boolean;
  bars?: string;
  recId?: string;
}

export interface PracticeSession {
  /** made in the browser, so a session can be saved again and again (and offline) without duplicates */
  id: string;
  start: number;
  /** local calendar day, "2026-11-13" */
  day: string;
  seconds: number;
  /** the exercise or piece: an exercise id, or "piece" */
  itemId: string;
  /** the book the exercise comes from, "free", or "tabs" for a piece */
  book: string;
  kind: string;
  title: string;
  /** what makes two sessions the same exercise (item, key, quality, number...) */
  exKey: string;
  key?: string | null;
  quality?: string | null;
  num?: number | null;
  rh?: string | null;
  bpms: number[];
  maxBpm: number | null;
  takes: Take[];
  note: string;
  /** a piece from the library (practised on the Tabs page or picked in the practice room) */
  pieceId?: string | null;
  updated?: number;
}

/** Local calendar day of a time, as "YYYY-MM-DD" (practice "today" is the user's today, not UTC's). */
export function dayKey(t: number | Date): string {
  const x = new Date(t);
  return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
}

export const newSessionId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/** 20 s of practice, or any rated take, goes in the log; less is just trying things. */
export const worthSaving = (s: PracticeSession | null | undefined) => !!s && (s.seconds >= 20 || s.takes.length > 0);

export function noteBpm(s: PracticeSession, bpm: number): void {
  if (!s.bpms.includes(bpm)) s.bpms.push(bpm);
  s.maxBpm = Math.max(s.maxBpm || 0, bpm);
}

/** Today's practice: total seconds and time per title, the session in progress included. */
export function today(sessions: PracticeSession[], current: PracticeSession | null, now = Date.now()) {
  const d = dayKey(now);
  const list = sessions.filter((s) => s.day === d && (!current || s.id !== current.id));
  if (current && current.day === d && worthSaving(current)) list.push(current);
  const byTitle = new Map<string, number>();
  for (const s of list) byTitle.set(s.title, (byTitle.get(s.title) || 0) + (s.seconds || 0));
  return {
    seconds: list.reduce((a, s) => a + (s.seconds || 0), 0),
    titles: [...byTitle].sort((a, b) => b[1] - a[1]),
  };
}

/** The fastest tempo with a good rated take (score ≥ 75) for an exercise, optionally in one key. */
export function bestFor(sessions: PracticeSession[], itemId: string, key?: string | null) {
  let best: { bpm: number; score: number } | null = null;
  for (const s of sessions) {
    if (s.itemId !== itemId || (key && s.key && s.key !== key)) continue;
    for (const t of s.takes || []) if (t.bpm && t.score >= 75 && (!best || t.bpm > best.bpm)) best = { bpm: t.bpm, score: t.score };
  }
  return best;
}

export const fmtClock = (sec: number) => {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600),
    m = Math.floor((sec % 3600) / 60),
    x = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
};
export const fmtMinutes = (s: number) => (s < 60 ? Math.round(s) + ' s' : Math.round(s / 60) + ' min');
