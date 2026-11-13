// Lays out a generated exercise as standard notation (treble clef with an 8: guitar sounds an octave lower)
// with tab underneath, in the metronome's time signature and rhythm. Returns drawing primitives per line
// ("system"); the app turns them into SVG. Ported from the original app (staff.js), geometry unchanged.

import type { Fingered } from './patterns';
import type { GenExercise } from './theory';

const g = 8; // staff line gap
const tg = 12; // tab line gap
const BOTTOM_LINE = 30; // diatonic step of E4, the bottom staff line
const SHARP_STEPS = [38, 35, 39, 36, 33, 37, 34]; // F C G D A E B
const FLAT_STEPS = [34, 37, 33, 36, 31, 35, 29]; // B E A D G C F
const SHARP_LETTERS = [3, 0, 4, 1, 5, 2, 6],
  FLAT_LETTERS = [6, 2, 5, 1, 4, 0, 3];
/** note values per beat for each metronome rhythm (for a quarter-note beat) */
const RHYTHM: Record<string, { vals: number[]; tup?: number; text?: string; dots?: number[] }> = {
  '1': { vals: [4] }, '2': { vals: [8, 8] }, '3': { vals: [8, 8, 8], tup: 3 }, '4': { vals: [16, 16, 16, 16] },
  '6': { vals: [16, 16, 16, 16, 16, 16], tup: 6 }, swing: { vals: [8, 8], text: 'Swing' },
  dotted: { vals: [8, 16], dots: [1, 0] }, gallop: { vals: [8, 16, 16] }, rgallop: { vals: [16, 16, 8] },
}; // prettier-ignore
const ACC: Record<string, string> = { '-2': '𝄫', '-1': '♭', 0: '♮', 1: '♯', 2: '𝄪' };
const REST: Record<number, string> = { 1: '𝄻', 2: '𝄼', 4: '𝄽', 8: '𝄾', 16: '𝄿', 32: '𝅀' };
const levels = (v: number) => (v >= 32 ? 3 : v >= 16 ? 2 : v >= 8 ? 1 : 0);

/** A drawing primitive; `ev` groups the shapes of one exercise event (to light it up while playing). */
export type Prim =
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; cls: string; ev?: number }
  | { t: 'rect'; x: number; y: number; w: number; h: number; cls: string; ev?: number }
  | { t: 'ellipse'; cx: number; cy: number; rx: number; ry: number; rot: number; cls: string; ev?: number }
  | { t: 'circle'; cx: number; cy: number; r: number; cls: string; ev?: number }
  | { t: 'path'; d: string; cls: string; ev?: number }
  | { t: 'text'; x: number; y: number; text: string; cls: string; music?: boolean; size?: number; anchor?: 'start' | 'middle' | 'end'; ev?: number };

export interface StaffSystem {
  width: number;
  height: number;
  /** "Bars 1 to 3" */
  label: string;
  prims: Prim[];
}
export interface StaffLayout {
  systems: StaffSystem[];
  /** a note above the music (swing) */
  note?: string;
  events: number;
}

interface NoteItem {
  step: number;
  show: number | null;
  tab: Fingered | null;
}
interface Item {
  rest?: boolean;
  whole?: boolean;
  i?: number;
  notes?: NoteItem[];
  val: number;
  dot?: number;
  beat: number;
  sub: number;
  w: number;
  x: number;
  // set while drawing
  stemUp?: boolean;
  stemX?: number;
  baseY?: number;
  wantTip?: number;
  tipY?: number;
}

export interface StaffOptions {
  assign?: (Fingered | null)[][];
  beats?: number;
  unit?: number;
  rhythm?: string;
  width?: number;
}

