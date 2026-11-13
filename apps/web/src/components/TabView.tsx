// The tab: six string lines per system, fret numbers with left-hand fingers, hand-position marks (V, VII...),
// tied notes in brackets, rhythm stems and beams underneath. Bars wrap to the width available, so it
// works from a phone to a wide screen.
//
// Each bar has a number (play from here; Shift-click: loop to here) and actions: ↻ another fingering,
// × undo my choices (when there are some), ✎ edit the bar's notes, ⚠ what recognition doubted.
// Each note can be tapped to choose its string or fix its pitch.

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
import { Fragment, memo, useEffect, useMemo, useRef } from 'react';

import type { Player } from '../audio/player';
import './TabView.css';

const LINE = 13,
  TOP = 44,
  CLEF_W = 34,
  BTN = 22;
const TAB_BOTTOM = TOP + 5 * LINE;
const SYS_H = TAB_BOTTOM + 46;

export type BarAction = 'play' | 'loopTo' | 'variant' | 'reset' | 'edit' | 'check';

interface Props {
  part: Part;
  solution: Solution;
  width: number;
  showFingers: boolean;
  player: Player;
  customBars: Set<number>;
  loop: { a: number; b: number } | null;
  selected: string | null;
  onBar(action: BarAction, bar: number): void;
  onNote(id: string, el: Element): void;
  /** a rated take: how each bar went (a coloured strip above it) */
  rating?: Map<number, 'good' | 'fair' | 'poor'> | null;
}

interface Placed {
  t: number;
  system: number;
  x: number;
}

const key = (e: React.KeyboardEvent, fn: () => void) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
};

function TabView({ part, solution, width, showFingers, player, customBars, loop, selected, onBar, onNote, rating }: Props) {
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
    const shades: React.ReactNode[] = [];
    const barEls = idxs.map((mi) => {
      const B = bars[mi];
      const mw = B.width * scale;
      const X0 = x0;
      const sx = (t: number) => X0 + (B.xs.get(timeKey(t)) ?? 0) * scale;
      if (loop && mi >= loop.a && mi <= loop.b) shades.push(<rect key={'l' + mi} className="loopbg" x={X0} y={TOP - 12} width={mw} height={SYS_H - TOP + 6} />);
      const level = rating?.get(mi);
      if (level)
        shades.push(
          <rect key={'r' + mi} className={'rate-' + level} x={X0 + 2} y={TOP - 15} width={Math.max(4, mw - 4)} height={4} rx={2}>
            <title>{`Bar ${B.m.number}: ${level === 'good' ? 'good' : level === 'fair' ? 'check' : 'work on it'}`}</title>
          </rect>,
        );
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
          custom={customBars.has(mi)}
          selected={selected}
          onBar={onBar}
          onNote={onNote}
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
        <svg viewBox={`0 0 ${W} ${SYS_H}`} width={W} height={SYS_H} role="group" aria-label={`Tab, bars ${first} to ${lastNum}`}>
          {shades}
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
        if (box && r && (r.top < 70 || r.bottom > innerHeight - 90)) box.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
      }
    });
  }, [player]);

  return <div className="tabview">{content}</div>;
}
export default memo(TabView);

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
  custom: boolean;
  selected: string | null;
  onBar(action: BarAction, bar: number): void;
  onNote(id: string, el: Element): void;
}

function BarButton(p: { x: number; label: string; cls?: string; text: string; onClick(): void }) {
  return (
    <g
      className={'bar-act' + (p.cls ? ' ' + p.cls : '')}
      role="button"
      tabIndex={0}
      aria-label={p.label}
      onClick={(e) => {
        e.stopPropagation();
        p.onClick();
      }}
      onKeyDown={(e) => key(e, p.onClick)}
    >
      <rect x={p.x} y={TOP - 40} width={BTN - 2} height={20} rx={4} />
      <text x={p.x + (BTN - 2) / 2} y={TOP - 26}>
        {p.text}
      </text>
      <title>{p.label}</title>
    </g>
  );
}

