// Parity with the original app's generator (theory.js, patterns.js, scaleinfo.js, staff.js): every exercise
// the generator can make, in every root, gives the same notes, fingerings, explanations and notation.
// Runs only when ROSETTE_PARITY_DIR points at a SheetMusicHelper folder (only read).

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ROOTS,
  TYPES,
  applyPlacement,
  buildExercise,
  byCounts,
  inPosition,
  layoutStaff,
  positions,
  scaleInfo,
  scaleInfoText,
  scaleInfoTitle,
  type ExerciseType,
  type GenSettings,
} from '../src';

const DIR = process.env.ROSETTE_PARITY_DIR;
const enabled = !!DIR && existsSync(join(DIR, 'tabs', 'theory.js'));

/* eslint-disable @typescript-eslint/no-explicit-any */
const old: any = enabled
  ? (() => {
      const req = createRequire(import.meta.url);
      const w = globalThis as any;
      w.Theory = req(join(DIR!, 'tabs', 'theory.js'));
      // the other files are browser scripts that set window.X
      for (const f of ['patterns.js', 'scaleinfo.js', 'staff.js']) new Function(readFileSync(join(DIR!, 'tabs', f), 'utf8'))();
      return { T: w.Theory, P: w.ScalePatterns, I: w.ScaleInfo, S: w.StaffTab };
    })()
  : null;

function* allSettings(): Generator<GenSettings> {
  for (const type of Object.keys(TYPES) as ExerciseType[])
    for (const option of Object.keys(TYPES[type].options))
      for (const root of ROOTS)
        for (const octaves of [1, 2, 3])
          for (const start of ['low', 'middle'] as const)
            for (const direction of ['updown', 'up'] as const)
              for (const together of type === 'interval' ? [false, true] : [false])
                yield { type, option, root, octaves, start, direction, together };
}
const spelled = (events: any[][]) => events.map((e) => e.map((n: any) => [n.L, n.acc, n.oct, n.midi]));
const fing = (a: any[][]) => a.map((e) => e.map((x: any) => x && [x.s, x.f, x.fg ?? 0]));