export function layoutStaff(ex: GenExercise, opts: StaffOptions): StaffLayout {
  const beats = opts.beats || 4,
    unit = opts.unit || 4;
  const R = RHYTHM[opts.rhythm || '1'] || RHYTHM['1'];
  const npb = R.vals.length,
    perBar = beats * npb;
  const scale = unit / 4;
  const vals = R.vals.map((v) => v * scale);
  const restBeatVal = 4 * scale;
  const W = Math.max(320, opts.width || 700);

  // key signature as letter -> accidental
  const sigAcc = [0, 0, 0, 0, 0, 0, 0];
  if (ex.sig > 0) SHARP_LETTERS.slice(0, ex.sig).forEach((L) => (sigAcc[L] = 1));
  if (ex.sig < 0) FLAT_LETTERS.slice(0, -ex.sig).forEach((L) => (sigAcc[L] = -1));

  // ----- slots: one per exercise event, padded with rests to whole bars -----
  const nBars = Math.max(1, Math.ceil(ex.events.length / perBar));
  const bars: Item[][] = [];
  for (let b = 0; b < nBars; b++) {
    const state: Record<string, number> = {};
    const items: Item[] = [];
    for (let bt = 0; bt < beats; bt++) {
      const first = b * perBar + bt * npb;
      if (first >= ex.events.length) {
        items.push({ rest: true, val: restBeatVal, beat: bt, sub: 0, whole: true, w: 0, x: 0 });
        continue;
      }
      for (let sb = 0; sb < npb; sb++) {
        const i = first + sb;
        if (i >= ex.events.length) {
          items.push({ rest: true, val: vals[sb], beat: bt, sub: sb, w: 0, x: 0 });
          continue;
        }
        const notes = ex.events[i].map((n, j) => {
          const wOct = n.oct + 1; // guitar music is written an octave above the sound
          const step = n.L + 7 * wOct,
            key = n.L + '_' + wOct;
          const cur = key in state ? state[key] : sigAcc[n.L];
          const show = n.acc !== cur ? n.acc : null;
          state[key] = n.acc;
          return { step, show, tab: opts.assign && opts.assign[i] ? opts.assign[i][j] : null };
        });
        items.push({ i, notes, val: vals[sb], dot: R.dots ? R.dots[sb] : 0, beat: bt, sub: sb, w: 0, x: 0 });
      }
    }
    bars.push(items);
  }

  // ----- widths -----
  const beatW = npb === 1 ? 46 : npb * 21;
  const slotBase = beatW / npb;
  bars.forEach((items) =>
    items.forEach((it) => {
      it.w = it.whole ? beatW : slotBase;
      if (it.notes && it.notes.some((n) => n.show != null)) it.w += 7;
      if (it.notes && it.notes.some((n) => n.tab && n.tab.f >= 10)) it.w = Math.max(it.w, 22);
      if (it.notes && it.notes.some((n) => n.tab && n.tab.fg)) it.w += 4;
    }),
  );
  const barPad = 12;
  const barW = (items: Item[]) => barPad + items.reduce((s, it) => s + it.w, 0) + 6;
  const sigW = Math.abs(ex.sig) * 8 + (ex.sig ? 6 : 0);
  const headerW = (first: boolean) => 34 + sigW + (first ? 22 : 0);

  // ----- systems -----
  const groups: { bars: number[]; used: number; first: boolean }[] = [];
  let cur: (typeof groups)[number] | null = null;
  bars.forEach((items, b) => {
    const w = barW(items);
    if (!cur || (cur.bars.length && cur.used + w > W - headerW(cur.first) - 4)) {
      cur = { bars: [], used: 0, first: !groups.length };
      groups.push(cur);
    }
    cur.bars.push(b);
    cur.used += w;
  });
  const sysH = 7 * g + 4 * g + 6 * g + 5 * tg + 3 * g;

  const systems: StaffSystem[] = groups.map((sys, si) => {
    const P: Prim[] = [];
    const hw = headerW(sys.first);
    const avail = W - hw - 4;
    const last = si === groups.length - 1;
    const stretch = last && sys.used < avail * 0.7 ? 1 : avail / sys.used;
    const svgW = last && stretch === 1 ? hw + sys.used + 4 : W;
    const staffTop = 7 * g,
      staffBot = staffTop + 4 * g,
      tabTop = staffBot + 6 * g,
      tabBot = tabTop + 5 * tg;
    const yOf = (step: number) => staffBot - ((step - BOTTOM_LINE) * g) / 2;
    const x1 = svgW - 2;
    for (let l = 0; l < 5; l++) P.push({ t: 'line', x1: 4, x2: x1, y1: staffTop + l * g, y2: staffTop + l * g, cls: 'st-line' });
    for (let l = 0; l < 6; l++) P.push({ t: 'line', x1: 4, x2: x1, y1: tabTop + l * tg, y2: tabTop + l * tg, cls: 'st-line' });
    P.push({ t: 'line', x1: 4, x2: 4, y1: staffTop, y2: staffBot, cls: 'st-bar' });
    P.push({ t: 'line', x1: 4, x2: 4, y1: tabTop, y2: tabBot, cls: 'st-bar' });
    // clef with the small 8 below (guitar sounds an octave lower), TAB label
    P.push({ t: 'text', x: 7, y: staffTop + 3 * g + 1, text: '𝄞', cls: 'st-clef', music: true, size: 4.6 * g });
    P.push({ t: 'text', x: 14, y: staffBot + 2.6 * g, text: '8', cls: 'st-small' });
    ['T', 'A', 'B'].forEach((c, k) => P.push({ t: 'text', x: 11, y: tabTop + tg * 1.2 + k * tg * 1.25, text: c, cls: 'st-tablbl' }));
    // key signature
    let x = 32;
    const sigSteps = ex.sig > 0 ? SHARP_STEPS.slice(0, ex.sig) : FLAT_STEPS.slice(0, -ex.sig);
    for (const st of sigSteps) {
      P.push({ t: 'text', x, y: yOf(st) + g * 0.45, text: ex.sig > 0 ? '♯' : '♭', cls: 'st-acc', music: true, size: 2.6 * g });
      x += 8;
    }
    if (ex.sig) x += 6;
    if (sys.first) {
      P.push({ t: 'text', x: x + 6, y: staffTop + 2 * g - 1, text: String(beats), cls: 'st-time' });
      P.push({ t: 'text', x: x + 6, y: staffBot - 1, text: String(unit), cls: 'st-time' });
    }
    x = hw;
    P.push({ t: 'text', x: x + 2, y: staffTop - 2.2 * g, text: String(sys.bars[0] + 1), cls: 'st-barnum' });

    for (const b of sys.bars) {
      const items = bars[b];
      let bx = x + barPad * stretch;
      items.forEach((it) => {
        it.x = bx + it.w * stretch * 0.42;
        bx += it.w * stretch;
      });
      x += barW(items) * stretch;
      const isLast = b === bars.length - 1;
      P.push({ t: 'line', x1: x, x2: x, y1: staffTop, y2: staffBot, cls: 'st-bar' });
      P.push({ t: 'line', x1: x, x2: x, y1: tabTop, y2: tabBot, cls: 'st-bar' });
      if (isLast) {
        P.push({ t: 'rect', x: x - 1, y: staffTop, w: 3.5, h: 4 * g, cls: 'st-thick' });
        P.push({ t: 'rect', x: x - 1, y: tabTop, w: 3.5, h: 5 * tg, cls: 'st-thick' });
        P.push({ t: 'line', x1: x - 5, x2: x - 5, y1: staffTop, y2: staffBot, cls: 'st-bar' });
        P.push({ t: 'line', x1: x - 5, x2: x - 5, y1: tabTop, y2: tabBot, cls: 'st-bar' });
      }
      // ----- per beat: noteheads, stems, beams -----
      for (let bt = 0; bt < beats; bt++) {
        const its = items.filter((it) => it.beat === bt);
        for (const it of its.filter((it) => it.rest))
          P.push({ t: 'text', x: it.x - 4, y: staffTop + 2 * g + (it.val >= 8 ? 4 : 6), text: REST[it.val] || REST[4], cls: 'st-rest', music: true, size: 3.6 * g });
        const notes = its.filter((it) => !it.rest);
        if (!notes.length) continue;
        // beam groups: runs of beamable notes inside the beat
        const runs: Item[][] = [];
        let run: Item[] = [];
        for (const it of its) {
          if (!it.rest && levels(it.val) > 0) run.push(it);
          else {
            if (run.length) runs.push(run);
            run = [];
            if (!it.rest) runs.push([it]);
          }
        }
        if (run.length) runs.push(run);
        runs.forEach((grp) => drawGroup(P, grp, yOf, tabTop));
        if (R.tup && notes.length === its.length) {
          const mid = (its[0].x + its[its.length - 1].x) / 2;
          const up = its[0].stemUp;
          const y = up ? Math.min(...its.map((i) => i.tipY!)) - 5 : Math.max(...its.map((i) => i.tipY!)) + 12;
          P.push({ t: 'text', x: mid + (up ? 3 : -3), y, text: String(R.tup), cls: 'st-tup', anchor: 'middle' });
        }
      }
    }
    return { width: svgW, height: sysH, label: `Bars ${sys.bars[0] + 1} to ${sys.bars[sys.bars.length - 1] + 1}`, prims: P };
  });
  return { systems, note: R.text ? R.text + ' (play pairs of eighths long–short)' : undefined, events: ex.events.length };
}

