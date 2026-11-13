// The tab: six string lines per system, fret numbers with left-hand fingers, hand-position marks (V, VII...),
// tied notes in brackets, rhythm stems and beams underneath. Bars wrap to the width available, so it
// works from a phone to a wide screen.

import {
  ROMAN,
  beamGroups,
  finger,
  layoutBars,
  noteName,
  packSystems,
  rhythmMarks,
  timeKey,
  type BarLayout,
  type Part,
  type Solution,
} from '@rosette/core';
import { Fragment, useEffect, useMemo, useRef } from 'react';

import type { Player } from '../audio/player';
import './TabView.css';

const LINE = 13,
  TOP = 40,
  CLEF_W = 34;
const TAB_BOTTOM = TOP + 5 * LINE;
const SYS_H = TAB_BOTTOM + 46;

interface Props {
  part: Part;
  solution: Solution;
  width: number;
  showFingers: boolean;
  player: Player;
  onPlayFrom(bar: number): void;
  onCheckBar(bar: number): void;
}

interface Placed {
  t: number;
  system: number;
  x: number;
}

export default function TabView({ part, solution, width, showFingers, player, onPlayFrom, onCheckBar }: Props) {
  const W = Math.max(300, Math.floor(width));
  const bars = useMemo(() => layoutBars(part, solution), [part, solution]);
  const systems = useMemo(() => packSystems(bars.map((b) => b.width), W, CLEF_W + 6), [bars, W]);

  // where each moment is drawn, for the play cursor
  const placed: Placed[] = [];
  const cursors = useRef<(SVGLineElement | null)[]>([]);
  const boxes = useRef<(HTMLDivElement | null)[]>([]);

  const content = systems.map((idxs, si) => {
    const lead = CLEF_W + 6;
    const natural = lead + idxs.reduce((a, i) => a + bars[i].width, 0);
    const last = si === systems.length - 1;
    // stretch the bars (not the "TAB" margin) so the line ends exactly at the right edge; a short last line stays short
    const scale = last && natural < W * 0.7 ? 1 : (W - 2 - lead) / (natural - lead);
    const right = last && scale === 1 ? natural : W - 2;
    let x0 = lead;
    let lastPos: number | null = null; // the hand position is shown again at the start of every system
    const barEls = idxs.map((mi) => {
      const B = bars[mi];
      const mw = B.width * scale;
      const X0 = x0;
      const sx = (t: number) => X0 + (B.xs.get(timeKey(t)) ?? 0) * scale;
      const el = (
        <Bar
          key={mi}
          B={B}
          x0={X0}
          mw={mw}
          sx={sx}
          isLast={last && mi === idxs[idxs.length - 1]}
          solution={solution}
          part={part}
          showFingers={showFingers}
          lastPos={lastPos}
          onPlayFrom={onPlayFrom}
          onCheckBar={onCheckBar}
        />
      );
      for (const ev of B.events) {
        placed.push({ t: ev.t, system: si, x: sx(ev.t) });
        const hand = ev.info && !ev.info.open ? ev.h : null;
        if (hand != null) lastPos = hand;
      }
      x0 += mw;
      return el;
    });
    const first = bars[idxs[0]].m.number,
      lastNum = bars[idxs[idxs.length - 1]].m.number;
    return (
      <div className="sys" key={si} ref={(d) => void (boxes.current[si] = d)}>
        <svg viewBox={`0 0 ${W} ${SYS_H}`} width={W} height={SYS_H} role="img" aria-label={`Tab, bars ${first} to ${lastNum}`}>
          {[0, 1, 2, 3, 4, 5].map((s) => (
            <line key={s} className="str" x1={8} x2={right} y1={TOP + s * LINE} y2={TOP + s * LINE} />
          ))}
          {['T', 'A', 'B'].map((c, k) => (
            <text key={c} className="tabclef" x={14} y={TOP + 14 + k * 17}>
              {c}
            </text>
          ))}
          <line className="bar" x1={8} x2={8} y1={TOP} y2={TAB_BOTTOM} />
          {barEls}
          <line
            className="cursor"
            ref={(l) => void (cursors.current[si] = l)}
            x1={-10}
            x2={-10}
            y1={TOP - 8}
            y2={TAB_BOTTOM + 8}
            visibility="hidden"
          />
        </svg>
      </div>
    );
  });
  placed.sort((a, b) => a.t - b.t);

  // the play cursor moves without re-rendering React: on every frame, move one SVG line
  const placedRef = useRef(placed);
  placedRef.current = placed;
  useEffect(() => {
    let shown = -1,
      scrolledTo = -1;
    return player.onPosition((q) => {
      const list = placedRef.current;
      if (q == null) {
        cursors.current.forEach((c) => c?.setAttribute('visibility', 'hidden'));
        shown = scrolledTo = -1;
        return;
      }
      let k = -1;
      for (let i = 0; i < list.length; i++) {
        if (list[i].t <= q + 1e-6) k = i;
        else break;
      }
      if (k < 0) return;
      const e = list[k];
      if (shown >= 0 && shown !== e.system) cursors.current[shown]?.setAttribute('visibility', 'hidden');
      const c = cursors.current[e.system];
      if (!c) return;
      c.setAttribute('x1', String(e.x));
      c.setAttribute('x2', String(e.x));
      c.setAttribute('visibility', 'visible');
      shown = e.system;
      if (scrolledTo !== e.system) {
        scrolledTo = e.system;
        const box = boxes.current[e.system];
        const r = box?.getBoundingClientRect();
        const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (box && r && (r.top < 70 || r.bottom > innerHeight - 90))
          box.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
      }
    });
  }, [player]);

  return <div className="tabview">{content}</div>;
}