describe.skipIf(!enabled)('generator parity with the original app', () => {
  it('builds every exercise the same way', () => {
    let n = 0;
    for (const st of allSettings()) {
      const a = old.T.build(st),
        b = buildExercise(st);
      const label = JSON.stringify(st);
      expect(spelled(b.events), label).toEqual(spelled(a.events));
      expect([b.sig, b.kind, b.label, b.key, b.octaves, [...b.pcs].sort()], label).toEqual([a.sig, a.kind, a.label, a.key, a.octaves, [...a.pcs].sort()]);
      n++;
    }
    console.log(`theory: ${n} exercises identical`);
  });

  it('places scale shapes and positions the same way', () => {
    let n = 0;
    for (const st of allSettings()) {
      if ((st.type !== 'scale' && st.type !== 'mode') || st.option === 'chromatic' || st.direction !== 'updown' || st.start !== 'low') continue;
      const ex = buildExercise(st);
      const asc: number[] = [];
      for (const e of ex.events) {
        if (asc.length && e[0].midi < asc[asc.length - 1]) break;
        asc.push(e[0].midi);
      }
      for (const counts of [[2, 3, 4, 3, 3], [3, 3, 3, 3, 3, 3], [2, 2, 2, 2, 2, 2]])
        for (const rs of [6, 5, 4]) {
          const pa = old.P.byCounts(asc, rs, counts),
            pb = byCounts(asc, rs, counts);
          expect(pb && fing([pb]), JSON.stringify([st, counts, rs])).toEqual(pa && fing([pa]));
          if (pa) expect(fing(applyPlacement(ex.events, pb!))).toEqual(fing(old.P.apply(ex.events, pa)));
          n++;
        }
      expect(positions(asc)).toEqual(old.P.positions(asc));
      for (let h = 0; h <= 14; h++) {
        const pa = old.P.inPosition(asc, h),
          pb = inPosition(asc, h);
        expect(pb && fing([pb]), JSON.stringify([st, h])).toEqual(pa && fing([pa]));
        n++;
      }
    }
    console.log(`patterns: ${n} placements identical`);
  });

  it('explains every choice with the same text', () => {
    let n = 0;
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
    for (const st of allSettings()) {
      if (st.octaves !== 1 || st.start !== 'low' || st.direction !== 'updown') continue;
      const div = document.createElement('div');
      div.innerHTML = old.I.html(st);
      const info = scaleInfo(st)!;
      expect(norm(scaleInfoText(info)), JSON.stringify(st)).toBe(norm(div.textContent || ''));
      expect(scaleInfoTitle(st)).toBe(old.I.title(st));
      n++;
    }
    console.log(`scale info: ${n} explanations identical`);
  });

  it('lays out notation and tab the same way', () => {
    let n = 0;
    const r = (v: any) => Math.round(+v * 100) / 100;
    for (const st of allSettings()) {
      if (st.start !== 'low' || st.root.length > 1 || st.octaves === 3) continue;
      const ex = buildExercise(st),
        oldEx = old.T.build(st);
      const assign = ex.events.map((e, i) => e.map((_n, j) => ({ s: (i + j) % 6, f: (i * 3) % 13, fg: i % 5 })));
      for (const [beats, unit, rhythm] of [[4, 4, '1'], [3, 4, '3'], [6, 8, '2'], [4, 4, 'dotted']] as const) {
        const box = document.createElement('div');
        old.S.render(box, oldEx, { assign, beats, unit, rhythm, width: 640 });
        const oldSvgs = [...box.querySelectorAll('svg')];
        const lay = layoutStaff(ex, { assign, beats, unit, rhythm, width: 640 });
        expect(lay.systems.length).toBe(oldSvgs.length);
        lay.systems.forEach((sys, si) => {
          const svg = oldSvgs[si];
          expect([sys.width, sys.height, sys.label]).toEqual([+svg.getAttribute('width')!, +svg.getAttribute('height')!, svg.getAttribute('aria-label')]);
          const want = [...svg.querySelectorAll('line,rect,ellipse,circle,path,text')].map((e) => {
            const g = (k: string) => r(e.getAttribute(k));
            switch (e.tagName) {
              case 'line': return `line ${g('x1')} ${g('y1')} ${g('x2')} ${g('y2')}`;
              case 'rect': return `rect ${g('x')} ${g('y')} ${g('width')} ${g('height')}`;
              case 'ellipse': return `ellipse ${g('cx')} ${g('cy')} ${g('rx')} ${g('ry')}`;
              case 'circle': return `circle ${g('cx')} ${g('cy')} ${g('r')}`;
              case 'path': return `path ${e.getAttribute('d')}`;
              default: return `text ${g('x')} ${g('y')} ${e.textContent}`;
            }
          }); // prettier-ignore
          const got = sys.prims.map((p) => {
            switch (p.t) {
              case 'line': return `line ${r(p.x1)} ${r(p.y1)} ${r(p.x2)} ${r(p.y2)}`;
              case 'rect': return `rect ${r(p.x)} ${r(p.y)} ${r(p.w)} ${r(p.h)}`;
              case 'ellipse': return `ellipse ${r(p.cx)} ${r(p.cy)} ${r(p.rx)} ${r(p.ry)}`;
              case 'circle': return `circle ${r(p.cx)} ${r(p.cy)} ${r(p.r)}`;
              case 'path': return `path ${p.d}`;
              default: return `text ${r(p.x)} ${r(p.y)} ${p.text}`;
            }
          }); // prettier-ignore
          expect(got.sort(), JSON.stringify([st, beats, unit, rhythm, si])).toEqual(want.sort());
        });
        n++;
      }
    }
    console.log(`notation: ${n} layouts identical`);
  });
});
