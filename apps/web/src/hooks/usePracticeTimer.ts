// Timing practice: a session per exercise (or piece) that counts seconds while something "keeps it running"
// (the metronome, playback in practice mode, the manual timer), saves every 15 s while it changes, and on
// finishing or leaving the page. Shared by the practice room and practice mode on a piece.

import { dayKey, newSessionId, noteBpm, worthSaving, type PracticeSession, type Take } from '@rosette/core';
import { useCallback, useEffect, useRef, useState } from 'react';

import { beaconSession, saveSession } from '../api/practice';
import { useWakeLock } from './useWakeLock';

export type SessionInfo = Omit<
  PracticeSession,
  'id' | 'start' | 'day' | 'seconds' | 'bpms' | 'maxBpm' | 'takes' | 'note' | 'updated'
>;

export interface PracticeTimer {
  session: PracticeSession | null;
  running: boolean;
  /** use this exercise (a different one finishes the current session first) */
  setExercise(info: SessionInfo): void;
  /** something that keeps the timer running started or stopped (e.g. 'metronome', 'manual') */
  hold(reason: string, on: boolean): void;
  noteBpm(bpm: number): void;
  setNote(note: string): void;
  /** a rated take: it goes in the session (a session with a take is always logged) and is saved now */
  addTake(take: Take): void;
  /** save now and start a fresh session for the same exercise -> what was logged (seconds), or 0 */
  finish(): Promise<number>;
  saveState: 'idle' | 'saved' | 'offline';
}

export function usePracticeTimer(onSaved?: (s: PracticeSession) => void): PracticeTimer {
  const [, render] = useState(0);
  const [saveState, setSaveState] = useState<'idle' | 'saved' | 'offline'>('idle');
  const session = useRef<PracticeSession | null>(null);
  const info = useRef<SessionInfo | null>(null); // the exercise, for the next session after finishing
  const reasons = useRef(new Set<string>());
  const lastTick = useRef<number | null>(null);
  const dirty = useRef(false);
  const saved = useRef(onSaved);
  saved.current = onSaved;

  const fresh = (info: SessionInfo): PracticeSession => ({
    ...info,
    id: newSessionId(),
    start: Date.now(),
    day: dayKey(Date.now()),
    seconds: 0,
    bpms: [],
    maxBpm: null,
    takes: [],
    note: '',
  });

  const flushTime = () => {
    const s = session.current;
    if (!s || lastTick.current == null) return;
    const now = performance.now();
    s.seconds += (now - lastTick.current) / 1000;
    lastTick.current = now;
    dirty.current = true;
  };

  const save = useCallback(async () => {
    const s = session.current;
    if (!worthSaving(s) || !dirty.current) return;
    dirty.current = false;
    const copy = { ...s!, seconds: Math.round(s!.seconds) };
    const ok = await saveSession(copy);
    setSaveState(ok ? 'saved' : 'offline');
    saved.current?.(copy);
  }, []);

  // count every second; save every 15 s
  useEffect(() => {
    const a = window.setInterval(() => {
      if (reasons.current.size) {
        flushTime();
        render((x) => x + 1);
      }
    }, 1000);
    const b = window.setInterval(() => void save(), 15000);
    const leave = () => {
      flushTime();
      const s = session.current;
      if (worthSaving(s) && dirty.current) beaconSession({ ...s!, seconds: Math.round(s!.seconds) });
    };
    addEventListener('pagehide', leave);
    return () => {
      window.clearInterval(a);
      window.clearInterval(b);
      removeEventListener('pagehide', leave);
      flushTime();
      void save(); // leaving the page within the app
    };
  }, [save]);

  const setExercise = useCallback(
    (next: SessionInfo) => {
      info.current = next;
      const s = session.current;
      if (s && s.exKey === next.exKey && s.day === dayKey(Date.now())) {
        s.title = next.title;
        return;
      }
      flushTime();
      void save();
      session.current = fresh(next);
      if (reasons.current.size) lastTick.current = performance.now();
      render((x) => x + 1);
    },
    [save],
  );

  const hold = useCallback((reason: string, on: boolean) => {
    if (on) {
      reasons.current.add(reason);
      if (lastTick.current == null) lastTick.current = performance.now();
    } else {
      reasons.current.delete(reason);
      if (!reasons.current.size) {
        flushTime();
        lastTick.current = null;
      }
    }
    render((x) => x + 1);
  }, []);

  const finish = useCallback(async () => {
    flushTime();
    const s = session.current;
    if (!s) return 0;
    const secs = worthSaving(s) ? Math.round(s.seconds) : 0;
    if (secs) {
      dirty.current = true;
      await save();
    }
    session.current = info.current ? fresh(info.current) : null;
    if (reasons.current.size) lastTick.current = performance.now();
    render((x) => x + 1);
    return secs;
  }, [save]);

  // the screen stays on while the timer runs (metronome, playback, a take, the manual timer)
  useWakeLock(reasons.current.size > 0);

  return {
    session: session.current,
    running: reasons.current.size > 0,
    setExercise,
    hold,
    noteBpm: (b) => {
      if (session.current) {
        noteBpm(session.current, b);
        dirty.current = true;
      }
    },
    setNote: (n) => {
      if (session.current) {
        session.current.note = n;
        dirty.current = true;
        render((x) => x + 1);
      }
    },
    addTake: (t) => {
      const s = session.current;
      if (!s) return;
      s.takes = [...s.takes, t];
      if (t.bpm) noteBpm(s, t.bpm);
      dirty.current = true;
      flushTime();
      void save();
      render((x) => x + 1);
    },
    finish,
    saveState,
  };
}
