// The bar editor: a grid of strings × time slots for one bar, to add notes recognition missed, remove
// wrong ones, or copy a beat to another beat. Ported from the original app.

import { TUNINGS } from '../fingering/engine';
import type { Measure, Note } from '../musicxml/types';
import { addNote, type FingeringSettings, type PartSession } from './session';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
export const beatQuarters = (m: Measure) => (m.beatType === 8 && m.beats % 3 === 0 ? 1.5 : 4 / m.beatType);

/** How long a new note lasts. */
export type NoteLength = 'step' | 'beat' | 'next' | 'bar';

export interface GridCell {
  /** a note starting in this square on this string */
  note: Note | null;
  fret: number | null;
  /** a note started earlier is still sounding here */
  holding: boolean;
}

let counter = 0;
const newId = () => 'a' + Date.now().toString(36) + (counter++).toString(36) + Math.random().toString(36).slice(2, 5);

type History = { kind: 'add'; ids: string[] } | { kind: 'remove'; note: Note; s: number | null } | { kind: 'delete'; id: string };

export class BarEditor {
  /** slots per beat: 2 (eighths), 3 (triplets), 4 (sixteenths) */
  grid: number;
  private history: History[] = [];

  constructor(
    readonly session: PartSession,
    readonly mi: number,
    private settings: () => FingeringSettings,
  ) {
    this.grid = this.guessGrid();
  }

  get measure(): Measure {
    return this.session.part.measures[this.mi];
  }
  get canUndo(): boolean {
    return this.history.length > 0;
  }
  private notesHere(): Note[] {
    return this.session.part.notes.filter((n) => n.measure === this.mi && !n.deleted && !n.grace);
  }
  private posOf(n: Note) {
    return this.session.result.assign.get(n.id);
  }

  /** The grid that fits this bar: thirds of a beat (triplets), quarters (16ths) or halves. */
  guessGrid(): number {
    const p = this.session.part,
      bq = beatQuarters(this.measure);
    const around = p.notes.filter((n) => Math.abs(n.measure - this.mi) <= 1 && !n.deleted);
    const frac = around.map((n) => ((n.start - p.measures[n.measure].start) / bq) % 1);
    if (frac.some((f) => Math.abs(f - 1 / 3) < 0.02 || Math.abs(f - 2 / 3) < 0.02)) return 3;
    if (frac.some((f) => Math.abs(f - 0.25) < 0.02 || Math.abs(f - 0.75) < 0.02)) return 4;
    return 2;
  }

  /** Start time (quarters) of each slot. */
  slots(): number[] {
    const m = this.measure,
      bq = beatQuarters(m);
    const n = Math.max(1, Math.round((m.length / bq) * this.grid));
    return Array.from({ length: n }, (_, i) => m.start + (i * bq) / this.grid);
  }
  /** Beat number (1, 2...) at a slot, or null between beats. */
  beatAt(i: number): number | null {
    const m = this.measure,
      b = (this.slots()[i] - m.start) / beatQuarters(m);
    return near(b, Math.round(b)) ? Math.round(b) + 1 : null;
  }
  get beats(): number {
    return Math.max(1, Math.round(this.measure.length / beatQuarters(this.measure)));
  }

  /** The grid: cells[string][slot]. */
  cells(): GridCell[][] {
    const m = this.measure,
      sl = this.slots(),
      ns = this.notesHere();
    return [0, 1, 2, 3, 4, 5].map((s) =>
      sl.map((t, i) => {
        const next = i + 1 < sl.length ? sl[i + 1] : m.start + m.length;
        const starts = ns.find((n) => {
          const p = this.posOf(n);
          return p && p.s === s && n.start >= t - 1e-3 && n.start < next - 1e-3;
        });
        if (starts) return { note: starts, fret: this.posOf(starts)!.f, holding: false };
        const holds = ns.some((n) => {
          const p = this.posOf(n);
          return p && p.s === s && n.start < t - 1e-3 && n.end > t + 1e-3;
        });
        return { note: null, fret: null, holding: holds };
      }),
    );
  }

