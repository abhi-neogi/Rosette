// Progress: today and streaks, minutes per day against the goal, the practice calendar, each exercise's tempo and
// score over time, time per book, the grade book's speed targets, and every session (delete with Undo, export).
// The numbers come from packages/core (practice/progress.ts).

import {
  BOOK_TEMPLATES,
  TEMPLATE_EXERCISES,
  calendar,
  dailyMinutes,
  dayKey,
  exerciseHistory,
  gradeTargets,
  heatLevel,
  secondsByBook,
  summary,
  type ExerciseHistory,
  type PracticeSession,
} from '@rosette/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';

import { listBooks } from '../api/books';
import { deleteSession, getPracticeSettings, loadSessions, putPracticeSettings, saveSession } from '../api/practice';
import { toast } from '../components/Toaster';
import { useWidth } from '../hooks/useWidth';
import './ProgressPage.css';

const fmtTime = (s: number) => {
  if (s < 60) return Math.round(s) + ' s';
  const m = Math.round(s / 60);
  return m < 60 ? m + ' min' : (m / 60).toFixed(m < 600 ? 1 : 0) + ' h';
};
const shortDate = (d: number | Date) => new Date(d).toLocaleDateString([], { month: 'short', day: 'numeric' });
const longDate = (d: number | Date) => new Date(d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

// ---------- a tooltip shared by the charts ----------
type Tip = { x: number; y: number; title: string; text: string } | null;
function useTip() {
  const [tip, setTip] = useState<Tip>(null);
  const show = (e: React.PointerEvent | React.FocusEvent, title: string, text: string) => {
    const r = (e.currentTarget as Element).getBoundingClientRect();
    setTip({ x: r.left + r.width / 2, y: r.top, title, text });
  };
  const hide = () => setTip(null);
  const node = tip && (
    <div className="pg-tip" role="tooltip" style={{ left: Math.max(8, Math.min(innerWidth - 8, tip.x)), top: tip.y }}>
      <b>{tip.title}</b>
      <span>{tip.text}</span>
    </div>
  );
  return { show, hide, node };
}
type TipApi = ReturnType<typeof useTip>;
/** Hover, focus or tap shows the tooltip. */
const tipProps = (tip: TipApi, title: string, text: string) => ({
  tabIndex: 0,
  onPointerEnter: (e: React.PointerEvent) => tip.show(e, title, text),
  onPointerLeave: tip.hide,
  onFocus: (e: React.FocusEvent) => tip.show(e, title, text),
  onBlur: tip.hide,
  'aria-label': `${title}: ${text}`,
});

export default function ProgressPage() {
  const [log, setLog] = useState<PracticeSession[] | null>(null);
  const settings = useQuery({ queryKey: ['practice-settings'], queryFn: getPracticeSettings });
  const books = useQuery({ queryKey: ['books'], queryFn: listBooks });
  const goal = settings.data?.goalMin ?? 30;
  const tip = useTip();
  useEffect(() => {
    loadSessions().then((r) => {
      setLog(r.sessions);
      if (r.offline) toast("Can't reach the server: showing what's in this browser.");
    });
  }, []);

  const bookName = useMemo(() => {
    const names: Record<string, string> = { tabs: 'Pieces', free: 'Free practice' };
    for (const [k, v] of Object.entries(BOOK_TEMPLATES)) names[k] = v.short;
    for (const b of books.data ?? []) names[b.id] = b.short;
    return names;
  }, [books.data]);

  if (!log) return <p className="muted">Loading your practice log…</p>;
  const setGoal = (g: number) => void putPracticeSettings({ goalMin: g }).then(() => settings.refetch());

  return (
    <div className="progress">
      <header>
        <div className="eyebrow">Practice log</div>
        <h1>Progress</h1>
        <p className="muted">Daily practice, streaks, and how your tempo and scores are moving.</p>
        <p className="small">
          <Link to="/learning">Learning log →</Link> <span className="muted">time spent learning new pieces, kept apart from practice</span>
        </p>
      </header>
      {!log.length ? (
        <div className="card pg-empty">
          <b>No practice logged yet.</b> Practise in the <Link to="/practice">practice room</Link> or with ● Practice on a piece, and it shows up here.
        </div>
      ) : (
        <>
          <Tiles log={log} goal={goal} />
          <div className="pg-grid">
            <section className="card" aria-labelledby="dailyH">
              <div className="pg-h">
                <h2 id="dailyH">Minutes per day · last 30 days</h2>
                <label className="small muted">
                  Goal{' '}
                  <input
                    type="number"
                    min={5}
                    max={600}
                    step={5}
                    defaultValue={goal}
                    key={goal}
                    aria-label="Daily goal in minutes"
                    onChange={(e) => {
                      const v = Math.round(+e.target.value);
                      if (v >= 5 && v <= 600) setGoal(v);
                    }}
                  />{' '}
                  min a day
                </label>
              </div>
              <Daily log={log} goal={goal} tip={tip} />
            </section>
            <section className="card" aria-labelledby="calH">
              <h2 id="calH">Practice calendar · 26 weeks</h2>
              <Calendar log={log} goal={goal} tip={tip} />
            </section>
          </div>
          <div className="pg-grid">
            <Exercises log={log} bookName={bookName} tip={tip} />
            <div className="pg-stack">
              <Books log={log} bookName={bookName} />
              <Targets log={log} />
            </div>
          </div>
        </>
      )}
      <Sessions log={log} setLog={setLog} />
      <p className="muted small pg-foot">
        A session is the time spent on one exercise or piece: the timer runs while the metronome, practice playback or a recording is going. Best tempo counts
        only takes that scored 75 or more.
      </p>
      {tip.node}
    </div>
  );
}

function Tiles({ log, goal }: { log: PracticeSession[]; goal: number }) {
  const x = summary(log);
  const delta = (a: number, b: number, unit: string) => (b ? `${a >= b ? '▲' : '▼'} ${Math.abs(Math.round(a - b))}${unit} vs the 7 days before` : '');
  const tiles: [string, string | number, string, string][] = [
    ['Today', Math.round(x.todaySeconds / 60), 'min', `${Math.min(100, Math.round((x.todaySeconds / 60 / goal) * 100))}% of your ${goal} min goal`],
    ['Streak', x.streak, x.streak === 1 ? 'day' : 'days', x.bestStreak ? `best ${x.bestStreak} days` : 'practise today to start one'],
    ['Last 7 days', Math.round(x.weekSeconds / 60), 'min', delta(x.weekSeconds / 60, x.prevWeekSeconds / 60, ' min')],
    ['All time', x.totalSeconds >= 3600 ? (x.totalSeconds / 3600).toFixed(1) : Math.round(x.totalSeconds / 60), x.totalSeconds >= 3600 ? 'h' : 'min', `${x.sessions} sessions`],
    [
      'Average score · 7 days',
      x.avgScore ?? '–',
      '',
      x.takes ? `${x.takes} rated takes ` + (x.prevAvgScore != null && x.avgScore != null ? delta(x.avgScore, x.prevAvgScore, '') : '') : 'record a take to get scores',
    ],
  ];
  return (
    <div className="pg-tiles">
      {tiles.map(([l, v, u, d]) => (
        <div key={l} className="card pg-tile">
          <div className="pg-lbl">{l}</div>
          <div className="pg-v">
            {v}
            <small>{u}</small>
          </div>
          <div className="pg-d">{d}</div>
        </div>
      ))}
    </div>
  );
}

function Daily({ log, goal, tip }: { log: PracticeSession[]; goal: number; tip: TipApi }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const days = dailyMinutes(log, 30);
  const W = Math.max(280, width),
    H = 210,
    L = 34,
    R = 8,
    T = 12,
    B = 26;
  const maxV = Math.max(goal * 1.15, ...days.map((x) => x.minutes), 10);
  const step = maxV <= 30 ? 10 : maxV <= 90 ? 30 : maxV <= 180 ? 60 : 120;
  const top = Math.ceil(maxV / step) * step;
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const bw = (W - L - R) / days.length;
  const every = W < 420 ? 14 : 7;
  return (
    <div ref={ref} className="pg-chart">
      {width > 0 && (
        <svg width={W} height={H} role="img" aria-label={`Minutes practised each day for the last 30 days; goal ${goal} minutes`}>
          {Array.from({ length: top / step + 1 }, (_, i) => i * step).map((v) => (
            <g key={v}>
              <line className="pg-grid-l" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
              <text className="pg-axis" x={L - 6} y={y(v) + 3.5} textAnchor="end">
                {v}
              </text>
            </g>
          ))}
          {days.map((d, i) => {
            const bx = L + i * bw,
              w = Math.max(2, bw - 2),
              h = d.minutes > 0 ? Math.max(2, y(0) - y(d.minutes)) : 0,
              r = Math.min(4, w / 2, h),
              x0 = bx + 1,
              y0 = y(0) - h;
            return (
              <g key={d.day} className="pg-col" {...tipProps(tip, longDate(d.date), `${Math.round(d.minutes)} min${d.minutes >= goal ? ' · goal met' : ''}`)}>
                <rect className="pg-hl" x={bx} y={T} width={bw} height={H - T - B} />
                {h > 0 && (
                  <path className="pg-bar" d={`M${x0},${y(0)} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + w - r} Q${x0 + w},${y0} ${x0 + w},${y0 + r} V${y(0)} Z`} />
                )}
                {i % every === (days.length - 1) % every && (
                  <text className="pg-axis" x={bx + bw / 2} y={H - 8} textAnchor="middle">
                    {i === days.length - 1 ? 'Today' : shortDate(d.date)}
                  </text>
                )}
              </g>
            );
          })}
          <line className="pg-goal" x1={L} x2={W - R} y1={y(goal)} y2={y(goal)} />
          <text className="pg-goal-lbl" x={L + 4} y={y(goal) - 5}>
            goal {goal} min
          </text>
        </svg>
      )}
    </div>
  );
}

function Calendar({ log, goal, tip }: { log: PracticeSession[]; goal: number; tip: TipApi }) {
  const weeks = calendar(log, 26);
  const cell = 14,
    gap = 3;
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollLeft = scroll.current.scrollWidth; // the newest weeks first on a phone
  }, []);
  let lastMonth = -1;
  return (
    <>
      <div className="pg-heat">
        <div className="pg-days" aria-hidden="true">
          {['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].map((d, i) => (
            <span key={i}>{d}</span>
          ))}
        </div>
        <div className="pg-heat-scroll" ref={scroll}>
          <svg width={weeks.length * (cell + gap)} height={18 + 7 * (cell + gap)} role="img" aria-label="Practice minutes per day for the last 26 weeks">
            {weeks.map((wk, w) => {
              const first = wk[0]!.date;
              const month = first.getMonth() !== lastMonth ? ((lastMonth = first.getMonth()), first.toLocaleDateString([], { month: 'short' })) : null;
              return (
                <g key={w}>
                  {month && (
                    <text className="pg-axis" x={w * (cell + gap)} y={11}>
                      {month}
                    </text>
                  )}
                  {wk.map(
                    (c, d) =>
                      c && (
                        <rect
                          key={d}
                          className={'pg-cell h' + heatLevel(c.minutes, goal) + (c.today ? ' today' : '')}
                          x={w * (cell + gap)}
                          y={18 + d * (cell + gap)}
                          width={cell}
                          height={cell}
                          rx={3}
                          {...tipProps(tip, longDate(c.date), c.minutes ? `${Math.round(c.minutes)} min` : 'no practice')}
                        />
                      ),
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>
      <div className="pg-legend small muted" aria-hidden="true">
        Less {[0, 1, 2, 3, 4].map((l) => <i key={l} className={'h' + l} />)} Goal met
      </div>
    </>
  );
}

function Exercises({ log, bookName, tip }: { log: PracticeSession[]; bookName: Record<string, string>; tip: TipApi }) {
  const groups = exerciseHistory(log);
  const [sel, setSel] = useState<string | null>(null);
  const cur = groups.find((g) => g.key === sel) ?? groups[0];
  return (
    <section className="card" aria-labelledby="exH">
      <div className="pg-h">
        <h2 id="exH">Exercises and pieces</h2>
        <span className="small muted">Choose one to see its trend</span>
      </div>
      <div className="pg-table">
        <table>
          <thead>
            <tr>
              <th>Exercise</th>
              <th className="n">Time</th>
              <th className="n wide-col">Last</th>
              <th className="n" title="Fastest tempo with a take scoring 75 or more">
                Best BPM
              </th>
              <th className="n">Score</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((e) => {
              const lastScore = e.takes.length ? e.takes[e.takes.length - 1].score : null;
              return (
                <tr key={e.key} aria-selected={e.key === cur.key} tabIndex={0} onClick={() => setSel(e.key)} onKeyDown={(k) => (k.key === 'Enter' || k.key === ' ') && (k.preventDefault(), setSel(e.key))}>
                  <td>
                    {e.title}
                    <div className="small muted">{bookName[e.book] ?? ''}</div>
                  </td>
                  <td className="n">{fmtTime(e.seconds)}</td>
                  <td className="n wide-col">{shortDate(e.last)}</td>
                  <td className="n">{e.bestBpm ?? '–'}</td>
                  <td className="n">
                    {lastScore ?? '–'}
                    {e.bestScore != null && e.bestScore !== lastScore && <span className="muted"> (best {e.bestScore})</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {cur && <Detail e={cur} tip={tip} />}
    </section>
  );
}

function Detail({ e, tip }: { e: ExerciseHistory; tip: TipApi }) {
  const marked = TEMPLATE_EXERCISES.find((x) => x.id === e.itemId)?.bpm ?? null;
  const tempo = e.sessions
    .filter((s) => s.maxBpm)
    .sort((a, b) => a.start - b.start)
    .map((s) => ({ t: s.start, v: s.maxBpm!, label: `${s.maxBpm} BPM` }));
  const scores = e.takes.filter((t) => t.score != null).map((t) => ({ t: t.t, v: t.score, label: `score ${t.score}${t.bpm ? ' at ' + t.bpm + ' BPM' : ''}` }));
  const recent = e.takes[e.takes.length - 1];
  return (
    <div className="pg-detail">
      <div className="pg-dhead">
        <b>{e.title}</b>
        <span className="small muted">
          {e.sessions.length} sessions · {fmtTime(e.seconds)} · {e.takes.length} rated takes
        </span>
      </div>
      <div className="pg-lbl">Tempo used (BPM)</div>
      {tempo.length ? <Line pts={tempo} target={marked} tip={tip} title="Tempo used per session" /> : <p className="pg-note">No tempo recorded yet. Use the metronome while practising.</p>}
      <div className="pg-lbl">Take scores</div>
      {scores.length ? (
        <Line pts={scores} min={0} max={100} tip={tip} title="Take scores" />
      ) : (
        <p className="pg-note">{e.book === 'tabs' ? 'Rate a piece with ★ Record & rate on its page.' : 'No rated takes yet. Use “Record a take” in the practice room.'}</p>
      )}
      {recent?.top?.length ? (
        <p className="small">
          <span className="muted">Last take’s main pointers:</span> {recent.top.join(' · ')}
        </p>
      ) : null}
    </div>
  );
}

function Line({ pts, target, min, max, tip, title }: { pts: { t: number; v: number; label: string }[]; target?: number | null; min?: number; max?: number; tip: TipApi; title: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const W = Math.max(280, width),
    H = 150,
    L = 34,
    R = 12,
    T = 12,
    B = 22;
  let lo = min ?? Math.min(...pts.map((p) => p.v), target ?? Infinity);
  let hi = max ?? Math.max(...pts.map((p) => p.v), target ?? -Infinity);
  if (min == null) {
    const pad = Math.max(4, (hi - lo) * 0.15);
    lo = Math.max(0, Math.floor((lo - pad) / 5) * 5);
    hi = Math.ceil((hi + pad) / 5) * 5;
  }
  const t0 = pts[0].t,
    t1 = pts[pts.length - 1].t;
  const x = (t: number) => (pts.length === 1 || t1 === t0 ? (L + W - R) / 2 : L + ((t - t0) / (t1 - t0)) * (W - L - R));
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / Math.max(1, hi - lo));
  const step = hi - lo <= 20 ? 5 : hi - lo <= 60 ? 10 : 25;
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  return (
    <div ref={ref} className="pg-chart">
      {width > 0 && (
        <svg width={W} height={H} role="img" aria-label={`${title}: ${pts.map((p) => p.v).join(', ')}`}>
          {ticks.map((v) => (
            <g key={v}>
              <line className="pg-grid-l" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
              <text className="pg-axis" x={L - 6} y={y(v) + 3.5} textAnchor="end">
                {v}
              </text>
            </g>
          ))}
          {target != null && (
            <>
              <line className="pg-target" x1={L} x2={W - R} y1={y(target)} y2={y(target)} />
              <text className="pg-target-lbl" x={W - R - 2} y={y(target) - 5} textAnchor="end">
                book {target}
              </text>
            </>
          )}
          <text className="pg-axis" x={L} y={H - 6}>
            {shortDate(t0)}
          </text>
          {pts.length > 1 && (
            <>
              <text className="pg-axis" x={W - R} y={H - 6} textAnchor="end">
                {shortDate(t1)}
              </text>
              <path className="pg-line" d={pts.map((p, i) => (i ? 'L' : 'M') + x(p.t).toFixed(1) + ',' + y(p.v).toFixed(1)).join(' ')} />
            </>
          )}
          {pts.map((p, i) => (
            <g key={i} {...tipProps(tip, new Date(p.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }), p.label)}>
              <circle className="pg-pt" cx={x(p.t)} cy={y(p.v)} r={4} />
              <circle className="pg-hit" cx={x(p.t)} cy={y(p.v)} r={12} />
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}

function Books({ log, bookName }: { log: PracticeSession[]; bookName: Record<string, string> }) {
  const by = secondsByBook(log, 30);
  const rows = Object.entries(by)
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <section className="card" aria-labelledby="bkH">
      <h2 id="bkH">Time by book · last 30 days</h2>
      {rows.length ? (
        <div className="pg-hbars">
          {rows.map(([k, s]) => (
            <div key={k} className="pg-hbar">
              <span>{bookName[k] ?? k}</span>
              <span className="pg-track">
                <i style={{ width: (s / max) * 100 + '%' }} />
              </span>
              <span className="mono small">{fmtTime(s)}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="pg-note">Nothing in the last 30 days.</p>
      )}
    </section>
  );
}

function Targets({ log }: { log: PracticeSession[] }) {
  const items = gradeTargets(log);
  if (!items.some((i) => i.best)) return null; // only once the grade book has been rated
  let last = '';
  return (
    <section className="card" aria-labelledby="tgH">
      <h2 id="tgH">Grade book speed targets</h2>
      <div className="pg-targets">
        {items.map((i) => {
          const head = i.group !== last ? ((last = i.group), <h3 key={'h' + i.id}>{i.group}</h3>) : null;
          return [
            head,
            <div key={i.id} className="pg-target-row">
              <span>{i.title}</span>
              <span className="pg-track" title={i.best ? `${i.best} of ${i.target} BPM` : 'not rated yet'}>
                <i className={i.best >= i.target ? 'done' : ''} style={{ width: Math.min(100, (i.best / i.target) * 100) + '%' }} />
              </span>
              <span className="mono small">
                {i.best ? (i.best >= i.target ? '✓ ' : '') + i.best : '–'} / {i.target}
              </span>
            </div>,
          ];
        })}
      </div>
      <p className="small muted">Best tempo from takes that scored 75 or more, against the speed marked in the book.</p>
    </section>
  );
}

function Sessions({ log, setLog }: { log: PracticeSession[]; setLog(f: (l: PracticeSession[] | null) => PracticeSession[] | null): void }) {
  const [shown, setShown] = useState(15);
  const file = useRef<HTMLInputElement>(null);
  const list = [...log].sort((a, b) => (b.start || 0) - (a.start || 0));
  const remove = async (s: PracticeSession) => {
    try {
      await deleteSession(s.id);
    } catch (e) {
      return toast((e as Error).message);
    }
    setLog((l) => l && l.filter((x) => x.id !== s.id));
    toast(`Deleted “${s.title}”.`, {
      label: 'Undo',
      run: () => void saveSession(s).then(() => setLog((l) => l && [...l, s])),
    });
  };
  const exportLog = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ sessions: log }, null, 1)], { type: 'application/json' }));
    a.download = `practice-log-${dayKey(Date.now())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const importLog = async (f: File | undefined) => {
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      const sessions: PracticeSession[] = Array.isArray(j) ? j : j.sessions;
      if (!Array.isArray(sessions)) throw new Error('not a practice log');
      let ok = 0;
      for (const s of sessions) if (s && s.id && s.day && (await saveSession(s))) ok++;
      const r = await loadSessions();
      setLog(() => r.sessions);
      toast(`Imported ${ok} of ${sessions.length} sessions.`);
    } catch (e) {
      toast('Could not import: ' + (e as Error).message);
    }
    if (file.current) file.current.value = '';
  };
  return (
    <section className="card pg-sessions" aria-labelledby="ssH">
      <div className="pg-h">
        <h2 id="ssH">Sessions</h2>
        <span className="row">
          <button className="btn sm" onClick={exportLog} disabled={!log.length}>
            Export
          </button>
          <button className="btn sm" onClick={() => file.current?.click()}>
            Import
          </button>
          <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => void importLog(e.target.files?.[0])} />
        </span>
      </div>
      <ul>
        {list.slice(0, shown).map((s) => {
          const best = s.takes?.length ? Math.max(...s.takes.map((t) => t.score)) : null;
          return (
            <li key={s.id}>
              <span className="pg-when">
                {longDate(s.start)} {new Date(s.start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
              <span>
                {s.title}
                {s.rh && <span className="muted small"> ({s.rh})</span>}
              </span>
              <span className="pg-chips">
                <span className="chip">{fmtTime(s.seconds || 0)}</span>
                {s.maxBpm ? <span className="chip">{s.maxBpm} BPM</span> : null}
                {best != null && <span className="chip">score {best}</span>}
              </span>
              <button className="pg-del" aria-label={`Delete the session “${s.title}”`} title="Delete session" onClick={() => void remove(s)}>
                ×
              </button>
              {s.note && <span className="pg-sn">“{s.note}”</span>}
            </li>
          );
        })}
      </ul>
      {list.length > shown && (
        <button className="btn sm" onClick={() => setShown(shown + 20)}>
          Show more ({list.length - shown} older)
        </button>
      )}
    </section>
  );
}