interface BarProps {
  B: BarLayout;
  x0: number;
  mw: number;
  sx(t: number): number;
  isLast: boolean;
  solution: Solution;
  part: Part;
  showFingers: boolean;
  lastPos: number | null;
  onPlayFrom(bar: number): void;
  onCheckBar(bar: number): void;
}

function Bar({ B, x0, mw, sx, isLast, solution, part, showFingers, lastPos, onPlayFrom, onCheckBar }: BarProps) {
  const mi = B.index;
  const label = B.m.number;
  let pos = lastPos;
  const key = (e: React.KeyboardEvent, fn: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn();
    }
  };
  const numW = 10 + String(label).length * 7;
  return (
    <g>
      <line className="bar" x1={x0 + mw} x2={x0 + mw} y1={TOP} y2={TAB_BOTTOM} />
      {isLast && <line className="bar end" x1={x0 + mw - 3} x2={x0 + mw - 3} y1={TOP} y2={TAB_BOTTOM} />}

      {/* bar number: tap to play from here (a generous invisible target for fingers) */}
      <g
        className="barnum"
        role="button"
        tabIndex={0}
        aria-label={`Play from bar ${label}`}
        onClick={() => onPlayFrom(mi)}
        onKeyDown={(e) => key(e, () => onPlayFrom(mi))}
      >
        <rect x={x0} y={TOP - 38} width={Math.max(28, numW + 8)} height={26} className="hit" />
        <text className="mnum" x={x0 + 3} y={TOP - 24}>
          {label}
        </text>
        <title>Play from bar {label}</title>
      </g>
      {B.m.suspect && (
        <g
          className="warn"
          role="button"
          tabIndex={0}
          aria-label={`Bar ${label} may have been misread`}
          onClick={() => onCheckBar(mi)}
          onKeyDown={(e) => key(e, () => onCheckBar(mi))}
        >
          <rect x={x0 + numW} y={TOP - 38} width={26} height={26} className="hit" />
          <text x={x0 + numW + 4} y={TOP - 24}>
            ⚠
          </text>
          <title>{B.m.suspect}</title>
        </g>
      )}

      {/* tied notes carried into this bar */}
      {B.ties.map(({ n, t }) => {
        const a = solution.assign.get(n.id);
        return a ? <Fret key={n.id + t} x={sx(t)} y={TOP + a.s * LINE} text={`(${a.f})`} cls="tie" /> : null;
      })}

      {B.events.map((ev) => {
        const x = sx(ev.t);
        const hand = ev.info && !ev.info.open ? ev.h : null;
        const showPos = hand != null && hand !== pos;
        if (hand != null) pos = hand;
        return (
          <Fragment key={ev.t}>
            {showPos && (
              <text className="pos" x={x - 5} y={TOP - 10}>
                {ROMAN[hand!] || hand}
                <title>{`Position ${hand}: index finger at fret ${hand}`}</title>
              </text>
            )}
            {ev.on.map((n) => {
              const a = solution.assign.get(n.id);
              if (!a) return null;
              const name = noteName(n.midi, n.flat && !n.edit);
              return (
                <Fret
                  key={n.id}
                  x={x}
                  y={TOP + a.s * LINE}
                  text={String(a.f)}
                  cls="note"
                  label={`${name}, string ${a.s + 1}, fret ${a.f}`}
                  fingerNum={showFingers && a.f > 0 ? finger(a.f, ev.h) : null}
                />
              );
            })}
          </Fragment>
        );
      })}

      {/* notes no string can reach */}
      {part.notes
        .filter((n) => n.measure === mi && !n.deleted && solution.unplayable.has(n.id))
        .map((n) => (
          <Fret key={n.id} x={sx(n.start) || x0 + 10} y={TOP - 2} text="?" cls="note bad" label={`${noteName(n.midi)} is out of range`} />
        ))}

      <Rhythm B={B} sx={sx} />
    </g>
  );
}

