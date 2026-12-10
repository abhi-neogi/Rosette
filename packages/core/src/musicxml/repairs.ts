// Repairs for systematic mistakes in recognised scores. Both change the MusicXML document in place
// and return how many fixes they made.

import { kid, kids, num, positive, txt } from './dom';

interface BarCtx {
  divisions: number;
  beats: number;
  beatType: number;
}
interface Group {
  notes: Element[];
  chords: Element[];
}

const EPS = 1e-6;

/**
 * Printed music often marks triplets ("3") only in the first bar and then leaves them out ("simile").
 * Recognition then reads the later groups as plain eighths: three notes take a beat and a half, so each
 * group runs into the next beat and the last one past the bar line. A group of three beamed, equal notes
 * starting on a beat is made a triplet again when the piece already has triplets or the bar overflows.
 */
export function fixImpliedTriplets(doc: Document): number {
  let fixed = 0;
  const MOVES = new Set(['backup', 'forward']);
  const isTriplet = (t: Element) => num(t, 'actual-notes', 0) === 3 && num(t, 'normal-notes', 0) === 2;
  for (const p of Array.from(doc.querySelectorAll('score-partwise > part'))) {
    const ms = kids(p, 'measure');
    const ctx: BarCtx[] = [];
    let divisions = 1,
      beats = 4,
      beatType = 4;
    for (const m of ms) {
      for (const a of kids(m, 'attributes')) {
        divisions = num(a, 'divisions', divisions);
        const time = kid(a, 'time');
        if (time) {
          beats = positive(time, 'beats', beats);
          beatType = positive(time, 'beat-type', beatType);
        }
      }
      ctx.push({ divisions, beats, beatType });
    }
    // bars with triplets (written, or restored below); a bar next to one may have its triplet marks left out
    const trip = ms.map((m) => Array.from(m.querySelectorAll('note > time-modification')).some(isTriplet));
    // pass 1: bars that overflow (or have a half-marked group)
    const restored = ms.map(() => false);
    ms.forEach((m, i) => {
      const r = fixMeasure(m, ctx[i], false);
      if (r.n) {
        restored[i] = trip[i] = true;
        fixed += r.n;
      }
    });
    // pass 2: one or two bars between bars restored in pass 1 (their marks were left out too).
    // Triplets the recognition marked by itself don't count here: it sometimes marks plain eighths.
    for (let i = 0; i < ms.length; i++) {
      if (trip[i]) continue;
      let j = i;
      while (j < ms.length && !trip[j]) j++;
      if (i > 0 && j < ms.length && j - i <= 2 && restored[i - 1] && restored[j])
        for (let k = i; k < j; k++) fixed += fixMeasure(ms[k], ctx[k], true).n;
      i = j;
    }
  }
  return fixed;

  // One bar. allowNear: convert plain groups even if the bar doesn't overflow (it sits next to triplets).
  function fixMeasure(m: Element, { divisions, beats, beatType }: BarCtx, allowNear: boolean): { n: number; final: boolean } {
    if (beatType === 8 && beats % 3 === 0) return { n: 0, final: true }; // compound time: groups of three are normal
    const beatLen = (divisions * 4) / beatType,
      nominal = beats * beatLen;

    // 1. read the bar as written: where every element sits, and the beamed groups of each voice
    const els = Array.from(m.children);
    const at = new Map<Element, number>(),
      dur = new Map<Element, number>();
    const seqs: Record<string, { open: Group | null }> = {};
    const groups: Group[] = [];
    let cur = 0,
      lastOn = 0,
      over = false;
    for (const el of els) {
      if (el.tagName === 'backup') {
        cur -= num(el, 'duration', 0);
        continue;
      }
      if (el.tagName === 'forward') {
        cur += num(el, 'duration', 0);
        continue;
      }
      if (el.tagName !== 'note') {
        at.set(el, cur);
        continue;
      }
      const chord = !!kid(el, 'chord'),
        grace = !!kid(el, 'grace'),
        d = grace ? 0 : num(el, 'duration', 0);
      const on = chord ? lastOn : cur;
      at.set(el, on);
      dur.set(el, d);
      if (chord) {
        const sq = seqs[txt(el, 'voice', '1')];
        if (sq && sq.open) sq.open.chords.push(el);
        continue;
      }
      lastOn = cur;
      cur += d;
      if (cur > nominal + EPS) over = true;
      if (grace || kid(el, 'cue')) continue;
      const v = txt(el, 'voice', '1'),
        sq = seqs[v] || (seqs[v] = { open: null });
      const b = Array.from(el.children).find((c) => c.tagName === 'beam' && (c.getAttribute('number') || '1') === '1');
      const bt = b ? (b.textContent || '').trim() : null;
      if (bt === 'begin') sq.open = { notes: [el], chords: [] };
      else if ((bt === 'continue' || bt === 'end') && sq.open) {
        sq.open.notes.push(el);
        if (bt === 'end') {
          groups.push(sq.open);
          sq.open = null;
        }
      } else sq.open = null;
    }
    const allowPlain = over || allowNear;

    // 2. groups of three -> triplets. Each fixed group moves the points after it (old time -> new time),
    //    and every other note follows: a note right after a moved one in its voice moves with it.
    const moved = new Map<number, number>(),
      newOn = new Map<Element, number>(),
      newDur = new Map<Element, number>(),
      dropDot = new Set<Element>();
    const mapT = (t: number) => (moved.has(t) ? moved.get(t)! : t);
    const groupOf = new Map<Element, Group>();
    for (const g of groups) groupOf.set(g.notes[0], g);
    const order = els.filter((el) => el.tagName === 'note' && !kid(el, 'chord') && !kid(el, 'grace') && !kid(el, 'cue'));
    order.sort((a, b) => at.get(a)! - at.get(b)! || els.indexOf(a) - els.indexOf(b));
    const last: Record<string, { oldEnd: number; newEnd: number }> = {}; // voice -> where it ended, before and after
    let changed = false;
    const tryGroup = (g: Group, start: number): boolean => {
      if (g.notes.length !== 3 || g.notes.some((n) => kid(n, 'rest'))) return false;
      if (new Set(g.notes.map((n) => txt(n, 'type', ''))).size !== 1) return false;
      const tms = g.notes.map((n) => !!kid(n, 'time-modification'));
      if (tms.every(Boolean)) return false;
      if (!allowPlain && !tms.some(Boolean)) return false; // a plain group only where triplets are likely
      const ds = g.notes.map((n) => dur.get(n)!);
      const plain = ds.filter((_x, i) => !tms[i] && !kid(g.notes[i], 'dot'));
      if (!plain.length) return false;
      const d = Math.min(...plain);
      // each note: plain (d), already marked as a triplet (2d/3), or a stray dot (1.5 d)
      if (
        ds.some(
          (x, i) =>
            !(tms[i]
              ? Math.abs(x - (d * 2) / 3) < EPS
              : x === d || (kid(g.notes[i], 'dot') && Math.abs(x - d * 1.5) < EPS)),
        )
      )
        return false;
      const span = 2 * d,
        step = span / 3;
      if (Math.abs(span - beatLen) > EPS && Math.abs(span - beatLen / 2) > EPS) return false;
      if (Math.abs(step - Math.round(step)) > EPS) return false; // must stay whole divisions
      if (Math.abs(start / span - Math.round(start / span)) > EPS) return false; // a triplet starts on a beat
      g.notes.forEach((n, i) => {
        newOn.set(n, start + i * step);
        newDur.set(n, step);
        if (kid(n, 'dot') && !tms[i]) dropDot.add(n);
      });
      for (const c of g.chords) {
        const host = g.notes.find((n) => at.get(n) === at.get(c));
        if (host) {
          newDur.set(c, step);
          if (kid(c, 'dot')) dropDot.add(c);
        }
      }
      return true;
    };
    for (const n of order) {
      if (newOn.has(n)) continue; // second/third note of a fixed group
      const v = txt(n, 'voice', '1'),
        old = at.get(n)!,
        prev = last[v];
      const base = moved.has(old) ? moved.get(old)! : prev && Math.abs(prev.oldEnd - old) < EPS ? prev.newEnd : old;
      const g = groupOf.get(n);
      if (g && tryGroup(g, base)) {
        const oldEnd = old + g.notes.reduce((a, x) => a + dur.get(x)!, 0);
        moved.set(oldEnd, base + ((2 * newDur.get(n)!) * 3) / 2);
        last[v] = { oldEnd, newEnd: base + newDur.get(n)! * 3 };
        changed = true;
        continue;
      }
      newOn.set(n, base);
      if (base !== old) {
        if (!moved.has(old)) moved.set(old, base);
        moved.set(old + dur.get(n)!, base + dur.get(n)!);
        changed = true;
      }
      last[v] = { oldEnd: old + dur.get(n)!, newEnd: base + dur.get(n)! };
    }
    if (!changed) return { n: 0, final: allowPlain };
    const nFixed = new Set([...newDur.keys()].filter((x) => groupOf.has(x))).size;

    // 3. write the bar again: new lengths for the triplets, everything else moved to match
    for (const n of dropDot) {
      const dt = kid(n, 'dot');
      if (dt) dt.remove();
    }
    for (const [n, d] of newDur) {
      kid(n, 'duration')!.textContent = String(d);
      if (!kid(n, 'time-modification')) {
        const tm = doc.createElementNS(n.namespaceURI, 'time-modification');
        const a = doc.createElementNS(n.namespaceURI, 'actual-notes');
        a.textContent = '3';
        const nn = doc.createElementNS(n.namespaceURI, 'normal-notes');
        nn.textContent = '2';
        tm.append(a, nn);
        const before = Array.from(n.children).find((c) =>
          ['stem', 'notehead', 'notehead-text', 'staff', 'beam', 'notations', 'lyric', 'play', 'listen'].includes(c.tagName),
        );
        n.insertBefore(tm, before || null);
      }
    }
    for (const el of els) if (MOVES.has(el.tagName)) el.remove();
    cur = 0;
    const move = (before: Element, by: number) => {
      if (Math.abs(by) < EPS) return;
      const e = doc.createElementNS(m.namespaceURI, by > 0 ? 'forward' : 'backup'),
        du = doc.createElementNS(m.namespaceURI, 'duration');
      du.textContent = String(Math.abs(by));
      e.append(du);
      m.insertBefore(e, before);
    };
    for (const el of els) {
      if (MOVES.has(el.tagName) || !at.has(el)) continue;
      if (el.tagName === 'note' && kid(el, 'chord')) continue;
      const target = newOn.has(el) ? newOn.get(el)! : mapT(at.get(el)!);
      move(el, target - cur);
      cur = target;
      if (el.tagName === 'note') cur += newDur.has(el) ? newDur.get(el)! : dur.get(el)!;
    }
    return { n: nFixed, final: true };
  }
}

