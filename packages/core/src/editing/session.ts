// Editing one part's fingering: versions, other fingerings for a bar, choosing a note's string, fixing pitches,
// undo, and saving/restoring the user's choices. Ported from the original app (app.js), same behaviour.
//
// Choices are kept as "locks" (the user chose this string) and "pins" (keep this note where it is while
// something nearby is re-fitted). The solver treats both as fixed strings.

import {
  STYLES,
  TUNINGS,
  noteName,
  penaltiesFrom,
  sameAssign,
  solve,
  type Placement,
  type Solution,
  type SolveOptions,
  type StyleName,
  type TuningName,
} from '../fingering/engine';
import type { Note, Part } from '../musicxml/types';

const VERSION_PENALTY = 1.2;

export interface Lock {
  s: number;
  /** 'note': chosen for this note; 'bar': came from a bar's other fingering (gives way when re-fitting) */
  src: 'note' | 'bar';
}

export interface FingeringSettings {
  style: StyleName;
  tuning: TuningName;
  capo: number;
  maxFret: number;
  /** keep held notes ringing on their strings */
  sustain: boolean;
}
export const DEFAULT_SETTINGS: FingeringSettings = { style: 'balanced', tuning: 'standard', capo: 0, maxFret: 19, sustain: true };

/** A note added by hand in the bar editor: bar, place in the bar and length (quarters), written pitch. */
export interface AddedNote {
  id: string;
  m: number;
  at: number;
  dur: number;
  w: number;
}

/** What is saved with a piece, per part. The same shape as the original app, so its saved choices carry over. */
export interface SavedPartChoices {
  locks: [string, Lock][];
  pins: [string, number][];
  /** the exact fingering last seen (restored as pins, so it reappears as it was) */
  assign: [string, number][] | null;
  /** pitch fixes and deletions: [id, semitones, deleted] */
  edits: [string, number, boolean][];
  added: AddedNote[];
}

/** A note shaped like the parser's, so the tab, playback and rating treat it like any other. */
export function addNote(p: Part, a: AddedNote): Note | null {
  const m = p.measures[a.m];
  if (!m || p.notes.some((n) => n.id === a.id)) return null;
  const start = m.start + a.at,
    end = Math.min(m.start + m.length, start + a.dur);
  const n: Note = {
    id: a.id,
    legacyId: a.id,
    written: a.w,
    flat: false,
    start,
    end,
    measure: a.m,
    voice: '9',
    staff: '1',
    grace: false,
    given: null,
    segs: [{ start, end, measure: a.m }],
    added: true,
    edit: 0,
    midi: a.w + (p.offset || 0),
  };
  Object.defineProperty(n, 'els', { value: [], enumerable: false });
  p.notes.push(n);
  p.notes.sort((x, y) => x.start - y.start);
  return n;
}

export class PartSession {
  locks = new Map<string, Lock>();
  pins = new Map<string, number>();
  versions: Map<string, Placement>[] = [];
  vIdx = 0;
  /** fingerings already shown for a bar (↻ cycles through them) */
  barHist: Record<number, Map<string, Placement>[]> = {};
  undoStack: { id: string; edit: number; deleted: boolean }[] = [];
  /** 0 = a bar change touches that bar only; N = the next N bars re-fit around it */
  follow = 0;
  result!: Solution;
  private settings: FingeringSettings = DEFAULT_SETTINGS;
  private settingsKey = '';
  private byId: Map<string, Note> | null = null;

  constructor(readonly part: Part) {}