function Bar({ B, x0, mw, sx, isLast, solution, part, showFingers, lastPos, custom, selected, onBar, onNote }: BarProps) {
  const mi = B.index;
  const label = B.m.number;
  let pos = lastPos;
  const numW = 10 + String(label).length * 7;
  // the bar's action buttons, after its number
  const acts: { text: string; label: string; action: BarAction; cls?: string }[] = [];
  if (B.events.length) acts.push({ text: '↻', label: `Other fingering for bar ${label}`, action: 'variant' });
  if (custom) acts.push({ text: '×', label: `Undo my choices in bar ${label}`, action: 'reset', cls: 'reset' });
  acts.push({ text: '✎', label: `Edit bar ${label}: add or remove notes`, action: 'edit' });
  // a doubtful bar the user has fixed (added notes to) isn't flagged any more, as in the "bars to check" count
  if (B.m.suspect && !part.notes.some((n) => n.added && n.measure === mi))
    acts.push({ text: '⚠', label: `Bar ${label} may have been misread: check it`, action: 'check', cls: 'warn' });
  return (
    <g>
      <line className="bar" x1={x0 + mw} x2={x0 + mw} y1={TOP} y2={TAB_BOTTOM} />
      {isLast && <line className="bar end" x1={x0 + mw - 3} x2={x0 + mw - 3} y1={TOP} y2={TAB_BOTTOM} />}

      {/* bar number: tap to play from here; Shift-click to loop up to here */}
      <g
        className={'barnum' + (custom ? ' custom' : '')}
        role="button"
        tabIndex={0}
        aria-label={`Play from bar ${label}`}
        onClick={(e) => onBar(e.shiftKey ? 'loopTo' : 'play', mi)}
        onKeyDown={(e) => key(e, () => onBar('play', mi))}
      >
        <rect x={x0} y={TOP - 42} width={numW + 2} height={26} className="hit" />
        <text className="mnum" x={x0 + 3} y={TOP - 26}>
          {label}
        </text>
        <title>{`Play from bar ${label} (Shift-click: loop up to here)`}</title>
      </g>
      {acts.map((a, k) => (
        <BarButton key={a.action} x={x0 + numW + k * BTN} text={a.text} label={a.label} cls={a.cls} onClick={() => onBar(a.action, mi)} />
      ))}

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
              <text className="pos" x={x - 5} y={TOP - 9}>
                {ROMAN[hand!] || hand}
                <title>{`Position ${hand}: index finger at fret ${hand}`}</title>
              </text>
            )}
            {ev.on.map((n) => {
              const a = solution.assign.get(n.id);
              if (!a) return null;
              const name = noteName(n.midi, n.flat && !n.edit);
              const cls = 'note' + (n.id === selected ? ' sel' : '') + (n.edit || n.deleted ? ' edited' : '') + (n.added ? ' added' : '');
              return (
                <Fret
                  key={n.id}
                  x={x}
                  y={TOP + a.s * LINE}
                  text={String(a.f)}
                  cls={cls}
                  label={`${name}, string ${a.s + 1}, fret ${a.f}. Change it`}
                  fingerNum={showFingers && a.f > 0 ? finger(a.f, ev.h) : null}
                  onActivate={(el) => onNote(n.id, el)}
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
          <Fret
            key={n.id}
            x={sx(n.start) || x0 + 10}
            y={TOP - 2}
            text="?"
            cls={'note bad' + (n.id === selected ? ' sel' : '')}
            label={`${noteName(n.midi)} is out of range for this tuning. Change it`}
            onActivate={(el) => onNote(n.id, el)}
          />
        ))}

      <Rhythm B={B} sx={sx} />
    </g>
  );
}

function Fret(p: {
  x: number;
  y: number;
  text: string;
  cls: string;
  label?: string;
  fingerNum?: number | null;
  onActivate?(el: Element): void;
}) {
  const w = p.text.length * 8 + 4;
  const act = p.onActivate;
  return (
    <g
      className={p.cls}
      role={act ? 'button' : undefined}
      tabIndex={act ? 0 : undefined}
      aria-label={p.label}
      onClick={act ? (e) => (e.stopPropagation(), act(e.currentTarget)) : undefined}
      onKeyDown={act ? (e) => key(e, () => act(e.currentTarget)) : undefined}
    >
      {act && <rect className="hit" x={p.x - Math.max(w, 18) / 2} y={p.y - 9} width={Math.max(w, 18)} height={18} />}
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
      for (let f = 0; f < grp[0].flags; f++) out.push(<path key={`f${a}-${f}`} className="stem" d={`M${xs[0]} ${yEnd - f * 4} l6 -5`} fill="none" />);
      continue;
    }
    out.push(<rect key={'b' + a} className="beam" x={xs[0]} y={yEnd - 3} width={xs[xs.length - 1] - xs[0] + 1.2} height={3} />);
    for (let f = 1; f < 3; f++) {
      for (let k = 0; k < grp.length; k++) {
        if (grp[k].flags <= f) continue;
        const nb = grp[k + 1] && grp[k + 1].flags > f;
        if (nb) out.push(<rect key={`b${a}-${f}-${k}`} className="beam" x={xs[k]} y={yEnd - 3 - f * 5} width={xs[k + 1] - xs[k] + 1.2} height={3} />);
        else if (!(grp[k - 1] && grp[k - 1].flags > f)) {
          const dir = k === grp.length - 1 ? -6 : 6;
          out.push(<rect key={`h${a}-${f}-${k}`} className="beam" x={dir < 0 ? xs[k] - 6 : xs[k]} y={yEnd - 3 - f * 5} width={7.2} height={3} />);
        }
      }
    }
  }
  return <g className="rhythm">{out}</g>;
}
