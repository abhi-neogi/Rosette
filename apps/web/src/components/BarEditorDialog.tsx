// Editing one bar's notes on a grid (strings × time slots): add what recognition missed, remove what it
// invented, copy a beat. Tap an empty square and type the fret; tap a note to remove it.

import { BarEditor, TUNINGS, noteName, type FingeringSettings, type NoteLength, type PartSession } from '@rosette/core';
import { useEffect, useMemo, useRef, useState } from 'react';

import './BarEditorDialog.css';

interface Props {
  session: PartSession;
  bar: number;
  settings: FingeringSettings;
  /** the notes changed: re-render the tab and save */
  onChanged(): void;
  onClose(): void;
}

const GRIDS: [number, string][] = [
  [2, 'Eighths'],
  [3, 'Triplets'],
  [4, 'Sixteenths'],
];

export default function BarEditorDialog({ session, bar, settings, onChanged, onClose }: Props) {
  const dlg = useRef<HTMLDialogElement>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const ed = useMemo(() => new BarEditor(session, bar, () => settingsRef.current), [session, bar]);
  const [, redraw] = useState(0);
  const [len, setLen] = useState<NoteLength>('next');
  const [asking, setAsking] = useState<{ s: number; i: number } | null>(null);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(1);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const d = dlg.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);

  const changed = (m = '') => {
    setMsg(m);
    redraw((x) => x + 1);
    onChanged();
  };
  const m = ed.measure;
  const slots = ed.slots();
  const cells = ed.cells();
  const names = TUNINGS[settings.tuning].strings.map((x) => noteName(x).replace(/\d+$/, ''));
  const beats = ed.beats;
  const added = ed.addedCount();

  return (
    <dialog ref={dlg} className="bared" aria-labelledby="bared-h" onCancel={(e) => (e.preventDefault(), onClose())}>
      <div className="be-head">
        <h2 id="bared-h">Edit bar {m.number}</h2>
        <button className="btn sm" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <p className="muted small">
        Tap an empty square and type a fret to add a note; tap a note to remove it. Added notes stay on the string you put them
        on.
      </p>
      {m.suspect && <p className="be-warn small">⚠ {m.suspect}</p>}

      <div className="row be-tools">
        <div className="seg" role="group" aria-label="Grid">
          {GRIDS.map(([k, l]) => (
            <button key={k} aria-pressed={ed.grid === k} onClick={() => ((ed.grid = k), redraw((x) => x + 1))}>
              {l}
            </button>
          ))}
        </div>
        <label className="small">
          New notes last{' '}
          <select value={len} onChange={(e) => setLen(e.target.value as NoteLength)}>
            <option value="next">until the next note</option>
            <option value="step">one square</option>
            <option value="beat">one beat</option>
            <option value="bar">to the end of the bar</option>
          </select>
        </label>
      </div>

      <div className="be-scroll">
        <table className="be-grid">
          <thead>
            <tr>
              <th />
              {slots.map((_, i) => {
                const b = ed.beatAt(i);
                return (
                  <th key={i} className={b ? 'beat' : ''}>
                    {b ? `beat ${b}` : '·'}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {cells.map((row, s) => (
              <tr key={s}>
                <td className="sname">
                  {s + 1} {names[s]}
                </td>
                {row.map((c, i) => (
                  <td key={i}>
                    {asking && asking.s === s && asking.i === i ? (
                      <FretInput
                        label={`Fret on string ${s + 1}`}
                        onDone={(f) => {
                          setAsking(null);
                          if (f != null) {
                            ed.add(s, i, f, len);
                            changed();
                          }
                        }}
                      />
                    ) : (
                      <button
                        className={(c.note ? 'on' + (c.note.added ? ' add' : '') : c.holding ? 'hold' : '') + (ed.beatAt(i) && i ? ' beat1' : '')}
                        aria-label={c.note ? `${noteName(c.note.midi)}${c.note.added ? ' (added by you)' : ''}: remove` : `Add a note on string ${s + 1}`}
                        onClick={() => {
                          if (c.note) {
                            ed.remove(c.note.id);
                            changed();
                          } else setAsking({ s, i });
                        }}
                      >
                        {c.fret ?? ''}
                      </button>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="row be-tools">
        <span className="small">Copy beat</span>
        <select aria-label="Copy from beat" value={from} onChange={(e) => setFrom(+e.target.value)}>
          {Array.from({ length: beats }, (_, b) => (
            <option key={b} value={b}>
              {b + 1}
            </option>
          ))}
        </select>
        <span className="small">to beat</span>
        <select aria-label="Copy to beat" value={to} onChange={(e) => setTo(+e.target.value)}>
          {Array.from({ length: beats }, (_, b) => (
            <option key={b} value={b}>
              {b + 1}
            </option>
          ))}
        </select>
        <button
          className="btn sm"
          onClick={() => {
            const n = ed.copyBeat(from, to);
            if (n) changed(`Copied ${n} ${n === 1 ? 'note' : 'notes'} from beat ${from + 1} to beat ${to + 1}.`);
            else setMsg(from === to ? 'Choose two different beats.' : `Beat ${from + 1} has no notes to copy.`);
          }}
        >
          Copy
        </button>
      </div>

      <div className="be-foot">
        <span className="small muted" role="status">
          {msg || (added ? `${added} ${added === 1 ? 'note' : 'notes'} added by you in this bar` : '')}
        </span>
        <button className="btn sm" disabled={!ed.canUndo} onClick={() => (ed.undo(), changed())}>
          Undo
        </button>
        <button className="btn primary sm" onClick={onClose}>
          Done
        </button>
      </div>
    </dialog>
  );
}

function FretInput({ label, onDone }: { label: string; onDone(f: number | null): void }) {
  const done = useRef(false);
  const finish = (v: string) => {
    if (done.current) return;
    done.current = true;
    const f = parseInt(v, 10);
    onDone(!isNaN(f) && f >= 0 && f <= 24 ? f : null);
  };
  return (
    <input
      autoFocus
      className="be-input"
      type="text"
      inputMode="numeric"
      maxLength={2}
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(e.currentTarget.value);
        if (e.key === 'Escape') {
          e.stopPropagation();
          e.preventDefault();
          finish('');
        }
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}
