// Standard notation for the part shown, drawn by OpenSheetMusicDisplay (loaded only when this view is first
// opened, so the app itself stays small). A cursor follows playback; tapping a bar plays from it; the loop is
// shaded. Positions come from walking OSMD's own cursor once and mapping its time stamps onto our bar starts,
// so they line up with the tab's playback clock.

import type { Measure } from '@rosette/core';
import { useEffect, useRef, useState } from 'react';

import type { Player } from '../audio/player';
import './SheetView.css';

interface Props {
  xml: string;
  partId: string;
  measures: Measure[];
  /** note starts (quarters, toFixed(3)) of the part shown: the cursor stops only there */
  onsets: Set<string>;
  width: number;
  player: Player;
  loop: { a: number; b: number } | null;
  onBar(bar: number, shift: boolean): void;
}

interface Step {
  q: number;
  x: number;
  y: number;
  h: number;
  w: number;
}
interface Box {
  mi: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- OSMD's internals (cursor iterator, graphic sheet) are untyped */
export default function SheetView({ xml, partId, measures, onsets, width, player, loop, onBar }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const osmdBox = useRef<HTMLDivElement>(null); // OSMD owns this element's contents; React never touches them
  const mark = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'drawing' | 'ready' | 'error'>('drawing');
  const [error, setError] = useState('');
  const steps = useRef<Step[]>([]);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const bucket = Math.round(width / 40); // redraw only when the width changes noticeably

  useEffect(() => {
    let cancelled = false;
    setState('drawing');
    (async () => {
      try {
        const { OpenSheetMusicDisplay } = await import('opensheetmusicdisplay');
        if (cancelled || !osmdBox.current) return;
        const el = osmdBox.current;
        el.replaceChildren();
        const zoom = Math.max(0.55, Math.min(1, (host.current?.clientWidth || 1000) / 1150));
        const osmd: any = new OpenSheetMusicDisplay(el, {
          autoResize: false,
          backend: 'svg',
          drawTitle: false,
          drawSubtitle: false,
          drawComposer: false,
          drawLyricist: false,
          drawCredits: false,
          drawPartNames: false,
          drawPartAbbreviations: false,
        });
        await osmd.load(xml);
        if (cancelled) return;
        const ins = osmd.Sheet.Instruments as any[];
        if (ins.some((i) => i.IdString === partId)) ins.forEach((i) => (i.Visible = i.IdString === partId)); // only this part
        osmd.zoom = zoom;
        osmd.render();

        // walk the score once: where each moment sits on the page
        const all: Step[] = [],
          seen = new Set<string>();
        const cur = osmd.cursor;
        cur.show();
        cur.reset();
        const it = cur.Iterator;
        for (let n = 0; !it.EndReached && n < 20000; n++) {
          const m = measures[it.CurrentMeasureIndex];
          if (m) {
            const q = m.start + (it.currentTimeStamp.RealValue - it.CurrentMeasure.AbsoluteTimestamp.RealValue) * 4;
            const k = q.toFixed(4),
              c = cur.cursorElement as HTMLElement;
            if (!seen.has(k) && c) {
              seen.add(k);
              all.push({ q, x: c.offsetLeft, y: c.offsetTop, h: c.offsetHeight, w: c.offsetWidth });
            }
          }
          cur.next();
        }
        cur.hide();
        let use = all.filter((s) => onsets.has(s.q.toFixed(3)));
        if (!use.length) use = all;
        steps.current = use.sort((a, b) => a.q - b.q);

        // where each bar is drawn (OSMD units are 10 px at zoom 1)
        const U = 10 * zoom,
          bx: Box[] = [];
        (osmd.GraphicSheet.MeasureList || []).forEach((row: any[], mi: number) => {
          const gms = (row || []).filter((g) => g && g.PositionAndShape && g.ParentStaff && g.ParentStaff.ParentInstrument.Visible);
          if (!gms.length) return;
          let x0 = Infinity,
            x1 = -Infinity,
            y0 = Infinity,
            y1 = -Infinity;
          for (const g of gms) {
            const p = g.PositionAndShape,
              a = p.AbsolutePosition;
            x0 = Math.min(x0, (a.x + p.BorderLeft) * U);
            x1 = Math.max(x1, (a.x + p.BorderRight) * U);
            y0 = Math.min(y0, (a.y + p.BorderTop) * U);
            y1 = Math.max(y1, (a.y + p.BorderBottom) * U);
          }
          bx.push({ mi, x0, x1, y0, y1 });
        });
        setBoxes(bx);
        setState('ready');
      } catch (e) {
        if (cancelled) return;
        console.error(e);
        setError(/import|fetch|load/i.test(String(e)) ? 'Could not load the sheet music library. Check the connection and try again.' : 'Could not draw this score as sheet music. The tab view still works.');
        setState('error');
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- redraw on new music, part or width only
  }, [xml, partId, bucket]);

  // the playback cursor: moved directly, without re-rendering
  useEffect(() => {
    let shownY = -1;
    return player.onPosition((q) => {
      const m = mark.current;
      if (!m) return;
      if (q == null) {
        m.hidden = true;
        shownY = -1;
        return;
      }
      const list = steps.current;
      let k = -1;
      for (let i = 0; i < list.length; i++) {
        if (list[i].q <= q + 1e-6) k = i;
        else break;
      }
      const s = list[k];
      if (!s) return;
      m.style.left = s.x + s.w / 2 - 1.5 + 'px';
      m.style.top = s.y - 4 + 'px';
      m.style.height = s.h + 8 + 'px';
      m.hidden = false;
      if (s.y !== shownY) {
        shownY = s.y;
        const r = m.getBoundingClientRect();
        if (r.top < 70 || r.bottom > innerHeight - 90) m.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }
    });
  }, [player]);

  // tap a bar: play from it (Shift: loop to it). Some room above and below the staff for ledger-line notes.
  const onClick = (e: React.MouseEvent) => {
    const r = inner.current!.getBoundingClientRect(),
      x = e.clientX - r.left,
      y = e.clientY - r.top;
    let best: Box | null = null,
      bd = Infinity;
    for (const b of boxes) {
      if (x < b.x0 || x > b.x1) continue;
      const d = y < b.y0 ? b.y0 - y : y > b.y1 ? y - b.y1 : 0;
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    if (best && bd < 45) onBar(best.mi, e.shiftKey);
  };

  return (
    <div ref={host} className="sheetview">
      {state === 'drawing' && <p className="muted sv-msg">Drawing the sheet music…</p>}
      {state === 'error' && <p className="error sv-msg">{error}</p>}
      <div className="sv-page" hidden={state === 'error'}>
        <div ref={inner} className="sv-inner" onClick={onClick}>
          <div ref={osmdBox} />
          {loop &&
            boxes
              .filter((b) => b.mi >= loop.a && b.mi <= loop.b)
              .map((b) => <div key={b.mi} className="sv-loop" style={{ left: b.x0, top: b.y0 - 6, width: b.x1 - b.x0, height: b.y1 - b.y0 + 12 }} />)}
          <div ref={mark} className="sv-cursor" hidden />
        </div>
      </div>
    </div>
  );
}