function Fret(p: { x: number; y: number; text: string; cls: string; label?: string; fingerNum?: number | null }) {
  const w = p.text.length * 8 + 4;
  return (
    <g className={p.cls} aria-label={p.label}>
      <rect className="fbg" x={p.x - w / 2} y={p.y - 7} width={w} height={14} rx={3} />
      <text className="fret" x={p.x} y={p.y}>
        {p.text}
      </text>
      {p.fingerNum ? (
        <text className="fing" x={p.x + (p.text.length > 1 ? 10 : 7)} y={p.y + 9}>
          {p.fingerNum}
        </text>
      ) : null}
      {p.label && <title>{p.label}</title>}
    </g>
  );
}

function Rhythm({ B, sx }: { B: BarLayout; sx(t: number): number }) {
  const y0 = TAB_BOTTOM + 8,
    yEnd = y0 + 24;
  const marks = rhythmMarks(B);
  const out: React.ReactNode[] = [];
  marks.forEach((it, i) => {
    if (it.len >= 4) return;
    const x = sx(it.t);
    out.push(<line key={'s' + i} className="stem" x1={x} x2={x} y1={it.len >= 2 ? yEnd - 10 : y0} y2={yEnd} />);
    if (it.dot) out.push(<circle key={'d' + i} className="dot" cx={x + 5} cy={yEnd - 3} r={1.6} />);
  });
  for (const [a, b] of beamGroups(B, marks)) {
    const grp = marks.slice(a, b + 1);
    const xs = grp.map((g) => sx(g.t));
    if (grp.length === 1) {
      for (let f = 0; f < grp[0].flags; f++)
        out.push(<path key={`f${a}-${f}`} className="stem" d={`M${xs[0]} ${yEnd - f * 4} l6 -5`} fill="none" />);
      continue;
    }
    out.push(<rect key={'b' + a} className="beam" x={xs[0]} y={yEnd - 3} width={xs[xs.length - 1] - xs[0] + 1.2} height={3} />);
    for (let f = 1; f < 3; f++) {
      for (let k = 0; k < grp.length; k++) {
        if (grp[k].flags <= f) continue;
        const nb = grp[k + 1] && grp[k + 1].flags > f;
        if (nb)
          out.push(<rect key={`b${a}-${f}-${k}`} className="beam" x={xs[k]} y={yEnd - 3 - f * 5} width={xs[k + 1] - xs[k] + 1.2} height={3} />);
        else if (!(grp[k - 1] && grp[k - 1].flags > f)) {
          const dir = k === grp.length - 1 ? -6 : 6;
          out.push(
            <rect key={`h${a}-${f}-${k}`} className="beam" x={dir < 0 ? xs[k] - 6 : xs[k]} y={yEnd - 3 - f * 5} width={7.2} height={3} />,
          );
        }
      }
    }
  }
  return <g className="rhythm">{out}</g>;
}