  // ---------- settings and solving ----------
  private opts(): SolveOptions {
    const s = this.settings;
    return { tuning: TUNINGS[s.tuning].strings, capo: s.capo, maxFret: s.maxFret, style: STYLES[s.style], sustain: s.sustain };
  }
  private lockMap(withPins = true): Map<string, number> {
    const m = new Map<string, number>(withPins ? this.pins : []);
    for (const [id, v] of this.locks) m.set(id, v.s);
    return m;
  }
  /** Use these settings; any change starts the versions over (and a new tuning clears the chosen strings). */
  setSettings(s: FingeringSettings): void {
    const key = JSON.stringify(s);
    if (key === this.settingsKey && this.result) return;
    if (this.settingsKey && s.tuning !== this.settings.tuning) this.locks.clear();
    const first = !this.settingsKey;
    this.settings = s;
    this.settingsKey = key;
    if (first) this.recompute(false);
    else this.restart();
  }
  /** Versions start over (after a settings change). */
  restart(): void {
    this.versions = [];
    this.vIdx = 0;
    this.barHist = {};
    this.pins.clear();
    this.recompute(true);
  }
  recompute(fresh: boolean): void {
    if (fresh) this.pins.clear();
    if (fresh || !this.versions.length) {
      this.versions = [];
      this.vIdx = 0;
      this.barHist = {};
    }
    const o = this.opts();
    o.locks = this.lockMap();
    o.penalties = penaltiesFrom(this.versions.slice(0, this.vIdx), VERSION_PENALTY);
    const res = solve(this.part, o);
    this.versions[this.vIdx] = res.assign;
    this.result = res;
  }
  note(id: string): Note | undefined {
    if (!this.byId || this.byId.size !== this.part.notes.length) this.byId = new Map(this.part.notes.map((n) => [n.id, n]));
    return this.byId.get(id);
  }
  private label = (mi: number) => this.part.measures[mi].number;

  // ---------- whole-piece versions ----------
  /** A different fingering for the whole piece, pushed away from the earlier ones. -> a message, or null if none */
  anotherVersion(): string | null {
    const n = this.versions.length;
    const o = this.opts();
    o.locks = this.lockMap(false);
    const ids = this.part.notes.map((x) => x.id);
    let res: Solution | null = null;
    for (const w of [1, 2.5, 5]) {
      o.penalties = penaltiesFrom(this.versions, VERSION_PENALTY * w);
      res = solve(this.part, o);
      if (!this.versions.some((v) => sameAssign(v, res!.assign, ids))) break;
      res = null;
    }
    if (!res) return null;
    this.versions.push(res.assign);
    this.vIdx = n;
    this.barHist = {};
    this.pins.clear();
    this.result = res;
    return 'Version ' + (n + 1) + ': ' + this.diffSummary(this.versions[n - 1] || this.versions[0], res.assign);
  }
  goVersion(i: number): void {
    if (i < 0 || i >= this.versions.length) return;
    this.vIdx = i;
    this.barHist = {};
    this.pins.clear();
    this.recompute(false);
  }
  private diffSummary(a: Map<string, Placement>, b: Map<string, Placement>): string {
    let changed = 0;
    const bars = new Set<number>();
    for (const n of this.part.notes) {
      const x = a.get(n.id),
        y = b.get(n.id);
      if (x && y && x.s !== y.s) {
        changed++;
        bars.add(n.measure);
      }
    }
    return changed ? changed + ' notes moved in ' + bars.size + (bars.size === 1 ? ' bar' : ' bars') : 'same as before';
  }

  // ---------- one bar ----------
  private windowEnd(mi: number) {
    return Math.min(this.part.measures.length - 1, mi + this.follow);
  }
  /** Freeze every note outside bars [from..to] at its current string; free the ones inside. */
  private freezeOutside(from: number, to: number) {
    const cur = this.result.assign;
    for (const n of this.part.notes) {
      if (n.measure >= from && n.measure <= to) {
        this.pins.delete(n.id);
        continue;
      }
      const a = cur.get(n.id);
      if (a && !this.locks.has(n.id)) this.pins.set(n.id, a.s);
    }
  }
  private followMessage(before: Map<string, Placement>, mi: number, to: number, head: string): string {
    if (to <= mi) return head;
    let moved = 0;
    for (const n of this.part.notes)
      if (n.measure > mi && n.measure <= to) {
        const a = before.get(n.id),
          b = this.result.assign.get(n.id);
        if (a && b && a.s !== b.s) moved++;
      }
    const range = this.label(mi + 1) + (to > mi + 1 ? '–' + this.label(to) : '');
    return head + ' · bars ' + range + ' re-fitted' + (moved ? ' (' + moved + (moved === 1 ? ' note' : ' notes') + ' moved)' : ', no changes needed');
  }

