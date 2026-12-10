// The editing state of an open piece: one PartSession per part (packages/core), the piece's settings, and
// saving both to the server a moment after each change (a burst of clicks becomes one save).

import {
  DEFAULT_SETTINGS,
  PartSession,
  applyOctave,
  type FingeringSettings,
  type OctaveMode,
  type SavedPartChoices,
  type Score,
  type StyleName,
  type TuningName,
} from '@rosette/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { saveEdits, type PieceEdits } from '../api/pieces';

export interface PieceSettings extends FingeringSettings {
  octave: OctaveMode;
  /** the part shown */
  part: number;
  /** a bar change also re-fits this many following bars (0 = that bar only) */
  follow: number;
  /** playback tempo, quarter notes per minute */
  bpm: number;
  /** the time signature the piece starts in, chosen when it was read wrong ("12/8"); '' = as read */
  time: string;
}

/** The time signatures offered when a piece was read with the wrong one. */
export const TIMES = ['2/4', '3/4', '4/4', '2/2', '3/2', '6/4', '3/8', '6/8', '9/8', '12/8'];
/** "12/8" -> { beats: 12, beatType: 8 }; anything else (as read) -> null */
export function parseTime(t: unknown): { beats: number; beatType: number } | null {
  if (typeof t !== 'string' || !TIMES.includes(t)) return null;
  const [beats, beatType] = t.split('/').map(Number);
  return { beats, beatType };
}

const STYLES_OK = new Set(['balanced', 'easy', 'position', 'warm']);
const TUNINGS_OK = new Set(['standard', 'dropD', 'halfDown', 'dadgad', 'openG', 'openD']);

/** Settings saved with the piece, checked (an old or odd value falls back to the default). */
export function readSettings(raw: Record<string, unknown> | null | undefined, fallbackStyle: StyleName, defaultBpm = 80): PieceSettings {
  const r = raw || {};
  const num = (k: string, lo: number, hi: number, d: number) => {
    const v = Number(r[k]);
    return r[k] != null && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : d;
  };
  return {
    style: (STYLES_OK.has(r.style as string) ? r.style : fallbackStyle) as StyleName,
    tuning: (TUNINGS_OK.has(r.tuning as string) ? r.tuning : 'standard') as TuningName,
    capo: num('capo', 0, 9, 0),
    maxFret: num('maxFret', 12, 24, DEFAULT_SETTINGS.maxFret),
    sustain: r.sustain !== false,
    octave: (['auto', 'written', 'sounding'].includes(r.octave as string) ? r.octave : 'auto') as OctaveMode,
    part: num('part', 0, 99, 0),
    follow: num('follow', 0, 64, 0),
    bpm: num('bpm', 20, 300, defaultBpm),
    time: parseTime(r.time) ? (r.time as string) : '',
  };
}

export type SaveState = 'saved' | 'pending' | 'error';

export interface TabEditor {
  settings: PieceSettings;
  session: PartSession;
  /** changes whenever the fingering or choices change (for memos and effects) */
  rev: number;
  set(change: Partial<PieceSettings>): void;
  /** run an editing action on the shown part, re-render and save; returns what the action returns */
  act<T>(fn: (s: PartSession) => T): T;
  saving: SaveState;
}

export function useTabEditor(pieceId: string, score: Score, edits: PieceEdits | null, defaultStyle: StyleName): TabEditor {
  const defaultBpm = score.tempo?.bpm ?? 80;
  const [settings, setSettings] = useState<PieceSettings>(() => readSettings(edits?.settings, defaultStyle, defaultBpm));
  const [rev, setRev] = useState(0);
  const [saving, setSaving] = useState<SaveState>('saved');

  // one session per part, with the saved choices restored before the first solve
  const sessions = useMemo(() => {
    const st = readSettings(edits?.settings, defaultStyle, defaultBpm);
    score.parts.forEach((p) => applyOctave(p, st.octave));
    return score.parts.map((p, i) => {
      const s = new PartSession(p);
      s.restore((edits?.choices?.[i] ?? null) as Partial<SavedPartChoices> | null);
      return s;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- built once per score
  }, [score]);

  const partIdx = Math.min(settings.part, sessions.length - 1);
  const session = sessions[partIdx];
  // keep the shown part solved with the current settings (other parts catch up when they're shown)
  session.follow = settings.follow;
  session.setSettings({ style: settings.style, tuning: settings.tuning, capo: settings.capo, maxFret: settings.maxFret, sustain: settings.sustain });

  // ---- saving ----
  const queued = useRef<{ choices?: boolean; settings?: PieceSettings }>({});
  const timer = useRef(0);
  const flush = useCallback(
    (keepalive = false) => {
      window.clearTimeout(timer.current);
      const q = queued.current;
      queued.current = {};
      if (!q.choices && !q.settings) return;
      const body: Partial<PieceEdits> = {};
      if (q.choices) {
        body.choices = sessions.map((s) => s.toSaved());
        body.choicesAt = Date.now();
      }
      if (q.settings) body.settings = { ...q.settings };
      setSaving('pending');
      saveEdits(pieceId, body, keepalive).then(
        () => setSaving(queued.current.choices || queued.current.settings ? 'pending' : 'saved'),
        () => setSaving('error'),
      );
    },
    [pieceId, sessions],
  );
  const queue = useCallback(
    (what: { choices?: boolean; settings?: PieceSettings }) => {
      Object.assign(queued.current, what);
      setSaving('pending');
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => flush(), 1000);
    },
    [flush],
  );
  useEffect(() => {
    const out = () => flush(true); // the page is closing: send it now, and let it outlive the page
    addEventListener('pagehide', out);
    return () => {
      removeEventListener('pagehide', out);
      flush(true); // leaving the piece
    };
  }, [flush]);

  const set = useCallback(
    (change: Partial<PieceSettings>) => {
      const next = { ...settings, ...change };
      if (change.octave && change.octave !== settings.octave) {
        score.parts.forEach((p) => applyOctave(p, next.octave));
        sessions.forEach((s) => s.restart());
      }
      setSettings(next);
      queue({ settings: next, ...(change.tuning && change.tuning !== settings.tuning ? { choices: true } : {}) });
      setRev((r) => r + 1);
    },
    [settings, score, sessions, queue],
  );

  const act = useCallback(
    <T,>(fn: (s: PartSession) => T): T => {
      const out = fn(session);
      setRev((r) => r + 1);
      queue({ choices: true });
      return out;
    },
    [session, queue],
  );

  return { settings: { ...settings, part: partIdx }, session, rev, set, act, saving };
}
