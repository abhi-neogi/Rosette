// Plain-text tab, the kind shared on forums: one line per string, bars separated by |, wrapped at 78 columns.

import { TUNINGS, noteName, type Solution, type TuningName } from '../fingering/engine';
import { layoutBars } from './layout';
import type { Part } from '../musicxml/types';

export function asciiTab(part: Part, res: Solution, tuning: TuningName, header: string): string {
  const bars = layoutBars(part, res);
  const names = TUNINGS[tuning].strings.map((m, i) => {
    const n = noteName(m).replace(/-?\d+$/, '');
    return i === 0 ? n.toLowerCase() : n;
  });
  const blocks: string[] = [];
  let rows = names.map((n) => n.padEnd(2) + '|'),
    width = 3;
  const flush = () => {
    blocks.push(rows.join('\n'));
    rows = names.map((n) => n.padEnd(2) + '|');
    width = 3;
  };
  for (const B of bars) {
    const ts = [...B.xs.keys()].sort((a, b) => a - b);
    const cols = ts.map((t) => {
      const c = new Array<string>(6).fill('');
      for (const ev of B.events)
        if (Math.abs(ev.t - t) < 1e-4)
          for (const n of ev.on) {
            const a = res.assign.get(n.id);
            if (a) c[a.s] = String(a.f);
          }
      for (const tie of B.ties)
        if (Math.abs(tie.t - t) < 1e-4) {
          const a = res.assign.get(tie.n.id);
          if (a && !c[a.s]) c[a.s] = '(' + a.f + ')';
        }
      return c;
    });
    const seg = names.map(() => '-');
    for (const c of cols) {
      const w = Math.max(1, ...c.map((x) => x.length));
      c.forEach((x, s) => (seg[s] += (x || '').padEnd(w, '-') + '-'));
    }
    const segW = seg[0].length + 1;
    if (width + segW > 78 && width > 3) flush();
    seg.forEach((x, s) => (rows[s] += x + '|'));
    width += segW;
  }
  flush();
  return header + '\n\n' + blocks.join('\n\n') + '\n';
}