  /** Another fingering for one bar (↻). Bars outside the edit window stay; bars inside it re-fit around it. */
  nextBarVariant(mi: number): string {
    const to = this.windowEnd(mi);
    const inWin = (id: string) => {
      const n = this.note(id);
      return !!n && n.measure >= mi && n.measure <= to;
    };
    const cur = this.result.assign;
    const inBar = new Set(this.part.notes.filter((n) => n.measure === mi && !n.deleted).map((n) => n.id));
    if (!inBar.size) return 'Bar ' + this.label(mi) + ' has no notes.';
    const snap = (a: Map<string, Placement>) => {
      const m = new Map<string, Placement>();
      for (const id of inBar) if (a.has(id)) m.set(id, a.get(id)!);
      return m;
    };
    const hist = this.barHist[mi] || (this.barHist[mi] = [snap(cur)]);
    const o = this.opts();
    const locks = new Map<string, number>();
    for (const [id, v] of cur) if (!inWin(id)) locks.set(id, v.s);
    for (const [id, v] of this.locks) if (inWin(id) && (v.src === 'note' || !inBar.has(id))) locks.set(id, v.s);
    o.locks = locks;
    let found: Map<string, Placement> | null = null;
    for (const w of [2.5, 6, 15]) {
      const pen = penaltiesFrom(this.versions.slice(0, this.vIdx), VERSION_PENALTY);
      for (const [k, v] of penaltiesFrom(hist, w, (id) => inBar.has(id))) pen.set(k, (pen.get(k) || 0) + v);
      o.penalties = pen;
      const sn = snap(solve(this.part, o).assign);
      if (!hist.some((h) => sameAssign(h, sn, [...inBar]))) {
        found = sn;
        break;
      }
    }
    if (!found) {
      // cycle back to the first fingering this bar had
      if (hist.length > 1) {
        const f = hist.shift()!;
        hist.push(f);
        return this.applyBar(mi, f, inBar, 'Bar ' + this.label(mi) + ': back to the first fingering');
      }
      return 'Bar ' + this.label(mi) + ' has no other comfortable fingering in this style.';
    }
    hist.push(found);
    return this.applyBar(mi, found, inBar, 'Bar ' + this.label(mi) + ': fingering ' + hist.length + ' (↻ again for more)');
  }
  private applyBar(mi: number, assign: Map<string, Placement>, inBar: Set<string>, head: string): string {
    const to = this.windowEnd(mi),
      before = this.result.assign;
    this.freezeOutside(mi, to);
    for (const id of inBar) {
      const v = assign.get(id),
        old = this.locks.get(id);
      if (v && !(old && old.src === 'note')) this.locks.set(id, { s: v.s, src: 'bar' });
    }
    // bar-level choices in the follow window give way so those bars can re-fit
    for (const n of this.part.notes)
      if (n.measure > mi && n.measure <= to) {
        const l = this.locks.get(n.id);
        if (l && l.src === 'bar') this.locks.delete(n.id);
      }
    this.recompute(false);
    return this.followMessage(before, mi, to, head);
  }
  /** Undo the user's choices in one bar (×). */
  resetBar(mi: number): void {
    this.freezeOutside(mi, this.windowEnd(mi));
    for (const n of this.part.notes) if (n.measure === mi) this.locks.delete(n.id);
    delete this.barHist[mi];
    this.recompute(false);
  }
  /** Bars where the user chose strings. */
  customBars(): Set<number> {
    const out = new Set<number>();
    for (const id of this.locks.keys()) {
      const n = this.note(id);
      if (n) out.add(n.measure);
    }
    return out;
  }