/** Noteheads, accidentals, ledger lines, stems, beams/flags and tab numbers for one beam group. */
function drawGroup(P: Prim[], grp: Item[], yOf: (s: number) => number, tabTop: number) {
  const rx = g * 0.62,
    ry = g * 0.44;
  const avg = grp.reduce((s, it) => s + it.notes!.reduce((a, n) => a + n.step, 0) / it.notes!.length, 0) / grp.length;
  const up = avg < 34; // below the middle line: stems up
  for (const it of grp) {
    const ev = it.i!;
    const steps = it.notes!.map((n) => n.step);
    const lo = Math.min(...steps),
      hi = Math.max(...steps);
    // ledger lines
    for (let s = 28; s >= lo; s -= 2) P.push({ t: 'line', x1: it.x - rx - 3, x2: it.x + rx + 3, y1: yOf(s), y2: yOf(s), cls: 'st-line', ev });
    for (let s = 40; s <= hi; s += 2) P.push({ t: 'line', x1: it.x - rx - 3, x2: it.x + rx + 3, y1: yOf(s), y2: yOf(s), cls: 'st-line', ev });
    it.notes!.forEach((n, k) => {
      const y = yOf(n.step);
      P.push({ t: 'ellipse', cx: it.x, cy: y, rx, ry, rot: -20, cls: it.val <= 2 ? 'hd open' : 'hd', ev });
      if (it.dot) P.push({ t: 'circle', cx: it.x + rx + 4, cy: n.step % 2 === 0 ? y - g / 2 : y, r: 1.6, cls: 'hd', ev });
      if (n.show != null)
        P.push({ t: 'text', x: it.x - rx - 3 - (k % 2) * 7, y: y + g * 0.45, text: ACC[String(n.show)], cls: 'st-acc', anchor: 'end', music: true, size: 2.6 * g, ev });
      if (n.tab) {
        const ty = tabTop + n.tab.s * tg;
        const txt = String(n.tab.f),
          w = txt.length * 7 + 3;
        P.push({ t: 'rect', x: it.x - w / 2, y: ty - 6, w, h: 12, cls: 'tbg', ev });
        P.push({ t: 'text', x: it.x, y: ty + 4, text: txt, cls: 'tf', anchor: 'middle', ev });
        // left-hand finger, small, to the lower right of the fret
        if (n.tab.fg) P.push({ t: 'text', x: it.x + w / 2 + 0.5, y: ty + 8, text: String(n.tab.fg), cls: 'tfg', ev });
      }
    });
    it.stemUp = up;
    it.stemX = up ? it.x + rx - 0.6 : it.x - rx + 0.6;
    it.baseY = up ? yOf(lo) : yOf(hi);
    it.wantTip = up ? yOf(hi) - 3.3 * g : yOf(lo) + 3.3 * g;
  }
  if (grp[0].val <= 1) return; // whole notes: no stems
  // beam line through the stem tips, gently sloped
  const a = grp[0],
    z = grp[grp.length - 1];
  let slope = grp.length > 1 ? (z.wantTip! - a.wantTip!) / Math.max(1, z.stemX! - a.stemX!) : 0;
  slope = Math.max(-0.12, Math.min(0.12, slope));
  const tips = grp.map((it) => it.wantTip! - slope * (it.stemX! - a.stemX!));
  const b0 = up ? Math.min(...tips) : Math.max(...tips);
  for (const it of grp) {
    it.tipY = b0 + slope * (it.stemX! - a.stemX!);
    P.push({ t: 'line', x1: it.stemX!, x2: it.stemX!, y1: it.baseY!, y2: it.tipY, cls: 'st-stem', ev: it.i });
  }
  const th = g * 0.5,
    dir = up ? 1 : -1;
  if (grp.length === 1) {
    const it = grp[0]; // flags
    for (let l = 0; l < levels(it.val); l++) {
      const y = it.tipY! + dir * l * g * 0.8;
      P.push({ t: 'path', d: `M${it.stemX} ${y} c 1 ${dir * 5} ${7} ${dir * 6} ${6} ${dir * 13}`, cls: 'st-flag', ev: it.i });
    }
    return;
  }
  const beam = (xa: number, xb: number, l: number) => {
    const ya = b0 + slope * (xa - a.stemX!) + dir * l * g * 0.78,
      yb = b0 + slope * (xb - a.stemX!) + dir * l * g * 0.78;
    const t = up ? th : -th;
    P.push({ t: 'path', d: `M${xa} ${ya} L${xb} ${yb} L${xb} ${yb + t} L${xa} ${ya + t} Z`, cls: 'st-beam' });
  };
  beam(a.stemX!, z.stemX!, 0);
  for (let l = 1; l < 3; l++) {
    let k = 0;
    while (k < grp.length) {
      if (levels(grp[k].val) <= l) {
        k++;
        continue;
      }
      let e = k;
      while (e + 1 < grp.length && levels(grp[e + 1].val) > l) e++;
      if (e > k) beam(grp[k].stemX!, grp[e].stemX!, l);
      else beam(k > 0 ? grp[k].stemX! - 8 : grp[k].stemX!, k > 0 ? grp[k].stemX! : grp[k].stemX! + 8, l); // stub
      k = e + 1;
    }
  }
}