/**
 * Recognition sometimes misreads a time signature, or misses it, so the piece reads as 4/4.
 *
 * At the start: if most bars up to the next change hold the same amount of music, and the signature (or 4/4, when
 * there is none) doesn't fit them, the signature becomes what they hold: a 3/4 whose bars hold two quarters is 2/4,
 * and a missing one over bars of three eighths is 3/8.
 *
 * Mid-piece, recognition sometimes invents a change (a 4/4 in a waltz). If the bars after a change nearly all still
 * hold exactly the old bar's worth of music, the change is dropped.
 */
export function fixTimeSignatures(doc: Document): number {
  let fixed = 0;
  for (const p of Array.from(doc.querySelectorAll('score-partwise > part'))) {
    const ms = kids(p, 'measure');
    let divisions = 1;
    const info = ms.map((m) => {
      let cur = 0,
        max = 0,
        time: Element | null = null;
      for (const el of Array.from(m.children)) {
        if (el.tagName === 'attributes') {
          divisions = num(el, 'divisions', divisions);
          const t = kid(el, 'time');
          if (t) time = t;
        } else if (el.tagName === 'backup') cur -= num(el, 'duration', 0);
        else if (el.tagName === 'forward') {
          cur += num(el, 'duration', 0);
          max = Math.max(max, cur);
        } else if (el.tagName === 'note' && !kid(el, 'chord') && !kid(el, 'grace')) {
          cur += num(el, 'duration', 0);
          max = Math.max(max, cur);
        }
      }
      return { quarters: max / divisions, time };
    });
    const q = (el: Element) => (positive(el, 'beats', 4) * 4) / positive(el, 'beat-type', 4);
    fixed += fixOpening(doc, ms, info, q);
    let prev: Element | null = null;
    for (let i = 0; i < ms.length; i++) {
      const t = info[i].time;
      if (!t) continue;
      if (prev && Math.abs(q(t) - q(prev)) > EPS) {
        let j = i + 1;
        while (j < ms.length && !info[j].time) j++;
        const seg = info.slice(i, j).filter((_x, k) => k < j - i - 1 || j - i === 1); // the last bar may be short
        const oldFit = seg.filter((x) => Math.abs(x.quarters - q(prev!)) < EPS).length;
        const newFit = seg.filter((x) => Math.abs(x.quarters - q(t)) < EPS).length;
        if (seg.length >= 2 && oldFit >= seg.length * 0.6 && oldFit >= newFit * 2) {
          kid(t, 'beats')!.textContent = txt(prev, 'beats', '4');
          kid(t, 'beat-type')!.textContent = txt(prev, 'beat-type', '4');
          fixed++;
          continue; // prev stays the same signature
        }
      }
      prev = t;
    }
  }
  return fixed;
}