  // ---------- one note ----------
  chooseString(id: string, s: number): string {
    const n = this.note(id);
    if (!n) return '';
    const to = this.windowEnd(n.measure),
      before = this.result.assign;
    this.freezeOutside(n.measure, to);
    for (const x of this.part.notes)
      if (x.measure > n.measure && x.measure <= to) {
        const l = this.locks.get(x.id);
        if (l && l.src === 'bar') this.locks.delete(x.id);
      }
    this.locks.set(id, { s, src: 'note' });
    delete this.barHist[n.measure];
    this.recompute(false);
    return this.followMessage(before, n.measure, to, noteName(n.midi, n.flat && !n.edit) + ' moved to string ' + (s + 1));
  }
  /** Let the app choose this note's string again. */
  unlock(id: string): void {
    this.locks.delete(id);
    this.recompute(false);
  }
  /** Fix a wrong pitch by some semitones (recognition misread it). */
  editPitch(id: string, semitones: number): void {
    const n = this.note(id);
    if (!n) return;
    this.undoStack.push({ id, edit: n.edit || 0, deleted: !!n.deleted });
    n.edit = (n.edit || 0) + semitones;
    n.midi = n.written + (this.part.offset || 0) + n.edit;
    this.locks.delete(id);
    this.recompute(false);
  }
  deleteNote(id: string): void {
    const n = this.note(id);
    if (!n) return;
    this.undoStack.push({ id, edit: n.edit || 0, deleted: false });
    n.deleted = true;
    this.locks.delete(id);
    this.recompute(false);
  }
  /** Undo the last pitch fix or deletion. */
  undo(): boolean {
    const u = this.undoStack.pop();
    if (!u) return false;
    const n = this.note(u.id);
    if (!n) return false;
    n.edit = u.edit;
    n.deleted = u.deleted;
    n.midi = n.written + (this.part.offset || 0) + (n.edit || 0);
    this.recompute(false);
    return true;
  }
  /** Forget every string the user chose in this part. */
  clearChoices(): void {
    this.locks.clear();
    this.pins.clear();
    this.barHist = {};
    this.recompute(false);
  }

  // ---------- saving ----------
  toSaved(): SavedPartChoices {
    const p = this.part;
    return {
      locks: [...this.locks],
      pins: [...this.pins],
      assign: this.result ? [...this.result.assign].map(([id, v]) => [id, v.s]) : null,
      edits: p.notes.filter((n) => (n.edit || n.deleted) && !n.added).map((n) => [n.id, n.edit || 0, !!n.deleted]),
      added: p.notes
        .filter((n) => n.added)
        .map((n) => ({
          id: n.id,
          m: n.measure,
          at: +(n.start - p.measures[n.measure].start).toFixed(6),
          dur: +(n.end - n.start).toFixed(6),
          w: n.written,
        })),
    };
  }
  /** Bring back saved choices (before the first solve). Choices for notes that no longer exist are dropped. */
  restore(sv: Partial<SavedPartChoices> | null | undefined): void {
    if (!sv) return;
    const p = this.part;
    for (const a of sv.added || []) addNote(p, a);
    this.byId = null;
    for (const [id, ed, del] of sv.edits || []) {
      const n = this.note(id);
      if (n) {
        n.edit = ed;
        n.deleted = del;
        n.midi = n.written + (p.offset || 0) + ed;
      }
    }
    for (const [id, v] of sv.locks || []) if (this.note(id)) this.locks.set(id, v);
    for (const [id, v] of sv.pins || []) if (this.note(id)) this.pins.set(id, v);
    // the exact fingering last seen is kept as it was
    for (const [id, v] of sv.assign || []) if (this.note(id) && !this.locks.has(id) && !this.pins.has(id)) this.pins.set(id, v);
  }
  /** Notes were added or removed outside the session (bar editor): refresh the lookup. */
  notesChanged(): void {
    this.byId = null;
  }
}
