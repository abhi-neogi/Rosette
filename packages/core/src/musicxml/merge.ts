// Several readings of one PDF: keep the best version of each bar.
// Each bar is judged in every reading (after the repairs): does it fit the time signature, how much of
// the bar has notes starting in it, does its rhythm match the piece's feel. Ties keep the main reading.

import { kid, kids, num, positive } from './dom';
import { fixImpliedTriplets, fixTimeSignatures } from './repairs';

interface BarContext {
  m: Element;
  divisions: number;
  beats: number;
  beatType: number;
}
type Feel = 'triplet' | 'duple' | null;

function barContexts(part: Element): BarContext[] {
  let divisions = 1,
    beats = 4,
    beatType = 4;
  return kids(part, 'measure').map((m) => {
    for (const a of kids(m, 'attributes')) {
      divisions = positive(a, 'divisions', divisions);
      const t = kid(a, 'time');
      if (t) {
        beats = positive(t, 'beats', beats);
        beatType = positive(t, 'beat-type', beatType);
      }
    }
    return { m, divisions, beats, beatType };
  });
}

const beatLenOf = ({ divisions, beats, beatType }: BarContext) =>
  divisions * (beatType === 8 && beats % 3 === 0 ? (1.5 * 4) / beatType : 4 / beatType);

/** Where a bar's notes start within the beat: on thirds (triplets) or halves. */
function onsetGrid(ctx: BarContext): { thirds: number; halves: number } {
  const beatLen = beatLenOf(ctx);
  let cur = 0,
    lastOn = 0,
    thirds = 0,
    halves = 0;
  for (const el of Array.from(ctx.m.children)) {
    if (el.tagName === 'backup') cur -= num(el, 'duration', 0);
    else if (el.tagName === 'forward') cur += num(el, 'duration', 0);
    else if (el.tagName === 'note' && !kid(el, 'grace')) {
      const chord = !!kid(el, 'chord'),
        on = chord ? lastOn : cur;
      if (!chord) {
        const f = (on / beatLen) % 1;
        if (Math.abs(f - 1 / 3) < 0.02 || Math.abs(f - 2 / 3) < 0.02) thirds++;
        else if (Math.abs(f - 0.5) < 0.02) halves++;
        lastOn = cur;
        cur += num(el, 'duration', 0);
      }
    }
  }
  return { thirds, halves };
}

function barHealth(ctx: BarContext, feel: Feel): number {
  const { m, divisions, beats, beatType } = ctx;
  const beatLen = beatLenOf(ctx);
  const nominal = ((beats * 4) / beatType) * divisions;
  let cur = 0,
    max = 0,
    lastOn = 0;
  const onsets = new Set<number>();
  for (const el of Array.from(m.children)) {
    if (el.tagName === 'backup') cur -= num(el, 'duration', 0);
    else if (el.tagName === 'forward') {
      cur += num(el, 'duration', 0);
      max = Math.max(max, cur);
    } else if (el.tagName === 'note' && !kid(el, 'grace') && !kid(el, 'cue')) {
      const chord = !!kid(el, 'chord'),
        d = num(el, 'duration', 0),
        on = chord ? lastOn : cur;
      if (kid(el, 'pitch')) onsets.add(Math.round((on * 1000) / divisions));
      if (!chord) {
        lastOn = cur;
        cur += d;
        max = Math.max(max, cur);
      }
    }
  }
  const nBeats = Math.max(1, Math.round(nominal / beatLen));
  let covered = 0;
  for (let b = 0; b < nBeats; b++) {
    const a = (b * beatLen * 1000) / divisions,
      z = ((b + 1) * beatLen * 1000) / divisions;
    if ([...onsets].some((o) => o >= a - 1 && o < z - 1)) covered++;
  }
  let score = (6 * covered) / nBeats + Math.min(2, onsets.size * 0.05);
  // a bar that moves in halves in a piece that moves in triplets (or the other way round) is suspect
  if (feel) {
    const g = onsetGrid(ctx),
      off = feel === 'triplet' ? g.halves : g.thirds,
      all = g.thirds + g.halves;
    if (all) score -= (4 * off) / all;
  }
  if (max > nominal + 1e-6) score -= 10;
  else if (max < nominal - 1e-6) score -= (3 * (nominal - max)) / beatLen;
  return score;
}

/** Replace weak bars of `doc` with better versions from the other readings. -> how many bars were taken. */
export function mergeReadings(doc: Document, alternates: string[] | undefined): number {
  const parts = Array.from(doc.querySelectorAll('score-partwise > part'));
  const alts: BarContext[][][] = [];
  for (const xml of alternates || []) {
    try {
      const d = new DOMParser().parseFromString(xml, 'application/xml');
      if (d.querySelector('parsererror')) continue;
      fixTimeSignatures(d);
      fixImpliedTriplets(d);
      const ap = Array.from(d.querySelectorAll('score-partwise > part'));
      // only readings that found the same parts and bars can be combined bar by bar
      if (ap.length !== parts.length || ap.some((p, i) => kids(p, 'measure').length !== kids(parts[i], 'measure').length))
        continue;
      alts.push(ap.map(barContexts));
    } catch {
      /* an unreadable reading is skipped */
    }
  }
  if (!alts.length) return 0;
  let taken = 0;
  parts.forEach((p, pi) => {
    const prim = barContexts(p),
      expected: (number | null)[] = prim.map((c) => c.divisions);
    // the piece's feel, from the main reading: mostly triplets, or mostly halves of the beat
    const tally = prim
      .map(onsetGrid)
      .reduce((a, g) => ({ thirds: a.thirds + g.thirds, halves: a.halves + g.halves }), { thirds: 0, halves: 0 });
    const feel: Feel =
      tally.thirds > tally.halves * 2 ? 'triplet' : tally.halves > tally.thirds * 2 ? 'duple' : null;
    const pick = prim.map((c, mi) => {
      let best = { ctx: c, score: barHealth(c, feel) + 0.5 }; // the main reading wins ties
      for (const a of alts) {
        const sc = barHealth(a[pi][mi], feel);
        if (sc > best.score) best = { ctx: a[pi][mi], score: sc };
      }
      return best.ctx;
    });
    pick.forEach((c, mi) => {
      if (c === prim[mi]) return;
      const imported = doc.importNode(c.m, true) as Element;
      imported.setAttribute('number', prim[mi].m.getAttribute('number') || String(mi + 1));
      p.replaceChild(imported, prim[mi].m);
      expected[mi] = c.divisions;
      taken++;
    });
    // each bar keeps the divisions its own reading counted in
    let declared: number | null = null;
    kids(p, 'measure').forEach((m, mi) => {
      const a = kids(m, 'attributes')[0];
      const own = a && kid(a, 'divisions') && m.firstElementChild === a ? num(a, 'divisions', null) : null;
      if (own != null) declared = own;
      if (declared !== expected[mi]) {
        const at = doc.createElementNS(m.namespaceURI, 'attributes'),
          dv = doc.createElementNS(m.namespaceURI, 'divisions');
        dv.textContent = String(expected[mi]);
        at.append(dv);
        m.insertBefore(at, m.firstElementChild);
        declared = expected[mi];
      }
      for (const x of kids(m, 'attributes')) if (kid(x, 'divisions')) declared = num(x, 'divisions', declared);
    });
  });
  return taken;
}
