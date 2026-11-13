// Draws a generated exercise's notation and tab (layout from packages/core) and lights up the note being played.
// The highlight moves by toggling a class on the shapes of one event, without re-rendering React.

import type { Prim, StaffLayout } from '@rosette/core';
import { memo, useEffect, useRef } from 'react';

import './StaffView.css';

const MUSIC = "'Noto Music', 'Bravura Text', 'Apple Symbols', 'Segoe UI Symbol', serif";

/** Something that says which event is playing (-1: none). */
export interface EventCursor {
  subscribe(fn: (i: number) => void): () => void;
}

function draw(p: Prim, k: number) {
  const ev = p.ev != null ? { 'data-ev': p.ev } : {};
  switch (p.t) {
    case 'line':
      return <line key={k} x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} className={p.cls} {...ev} />;
    case 'rect':
      return <rect key={k} x={p.x} y={p.y} width={p.w} height={p.h} className={p.cls} {...ev} />;
    case 'ellipse':
      return <ellipse key={k} cx={p.cx} cy={p.cy} rx={p.rx} ry={p.ry} transform={`rotate(${p.rot} ${p.cx} ${p.cy})`} className={p.cls} {...ev} />;
    case 'circle':
      return <circle key={k} cx={p.cx} cy={p.cy} r={p.r} className={p.cls} {...ev} />;
    case 'path':
      return <path key={k} d={p.d} className={p.cls} {...ev} />;
    default:
      return (
        <text key={k} x={p.x} y={p.y} className={p.cls} textAnchor={p.anchor} fontFamily={p.music ? MUSIC : undefined} fontSize={p.size} {...ev}>
          {p.text}
        </text>
      );
  }
}

function StaffView({ layout, cursor }: { layout: StaffLayout; cursor: EventCursor }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let lit: Element[] = [],
      line: SVGSVGElement | null = null;
    return cursor.subscribe((i) => {
      lit.forEach((e) => e.classList.remove('on'));
      lit = i >= 0 && box.current ? [...box.current.querySelectorAll(`[data-ev="${i}"]`)] : [];
      lit.forEach((e) => e.classList.add('on'));
      // keep the playing line in view
      const svg = (lit[0] as SVGElement | undefined)?.ownerSVGElement ?? null;
      if (svg && svg !== line) {
        line = svg;
        const r = svg.getBoundingClientRect();
        if (r.top < 70 || r.bottom > innerHeight - 20)
          svg.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }
    });
  }, [cursor, layout]);
  return (
    <div className="staffview" ref={box}>
      {layout.note && <p className="staff-note">{layout.note}</p>}
      {layout.systems.map((s, i) => (
        <svg key={i} viewBox={`0 0 ${s.width} ${s.height}`} width={s.width} height={s.height} role="img" aria-label={s.label}>
          {s.prims.map(draw)}
        </svg>
      ))}
    </div>
  );
}
export default memo(StaffView);