  addedCount(): number {
    return this.notesHere().filter((n) => n.added).length;
  }

  private changed() {
    this.session.notesChanged();
    this.session.recompute(false);
  }

  /** Add a note at fret `fret` on string `s`, starting at slot `i`. */
  add(s: number, i: number, fret: number, len: NoteLength): void {
    const p = this.session.part,
      m = this.measure,
      t = this.slots()[i],
      bq = beatQuarters(m),
      endBar = m.start + m.length;
    const st = this.settings();
    const midi = TUNINGS[st.tuning].strings[s] + (st.capo || 0) + fret;
    const step = bq / this.grid;
    let end = len === 'beat' ? t + bq : len === 'bar' ? endBar : t + step;
    if (len === 'next') {
      const nx = this.notesHere()
        .filter((n) => {
          const q = this.posOf(n);
          return q && q.s === s && n.start > t + 1e-3;
        })
        .sort((a, b) => a.start - b.start)[0];
      end = nx ? nx.start : endBar;
    }
    const id = newId();
    const n = addNote(p, { id, m: this.mi, at: t - m.start, dur: Math.max(step / 2, Math.min(end, endBar) - t), w: midi - (p.offset || 0) });
    if (!n) return;
    this.session.locks.set(id, { s, src: 'note' }); // it stays on the string it was put on
    this.history.push({ kind: 'add', ids: [id] });
    this.changed();
  }

  remove(id: string): void {
    const p = this.session.part,
      n = p.notes.find((x) => x.id === id);
    if (!n) return;
    if (n.added) {
      const s = this.posOf(n)?.s ?? null;
      p.notes.splice(p.notes.indexOf(n), 1);
      this.session.locks.delete(id);
      this.history.push({ kind: 'remove', note: n, s });
    } else {
      n.deleted = true;
      this.session.locks.delete(id);
      this.history.push({ kind: 'delete', id });
    }
    this.changed();
  }

  /** Copy the notes starting in beat `from` (0-based) to beat `to`. -> how many were copied */
  copyBeat(from: number, to: number): number {
    if (from === to) return 0;
    const p = this.session.part,
      m = this.measure,
      bq = beatQuarters(m);
    const a = m.start + from * bq,
      shift = (to - from) * bq,
      endBar = m.start + m.length;
    const src = this.notesHere().filter((n) => n.start >= a - 1e-3 && n.start < a + bq - 1e-3);
    const ids: string[] = [];
    for (const n of src) {
      const st = n.start + shift;
      if (st >= endBar - 1e-3) continue;
      const id = newId();
      const nn = addNote(p, { id, m: this.mi, at: st - m.start, dur: Math.min(n.end - n.start, endBar - st), w: n.midi - (p.offset || 0) });
      if (!nn) continue;
      const q = this.posOf(n);
      if (q) this.session.locks.set(id, { s: q.s, src: 'note' });
      ids.push(id);
    }
    if (ids.length) {
      this.history.push({ kind: 'add', ids });
      this.changed();
    }
    return ids.length;
  }

  undo(): void {
    const h = this.history.pop();
    if (!h) return;
    const p = this.session.part;
    if (h.kind === 'add')
      for (const id of h.ids) {
        const i = p.notes.findIndex((n) => n.id === id);
        if (i >= 0) p.notes.splice(i, 1);
        this.session.locks.delete(id);
      }
    if (h.kind === 'remove') {
      p.notes.push(h.note);
      p.notes.sort((x, y) => x.start - y.start);
      if (h.s != null) this.session.locks.set(h.note.id, { s: h.s, src: 'note' });
    }
    if (h.kind === 'delete') {
      const n = p.notes.find((x) => x.id === h.id);
      if (n) n.deleted = false;
    }
    this.changed();
  }
}