const COMMON = ['2/4', '3/4', '4/4', '2/2', '3/2', '3/8', '6/8', '9/8', '12/8'];
const ATTR_AFTER_TIME = [
  'staves',
  'part-symbol',
  'instruments',
  'clef',
  'staff-details',
  'transpose',
  'for-part',
  'directive',
  'measure-style',
];

/** The opening time signature, from what the bars hold (see fixTimeSignatures). */
function fixOpening(
  doc: Document,
  ms: Element[],
  info: { quarters: number; time: Element | null }[],
  q: (el: Element) => number,
): number {
  if (!ms.length) return 0;
  let end = 1;
  while (end < ms.length && !info[end].time) end++;
  // the first bar may be a pickup and the last one short: neither says what a bar holds
  const body = info.slice(1, end - 1);
  if (body.length < 4) return 0;
  const counts = new Map<number, number>();
  for (const x of body)
    if (x.quarters > EPS)
      counts.set(Math.round(x.quarters * 48) / 48, (counts.get(Math.round(x.quarters * 48) / 48) ?? 0) + 1);
  const [held, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  const time = info[0].time;
  const stated = time ? q(time) : 4;
  const fit = body.filter((x) => Math.abs(x.quarters - stated) < EPS).length;
  if (Math.abs(held - stated) < EPS || n < body.length * 0.6 || n < fit * 2) return 0;
  // half as much again as written is triplets read as plain notes (twelve triplet eighths are six quarters):
  // the triplet repair fixes those bars, and needs the signature as written
  if (Math.abs(held - stated * 1.5) < EPS) return 0;
  // the same kind of beat as written when it fits (a 3/4 read for 2/4), else quarters, else eighths...
  const given = time ? positive(time, 'beat-type', 4) : 4;
  const beatType = [given, 4, 8, 16].find(
    (d) => Number.isInteger(Math.round(held * d * 1e6) / 4e6) && (held * d) / 4 >= 1,
  );
  if (!beatType) return 0;
  const beats = String(Math.round((held * beatType) / 4));
  if (!COMMON.includes(`${beats}/${beatType}`)) return 0; // a 5/4 or 7/8 from bars read wrongly isn't likely
  setOpeningTime(doc, ms[0], +beats, beatType);
  return 1;
}

/** Give a part's first bar this time signature: the one it has is changed, or one is added. */
export function setOpeningTime(doc: Document, m: Element, beats: number, beatType: number) {
  let attrs = kid(m, 'attributes');
  const time = kid(attrs, 'time');
  if (time) {
    kid(time, 'beats')!.textContent = String(beats);
    kid(time, 'beat-type')!.textContent = String(beatType);
    time.removeAttribute('symbol'); // a "C" or cut-C sign is no longer what it says
    return;
  }
  if (!attrs) {
    attrs = doc.createElement('attributes');
    m.insertBefore(attrs, m.firstElementChild);
  }
  const t = doc.createElement('time');
  for (const [tag, v] of [
    ['beats', beats],
    ['beat-type', beatType],
  ] as const) {
    const e = doc.createElement(tag);
    e.textContent = String(v);
    t.appendChild(e);
  }
  attrs.insertBefore(t, Array.from(attrs.children).find((c) => ATTR_AFTER_TIME.includes(c.tagName)) ?? null);
}
