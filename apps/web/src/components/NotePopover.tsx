// Tapping a note: pick which string to play it on, let the app choose again, fix a misread pitch, or delete it.
// Next to the note on a wide screen; a sheet at the bottom of the screen on a phone.

import { TUNINGS, candidates, noteName, type PartSession, type TuningName } from '@rosette/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import './NotePopover.css';

const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th'];

interface Props {
  session: PartSession;
  noteId: string;
  anchor: DOMRect;
  tuning: TuningName;
  capo: number;
  maxFret: number;
  onString(s: number): void;
  onUnlock(): void;
  onPitch(semitones: number): void;
  onDelete(): void;
  onClose(): void;
}

export default function NotePopover(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const n = p.session.note(p.noteId);
  const narrow = matchMedia('(max-width: 640px)').matches;

  // place it under the note (or above, if there's no room), inside the window
  useLayoutEffect(() => {
    if (narrow || !ref.current) return;
    const pw = ref.current.offsetWidth,
      ph = ref.current.offsetHeight,
      r = p.anchor;
    const left = Math.max(12, Math.min(r.left + r.width / 2 - pw / 2, document.documentElement.clientWidth - pw - 12));
    let top = r.bottom + 8;
    if (r.bottom + ph + 16 > innerHeight && r.top > ph + 16) top = r.top - ph - 8;
    setPos({ left: left + scrollX, top: top + scrollY });
  }, [p.anchor, p.noteId, narrow]);

  // focus the current choice once per note
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"], .np-opt, button')?.focus({ preventScroll: true });
  }, [p.noteId]);
  // Escape or a tap elsewhere closes it (another note just moves it)
  const close = useRef(p.onClose);
  close.current = p.onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!ref.current?.contains(t) && !t.closest?.('.tabview .note')) close.current();
    };
    addEventListener('keydown', onKey);
    addEventListener('pointerdown', onDown);
    return () => {
      removeEventListener('keydown', onKey);
      removeEventListener('pointerdown', onDown);
    };
  }, []);

  if (!n) return null;
  const a = p.session.result.assign.get(n.id);
  const locked = p.session.locks.has(n.id);
  const strings = TUNINGS[p.tuning].strings;
  const cands = candidates(n.midi, strings, p.capo, p.maxFret);
  const bar = p.session.part.measures[n.measure].number;

  return (
    <div
      ref={ref}
      className={'notepop' + (narrow ? ' sheet' : '')}
      role="dialog"
      aria-label={`Note ${noteName(n.midi, n.flat && !n.edit)} in bar ${bar}`}
      style={narrow ? undefined : { left: pos?.left ?? -9999, top: pos?.top ?? 0 }}
    >
      <div className="np-head">
        <h3>
          {noteName(n.midi, n.flat && !n.edit)}
          {n.edit ? <span className="muted small"> (edited)</span> : null}
        </h3>
        <button className="btn sm" onClick={p.onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <p className="muted small">
        Bar {bar} · {cands.length ? 'choose where to play it' : 'out of range for this tuning'}
      </p>
      <div className="np-opts">
        {cands.map((c) => (
          <button key={c.s} className={'np-opt' + (locked ? ' locked' : '')} aria-pressed={a?.s === c.s} onClick={() => p.onString(c.s)}>
            <b>fret {c.f}</b>
            <span>
              {ORD[c.s]} string ({noteName(strings[c.s]).replace(/\d+$/, '')})
            </span>
          </button>
        ))}
      </div>
      {locked && (
        <button className="btn sm" onClick={p.onUnlock}>
          Let the app choose
        </button>
      )}
      <p className="np-lbl">Wrong note? Fix the pitch</p>
      <div className="np-row">
        <button className="btn sm" onClick={() => p.onPitch(-1)}>
          ♭ −1
        </button>
        <button className="btn sm" onClick={() => p.onPitch(1)}>
          ♯ +1
        </button>
        <button className="btn sm" onClick={() => p.onPitch(-12)}>
          8va ↓
        </button>
        <button className="btn sm" onClick={() => p.onPitch(12)}>
          8va ↑
        </button>
        <button className="btn sm danger" onClick={p.onDelete}>
          Delete note
        </button>
      </div>
    </div>
  );
}
