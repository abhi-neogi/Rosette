import {
  EXPRESSION,
  STYLES,
  TUNINGS,
  asciiTab,
  barsToCheck,
  editedXml,
  fmtClock,
  fmtMinutes,
  guitarParts,
  loadMusicXml,
  parseMusicXml,
  type ExpressionName,
  type OctaveMode,
  type Score,
  type StyleName,
  type TuningName,
} from '@rosette/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useNavigate, useParams } from 'react-router';

import { useMe } from '../api/recordings';
import {
  getEdits,
  getPiece,
  getScoreFiles,
  removePiece,
  rereadPiece,
  saveEdits,
  updatePiece,
  type Piece,
  type PieceEdits,
} from '../api/pieces';
import { Player } from '../audio/player';
import BarEditorDialog from '../components/BarEditorDialog';
import BarInput from '../components/BarInput';
import LibraryDrawer from '../components/LibraryDrawer';
import NotePopover from '../components/NotePopover';
import Performances, { type PerformancesHandle } from '../components/Performances';
import TabView, { type BarAction } from '../components/TabView';
import { toast } from '../components/Toaster';
import { usePracticeTimer } from '../hooks/usePracticeTimer';
import { usePref } from '../hooks/usePref';
import { parseTime, TIMES, useTabEditor } from '../hooks/useTabEditor';
import { useWidth } from '../hooks/useWidth';
import './PiecePage.css';

const SheetView = lazy(() => import('../components/SheetView'));
const RatePanel = lazy(() => import('../components/RatePanel'));

/** A piece's files read into a score: for a PDF, the best version of each bar across its readings. */
async function loadScore(p: Piece): Promise<{ score: Score; xml: string; edits: PieceEdits | null }> {
  const [files, edits] = await Promise.all([getScoreFiles(p), getEdits(p.id).catch(() => null)]);
  const xml = await loadMusicXml(files.score);
  const alternates = await Promise.all(files.readings.map(loadMusicXml));
  const score = parseMusicXml(xml, {
    repair: p.fromOmr,
    alternates: alternates.length ? alternates : undefined,
    time: parseTime(edits?.settings?.time), // chosen in Settings when the file has it wrong
  });
  guitarParts(score);
  if (!score.parts.length) throw new Error('No notes were found in this score.');
  // a score whose timing couldn't be worked out would leave the fingering search running until the tab gives up
  const untimed = score.parts.some((pt) => pt.notes.some((n) => !Number.isFinite(n.start) || !Number.isFinite(n.end)));
  if (untimed) throw new Error("The rhythm in this score couldn't be worked out, so it can't be shown.");
  return { score, xml, edits };
}

export default function PiecePage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const piece = useQuery({
    queryKey: ['piece', id],
    queryFn: () => getPiece(id),
    // while Audiveris is reading the file, ask again every two seconds
    refetchInterval: (q) => (q.state.data?.status === 'reading' || q.state.data?.rereading ? 2000 : false),
  });
  const ready = piece.data?.status === 'ready';
  // reading a PDF again finished: load the score again with its new readings (choices still fit: same score)
  const readings = piece.data?.readings ?? 0;
  const seen = useRef(readings);
  useEffect(() => {
    if (readings > seen.current) {
      seen.current = readings;
      void qc.invalidateQueries({ queryKey: ['score', id] });
      toast(`Read again: ${readings} more ${readings === 1 ? 'reading' : 'readings'}; the best version of each bar is used.`);
    }
  }, [readings, id, qc]);
  const loaded = useQuery({
    queryKey: ['score', id],
    queryFn: () => loadScore(piece.data!),
    enabled: ready,
    staleTime: Infinity,
    gcTime: 0, // edits live in the score object: always start from the saved state when reopening
    structuralSharing: false, // a Score holds DOM documents: keep it as it is
  });

  if (piece.isPending) return <p className="muted">Loading…</p>;
  if (piece.isError) return <Problem text={piece.error.message} />;
  const p = piece.data;
  if (p.status === 'reading') return <Reading piece={p} />;
  if (p.status === 'failed') return <Unreadable piece={p} />;
  if (loaded.isPending || loaded.isFetching) return <p className="muted">Opening {p.title}…</p>;
  if (loaded.isError) return <Problem text={loaded.error.message} />;
  return (
    <Workspace
      key={p.id + ':' + loaded.dataUpdatedAt}
      piece={p}
      score={loaded.data.score}
      xml={loaded.data.xml}
      edits={loaded.data.edits}
      onRenamed={() => qc.invalidateQueries({ queryKey: ['pieces'] })}
    />
  );
}

function Reading({ piece }: { piece: Piece }) {
  return (
    <section className="card reading" aria-live="polite">
      <div className="spinner" aria-hidden="true" />
      <h1>{piece.title}</h1>
      <p>Reading the score with Audiveris. This usually takes 15–60 seconds per page; the page updates by itself.</p>
      <p className="muted small">You can leave this page and come back: it keeps reading.</p>
    </section>
  );
}

/** Reading the upload failed: say why and what to try, and let the piece be removed (it is of no use as it is). */
function Unreadable({ piece }: { piece: Piece }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [removing, setRemoving] = useState(false);
  const [err, setErr] = useState('');
  const remove = async () => {
    setRemoving(true);
    try {
      await removePiece(piece.id);
      await qc.invalidateQueries({ queryKey: ['pieces'] });
      navigate('/pieces');
    } catch (e) {
      setErr((e as Error).message);
      setRemoving(false);
    }
  };
  return (
    <section className="card unreadable" role="alert">
      <h1>{piece.title}</h1>
      <p className="error">{piece.error || 'This upload could not be read.'}</p>
      <div className="unreadable-actions">
        <Link className="btn primary" to="/pieces">
          Add it again
        </Link>
        <button type="button" className="btn" disabled={removing} onClick={() => void remove()}>
          {removing ? 'Removing…' : 'Remove this piece'}
        </button>
      </div>
      {err && <p className="error small">{err}</p>}
    </section>
  );
}

function Problem({ text }: { text: string }) {
  return (
    <section className="card">
      <p className="error">{text}</p>
      <Link to="/pieces">Back to your pieces</Link>
    </section>
  );
}

const EXPRESSION_LABELS: Record<ExpressionName, string> = { plain: 'Plain', natural: 'Natural', expressive: 'Expressive' };
const OCTAVES: Record<OctaveMode, string> = { auto: 'Automatic', written: 'Written an octave up (usual)', sounding: 'As written' };

interface WorkspaceProps {
  piece: Piece;
  score: Score;
  xml: string;
  edits: PieceEdits | null;
  onRenamed(): void;
}

function Workspace({ piece, score, xml, edits, onRenamed }: WorkspaceProps) {
  const [defaultStyle] = usePref<StyleName>('rosette:style', 'balanced');
  const ed = useTabEditor(piece.id, score, edits, defaultStyle);
  const { settings, session } = ed;
  const part = session.part;
  const solution = session.result;

  const [expression, setExpression] = usePref<ExpressionName>('rosette:expression', 'natural');
  const [fingers, setFingers] = usePref('rosette:fingers', true);
  const [playAll, setPlayAll] = usePref('rosette:playAll', true);
  const [synth, setSynth] = usePref('rosette:synth', false);
  const [countIn, setCountIn] = usePref('rosette:countIn', true);
  const [practiceSound, setPracticeSound] = usePref<'notes' | 'click' | 'both'>('rosette:practiceSound', 'both');
  const [view, setView] = usePref<'tab' | 'sheet'>('rosette:view', 'tab');
  const [fromBar, setFromBar] = useState(0);
  const [loopOn, setLoopOn] = useState(false);
  const [loopTo, setLoopTo] = useState(0);
  const [selected, setSelected] = useState<{ id: string; rect: DOMRect } | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [library, setLibrary] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [perfOpen, setPerfOpen] = useState(false);
  const perf = useRef<PerformancesHandle | null>(null);
  // the panels open just above the music, and scroll into view (the buttons are on the playback bar at the bottom)
  const openPanel = (which: 'rate' | 'perf', on: boolean) => {
    (which === 'rate' ? setRateOpen : setPerfOpen)(on);
    if (on)
      setTimeout(() => {
        const el = document.getElementById(which === 'rate' ? 'ratePanel' : 'perfPanel');
        const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
        el?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
      }, 60);
  };
  const [rating, setRating] = useState<Map<number, 'good' | 'fair' | 'poor'> | null>(null);
  const features = useMe().data?.features;
  const canRate = !!features?.includes('rate_pieces');
  const canLearn = !!features?.includes('learning_mode');
  const qc = useQueryClient();
  const bpm = settings.bpm;
  const setBpm = (v: number) => ed.set({ bpm: Math.max(20, Math.min(300, Math.round(v) || 80)) });
  const [ref, width] = useWidth<HTMLDivElement>();

  const player = useMemo(() => new Player(), []);
  const snap = useSyncExternalStore(player.subscribe, player.getSnapshot);
  useEffect(() => () => player.stop(), [player]);

  // practice time on this piece (and part), logged like the practice room's
  const timer = usePracticeTimer();
  const { setExercise, hold } = timer;
  const practiceTitle = (piece.title || score.title) + (score.parts.length > 1 ? ' · ' + part.display : '');
  useEffect(() => {
    setExercise({ itemId: 'piece', book: 'tabs', kind: 'piece', title: practiceTitle, exKey: `piece|${piece.id}|${part.id}`, pieceId: piece.id });
  }, [setExercise, practiceTitle, piece.id, part.id]);
  const practising = snap.practice && snap.state === 'playing';
  const wasPractising = useRef(false);
  useEffect(() => {
    hold('practice', practising);
    if (practising) timer.noteBpm(bpm);
    if (wasPractising.current && !practising) {
      const secs = timer.session?.seconds ?? 0;
      toast(secs >= 20 ? `Practised ${fmtMinutes(secs)} on ${practiceTitle} today.` : `Practised ${Math.round(secs)} s. It goes in the log once you reach 20 s.`);
    }
    wasPractising.current = practising;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when practising starts or stops
  }, [practising]);

  const say = useCallback((text: string) => toast(text), []);

  const ms = part.measures;
  useEffect(() => setRating(null), [part]); // another part, or the piece changed
  const loop = loopOn ? { a: fromBar, b: Math.max(fromBar, Math.min(ms.length - 1, loopTo)) } : null;

  // the first time a piece opens: record it, and take the title and composer from the score if it has them
  const marked = useRef(false);
  useEffect(() => {
    if (marked.current) return;
    marked.current = true;
    const fromFile = piece.title === piece.originalName.replace(/\.[^.]+$/, '');
    const body: Parameters<typeof updatePiece>[1] = { opened: true, parts: score.parts.length, bars: score.parts[0].measures.length };
    if (fromFile && score.title) body.title = score.title;
    if (!piece.composer && score.composer) body.composer = score.composer;
    updatePiece(piece.id, body).then(onRenamed, () => {});
  }, [piece, score, onRenamed]);

  // ---------- playback ----------
  const request = (bar: number, lp = loop, withCountIn = countIn, practice = false) => ({
    parts: playAll ? score.parts : [part],
    current: part,
    assign: solution.assign,
    fromBar: bar,
    loop: lp,
    countIn: withCountIn,
    bpm,
    expression,
    capo: settings.capo,
    synth,
    practice,
    practiceSound,
  });
  const playFrom = (bar: number, practice = snap.practice && snap.state !== 'idle') => {
    setFromBar(bar);
    let lp = loop;
    if (lp && bar > lp.b) {
      setLoopTo(bar);
      lp = { a: bar, b: bar };
    } else if (lp) lp = { a: bar, b: lp.b };
    void player.play(request(bar, lp, countIn, practice));
  };
  const toggle = () => (snap.state === 'idle' ? playFrom(fromBar, false) : player.stop());
  // practice: play along in strict time with a click; the time is logged for this piece
  const togglePractice = () => {
    if (snap.state !== 'idle' && snap.practice) return player.stop();
    const from = player.currentBar() ?? fromBar;
    playFrom(from, true);
  };
  const setLoopEnd = (bar: number) => {
    const a = Math.min(fromBar, bar);
    setFromBar(a);
    setLoopTo(bar);
    setLoopOn(true);
    say(`Looping bars ${ms[a].number}${bar > a ? '–' + ms[bar].number : ''}`);
    if (player.playing) player.restart(Math.max(a, player.currentBar() ?? a), { loop: { a, b: bar } });
  };
  // choose bars a..b (Record & rate's From and To): to the end of the piece needs no loop
  const setRange = (a: number, b: number) => {
    b = Math.max(a, Math.min(ms.length - 1, b));
    setFromBar(a);
    const looped = b < ms.length - 1 || loopOn;
    if (looped) {
      setLoopTo(b);
      setLoopOn(true);
    }
    if (player.playing) {
      const lp = looped ? { a, b } : null;
      const cur = player.currentBar() ?? a;
      player.restart(cur >= a && cur <= b ? cur : a, { loop: lp });
    }
  };
  const toggleLoop = () => {
    const on = !loopOn;
    const to = loopTo > fromBar ? loopTo : Math.min(ms.length - 1, fromBar + 3);
    setLoopOn(on);
    setLoopTo(to);
    if (player.playing) {
      const lp = on ? { a: fromBar, b: to } : null;
      const cur = player.currentBar() ?? fromBar;
      player.restart(lp ? (cur >= lp.a && cur <= lp.b ? cur : lp.a) : cur, { loop: lp });
    }
  };
  // rewind / forward a bar; rewinding more than a beat into a bar goes back to its start first
  const seek = (delta: number) => {
    if (player.playing) {
      const q = player.position();
      let mi = player.currentBar() ?? fromBar;
      if (q != null && delta < 0 && q - ms[mi].start > 1) delta += 1;
      mi = Math.max(0, Math.min(ms.length - 1, mi + delta));
      if (loop) mi = Math.max(loop.a, Math.min(loop.b, mi));
      else setFromBar(mi);
      player.restart(mi);
      return;
    }
    const mi = Math.max(0, Math.min(ms.length - 1, fromBar + delta));
    if (loop) setLoopTo(Math.max(mi, Math.min(ms.length - 1, loop.b + (mi - fromBar))));
    setFromBar(mi);
  };

  // anything that changes the fingering stops playback (it would play the old one)
  const edit = <T,>(fn: Parameters<typeof ed.act<T>>[0]): T => {
    player.stop();
    return ed.act(fn);
  };
  const change = (c: Parameters<typeof ed.set>[0]) => {
    player.stop();
    setSelected(null);
    ed.set(c);
  };
  // the time signature decides where every bar starts: save it, then open the piece again with it
  const changeTime = async (time: string) => {
    change({ time });
    try {
      await saveEdits(piece.id, { settings: { ...ed.settings, time } });
    } catch (e) {
      toast('Couldn’t save the time signature: ' + (e as Error).message);
      return;
    }
    void qc.invalidateQueries({ queryKey: ['score', piece.id] });
  };

  const onBar = (action: BarAction, bar: number) => {
    setSelected(null);
    if (action === 'play') {
      if (perfOpen && perf.current?.seekBar(bar)) return; // a synced video jumps there instead
      playFrom(bar);
    }
    else if (action === 'loopTo') setLoopEnd(bar);
    else if (action === 'variant') say(edit((s) => s.nextBarVariant(bar)));
    else if (action === 'reset') edit((s) => s.resetBar(bar));
    else if (action === 'edit' || action === 'check') {
      player.stop();
      setEditing(bar);
    }
  };

  // keyboard: Space play/stop, L loop, V view, ← → a bar back/forward, - + tempo
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || editing != null || selected || library) return;
    const t = (e.target instanceof HTMLElement ? e.target : document.body) as HTMLElement;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable) return;
    const onButton = t.tagName === 'BUTTON' || t.getAttribute('role') === 'button';
    if (e.code === 'Space') {
      if (onButton) return;
      e.preventDefault();
      toggle();
    } else if (e.key === 'p' || e.key === 'P') togglePractice();
    else if (e.key === 'l' || e.key === 'L') toggleLoop();
    else if (e.key === 'o' || e.key === 'O') setLibrary(true);
    else if (e.key === 'v' || e.key === 'V') setView(view === 'tab' ? 'sheet' : 'tab');
    else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      seek(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      seek(1);
    }
    else if (e.key === '-' || e.key === '_') setBpm(Math.max(20, bpm - 5));
    else if (e.key === '=' || e.key === '+') setBpm(Math.min(300, bpm + 5));
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e);
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, []);

  const downloadTab = () => {
    const title = piece.title;
    const head =
      `${title} — ${part.display}\nStyle: ${STYLES[settings.style].label}, version ${session.vIdx + 1}. ` +
      `Tuning: ${TUNINGS[settings.tuning].label}${settings.capo ? ', capo ' + settings.capo : ''}`;
    const blob = new Blob([asciiTab(part, solution, settings.tuning, head)], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${title} - ${part.display}`.replace(/[^\w\- ]+/g, '') + '.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  // for the sheet view: the score with the user's pitch fixes and added notes written in
  const sheetXml = useMemo(() => (view === 'sheet' ? editedXml(score, xml) : ''), [view, score, xml, ed.rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const onsets = useMemo(
    () => new Set(part.notes.filter((n) => !n.deleted && !n.grace).flatMap((n) => n.segs.map((g) => g.start.toFixed(3)))),
    [part, ed.rev], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const customBars = useMemo(() => session.customBars(), [session, ed.rev]); // eslint-disable-line react-hooks/exhaustive-deps

  const st = solution.stats;
  const check = barsToCheck(part);
  const title = piece.title !== piece.originalName.replace(/\.[^.]+$/, '') ? piece.title : score.title || piece.title;
  const where =
    snap.state === 'loading'
      ? 'Loading…'
      : snap.countingIn
        ? 'Count-in'
        : snap.bar != null
          ? `Bar ${ms[snap.bar]?.number}${loop ? ' ⟲' : ''}`
          : `From bar ${ms[fromBar]?.number ?? 1}`;
  const whereFull = practising || (snap.practice && snap.state !== 'idle') ? `${where} · ${fmtClock(timer.session?.seconds ?? 0)}` : where;

  return (
    <div className="workspace">
      <header className="piece-head">
        <div className="eyebrow">
          {score.parts.length === 1 ? '1 guitar part' : `${score.parts.length} guitar parts`} · {ms.length} bars
          {score.tempo && ` · ♩ = ${score.tempo.bpm}`}
        </div>
        {renaming ? (
          <form
            className="rename-head"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const t = String(f.get('title') || '').trim() || title;
              const c = String(f.get('composer') || '').trim();
              updatePiece(piece.id, { title: t, composer: c }).then(
                (np) => {
                  qc.setQueryData(['piece', piece.id], np);
                  onRenamed();
                  setRenaming(false);
                  toast('Saved.');
                },
                (err) => toast(err.message),
              );
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setRenaming(false);
            }}
          >
            <input name="title" defaultValue={title} aria-label="Title" autoFocus />
            <input name="composer" defaultValue={piece.composer || score.composer} aria-label="Composer" placeholder="Composer" />
            <button className="btn sm primary">Save</button>
            <button type="button" className="btn sm" onClick={() => setRenaming(false)}>
              Cancel
            </button>
          </form>
        ) : (
          <div className="title-row">
            <h1>{title}</h1>
            <button className="btn sm" onClick={() => setRenaming(true)} aria-label="Rename this piece" title="Rename: title and composer">
              ✎
            </button>
            <button className="libb" onClick={() => setLibrary(true)} aria-haspopup="dialog" title="Open another of your pieces (O)">
              <span aria-hidden="true">☰</span> Your pieces
            </button>
            <Link className="btn sm" to={`/learning?piece=${piece.id}`} title="Note time spent learning this piece (kept apart from practice time)">
              + Learning time
            </Link>

          </div>
        )}
        <p className="muted small">
          {[
            piece.composer || score.composer,
            piece.source?.book &&
              `from ${piece.source.book.name.replace(/[-_]+/g, ' ')}${piece.source.book.pages ? ' p. ' + piece.source.book.pages : ''}`,
            piece.source?.id === 'imslp' && `from IMSLP${piece.source.license ? ' (' + piece.source.license + ')' : ''}`,
            piece.fromOmr && `read from ${piece.originalName}: check a few bars against the original`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {piece.rereading && <p className="small reread">Reading the PDF again at other resolutions… you can keep working meanwhile.</p>}
        {piece.canReread && (
          <p className="small reread">
            This piece was read once.
            <button
              className="btn sm"
              onClick={() =>
                rereadPiece(piece.id).then(
                  (np) => {
                    qc.setQueryData(['piece', piece.id], np);
                    toast('Reading it again in the background (about a minute).');
                  },
                  (err) => toast(err.message),
                )
              }
            >
              Read it again more carefully
            </button>
          </p>
        )}
      </header>

      <section className="controls card">
        <div className="row">
          <div className="seg" role="group" aria-label="View">
            <button aria-pressed={view === 'tab'} onClick={() => setView('tab')}>
              Tab
            </button>
            <button aria-pressed={view === 'sheet'} onClick={() => setView('sheet')}>
              Sheet music
            </button>
          </div>
          {score.parts.length > 1 && (
            <div className="seg" role="group" aria-label="Part">
              {score.parts.map((pt, i) => (
                <button key={pt.id} aria-pressed={i === settings.part} onClick={() => change({ part: i })}>
                  {pt.display}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="seg" role="group" aria-label="Fingering style">
          {(Object.keys(STYLES) as StyleName[]).map((k) => (
            <button key={k} aria-pressed={k === settings.style} onClick={() => change({ style: k })}>
              {STYLES[k].label}
            </button>
          ))}
        </div>
        <p className="muted small hint">
          {STYLES[settings.style].hint}
          {settings.capo ? ` Capo on fret ${settings.capo}: fret numbers are counted from the capo.` : ''}
        </p>

        <div className="row edit-row">
          <div className="versions" role="group" aria-label="Versions">
            <button className="btn sm" aria-label="Previous version" disabled={session.vIdx <= 0} onClick={() => edit((s) => s.goVersion(s.vIdx - 1))}>
              ‹
            </button>
            <span className="small">
              Version {session.vIdx + 1} of {session.versions.length}
            </span>
            <button
              className="btn sm"
              aria-label="Next version"
              disabled={session.vIdx >= session.versions.length - 1}
              onClick={() => edit((s) => s.goVersion(s.vIdx + 1))}
            >
              ›
            </button>
          </div>
          <button className="btn sm" onClick={() => say(edit((s) => s.anotherVersion()) ?? 'No other good fingering found. Try a different style.')}>
            Try another version
          </button>
          <div className="seg scope" role="group" aria-label="Bar changes affect">
            <button aria-pressed={settings.follow === 0} onClick={() => change({ follow: 0 })} title="↻ and string choices change that bar only">
              This bar
            </button>
            <button
              aria-pressed={settings.follow > 0}
              onClick={() => change({ follow: settings.follow || 4 })}
              title="The following bars are re-fitted around a change"
            >
              + next bars
            </button>
          </div>
          {settings.follow > 0 && (
            <label className="small follow">
              <input
                type="number"
                min={1}
                max={64}
                value={settings.follow}
                aria-label="How many following bars to re-fit"
                onChange={(e) => change({ follow: Math.max(1, Math.min(64, +e.target.value || 1)) })}
              />{' '}
              bars re-fit
            </label>
          )}
          <button className="btn sm" disabled={!session.undoStack.length} onClick={() => edit((s) => s.undo())}>
            Undo
          </button>
          <button className="btn sm" disabled={!session.locks.size && !session.pins.size} onClick={() => edit((s) => s.clearChoices())}>
            Clear my choices
          </button>
          <button className="btn sm" aria-expanded={showSettings} onClick={() => setShowSettings(!showSettings)}>
            ⚙ Settings
          </button>
        </div>

        {showSettings && (
          <div className="settings">
            <label>
              Tuning
              <select value={settings.tuning} onChange={(e) => change({ tuning: e.target.value as TuningName })}>
                {(Object.keys(TUNINGS) as TuningName[]).map((k) => (
                  <option key={k} value={k}>
                    {TUNINGS[k].label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Capo
              <select value={settings.capo} onChange={(e) => change({ capo: +e.target.value })}>
                {Array.from({ length: 10 }, (_, i) => (
                  <option key={i} value={i}>
                    {i ? `Fret ${i}` : 'None'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Highest fret
              <select value={settings.maxFret} onChange={(e) => change({ maxFret: +e.target.value })}>
                {[12, 15, 17, 19, 22].map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </label>
            <label title="Guitar music is written an octave higher than it sounds">
              Octave
              <select value={settings.octave} onChange={(e) => change({ octave: e.target.value as OctaveMode })}>
                {(Object.keys(OCTAVES) as OctaveMode[]).map((k) => (
                  <option key={k} value={k}>
                    {OCTAVES[k]}
                  </option>
                ))}
              </select>
            </label>
            <label title="Change it if the piece was read with the wrong time signature: check the printed score">
              Time signature
              <select value={settings.time} onChange={(e) => void changeTime(e.target.value)}>
                <option value="">
                  As read
                  {settings.time
                    ? ''
                    : ` (${score.parts[0].measures[0]?.beats}/${score.parts[0].measures[0]?.beatType})`}
                </option>
                {TIMES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={settings.sustain} onChange={(e) => change({ sustain: e.target.checked })} /> Keep held notes ringing
            </label>
            <label className="check">
              <input type="checkbox" checked={fingers} onChange={(e) => setFingers(e.target.checked)} /> Left-hand finger numbers
            </label>
            <label className="check">
              <input type="checkbox" checked={playAll} onChange={(e) => setPlayAll(e.target.checked)} /> Play all parts
            </label>
            <label className="check">
              <input type="checkbox" checked={countIn} onChange={(e) => setCountIn(e.target.checked)} /> Count-in
            </label>
            <label>
              In practice, play
              <select value={practiceSound} onChange={(e) => setPracticeSound(e.target.value as 'notes' | 'click' | 'both')}>
                <option value="both">Notes and a click</option>
                <option value="click">The click only</option>
                <option value="notes">The notes only</option>
              </select>
            </label>
            <label>
              Sound
              <select value={synth ? 'synth' : 'guitar'} onChange={(e) => setSynth(e.target.value === 'synth')}>
                <option value="guitar">Recorded guitar</option>
                <option value="synth">Simple synth</option>
              </select>
            </label>
            <div className="row">
              <button className="btn sm" onClick={downloadTab}>
                Download text tab
              </button>
              <button className="btn sm" onClick={() => print()}>
                Print
              </button>
            </div>
          </div>
        )}

        <div className="stats small">
          <Stat n={st.shifts} label="position shifts" />
          <Stat n={st.maxFret} label="highest fret" />
          <Stat n={st.stretches} label={st.stretches === 1 ? 'wide stretch' : 'wide stretches'} />
          <Stat n={st.barres} label={st.barres === 1 ? 'barre' : 'barres'} />
          <Stat n={st.open} label="open-string notes" />
          {session.locks.size > 0 && <Stat n={session.locks.size} label="notes set by you" accent />}
          {check > 0 && <Stat n={check} label="bars to check (⚠)" bad />}
          {score.barsFromOthers > 0 && <Stat n={score.barsFromOthers} label="bars from a second reading" />}
          {solution.unplayable.size > 0 && <Stat n={solution.unplayable.size} label="notes out of range" bad />}
          <span className={'saved ' + ed.saving} aria-live="polite">
            {ed.saving === 'pending' ? 'Saving…' : ed.saving === 'error' ? 'Not saved: check the connection' : 'Saved'}
          </span>
        </div>
      </section>

      {perfOpen && (
        <Performances piece={piece} title={title} measures={ms} fromBar={fromBar} player={player} handle={perf} onClose={() => setPerfOpen(false)} />
      )}

      {canRate && rateOpen && (
        <Suspense fallback={<p className="muted">Loading Record & rate…</p>}>
          <RatePanel
            part={part}
            pieceId={piece.id}
            title={title}
            composer={piece.composer || score.composer || ''}
            partName={score.parts.length > 1 ? (part.display ?? '') : ''}
            player={player}
            request={(bar) => request(bar, null, true, true)}
            bpm={bpm}
            markedBpm={score.tempo?.bpm ?? null}
            fromBar={fromBar}
            loopEnd={loop ? loop.b : null}
            learning={canLearn}
            onRange={setRange}
            onRating={setRating}
            onPickBar={(i) => {
              setFromBar(i);
              say(`From bar ${ms[i].number}. Turn on the loop to repeat it.`);
            }}
            onTakes={(ts) => {
              ts.forEach((t) => timer.addTake(t));
              if (ts.length)
                say(`${ts.length > 1 ? ts.length + ' passes' : 'Take'} logged: ${fmtMinutes(Math.max(20, timer.session?.seconds ?? 0))} of practice on ${practiceTitle} today.`);
            }}
            onRecording={(on) => hold('recording', on)}
            onClose={() => setRateOpen(false)}
          />
        </Suspense>
      )}

      <div ref={ref} className="tab-host">
        {width > 0 && view === 'tab' && (
          <TabView
            part={part}
            solution={solution}
            width={width}
            showFingers={fingers}
            player={player}
            customBars={customBars}
            loop={loop}
            selected={selected?.id ?? null}
            onBar={onBar}
            onNote={(id, el) => setSelected({ id, rect: el.getBoundingClientRect() })}
            rating={rating}
          />
        )}
        {width > 0 && view === 'sheet' && (
          <Suspense fallback={<p className="muted">Loading the sheet music view…</p>}>
            <SheetView
              xml={sheetXml}
              partId={part.id}
              measures={ms}
              onsets={onsets}
              width={width}
              player={player}
              loop={loop}
              onBar={(bar, shift) => (shift ? setLoopEnd(bar) : playFrom(bar))}
            />
          </Suspense>
        )}
      </div>

      {selected && (
        <NotePopover
          session={session}
          noteId={selected.id}
          anchor={selected.rect}
          tuning={settings.tuning}
          capo={settings.capo}
          maxFret={settings.maxFret}
          onString={(s) => {
            say(edit((x) => x.chooseString(selected.id, s)));
            setSelected(null);
          }}
          onUnlock={() => (edit((x) => x.unlock(selected.id)), setSelected(null))}
          onPitch={(d) => edit((x) => x.editPitch(selected.id, d))}
          onDelete={() => (edit((x) => x.deleteNote(selected.id)), setSelected(null))}
          onClose={() => setSelected(null)}
        />
      )}

      {editing != null && (
        <BarEditorDialog
          session={session}
          bar={editing}
          settings={settings}
          onChanged={() => edit(() => undefined)}
          onClose={() => setEditing(null)}
        />
      )}

      {library && <LibraryDrawer currentId={piece.id} onClose={() => setLibrary(false)} />}

      {/* the player: fixed at the bottom, within thumb reach on a phone */}
      <div className="playerbar" role="region" aria-label="Playback">
        <div className="wrap playerbar-in">
          <button className="btn sm seekb" aria-label="Back a bar" onClick={() => seek(-1)}>
            ⏪
          </button>
          <button className="btn primary play" onClick={toggle} aria-label={snap.state === 'idle' ? 'Play' : 'Stop'}>
            {snap.state === 'idle' ? '▶' : snap.state === 'loading' ? '…' : '■'}
          </button>
          <button className="btn sm seekb" aria-label="Forward a bar" onClick={() => seek(1)}>
            ⏩
          </button>
          <button className={'btn sm practiceb' + (snap.practice && snap.state !== 'idle' ? ' on' : '')} onClick={togglePractice} title="Practice (P): play along with a click; the time is logged">
            ● Practice
          </button>
          {canRate && (
            <button
              className={'btn sm rateb' + (rateOpen ? ' on' : '')}
              aria-expanded={rateOpen}
              aria-controls="ratePanel"
              onClick={() => openPanel('rate', !rateOpen)}
              title="Record yourself playing and get rated against the score; the bars are coloured on the tab"
            >
              ★<span className="pb-label"> Record &amp; rate</span>
            </button>
          )}
          <button
            className={'btn sm perfb' + (perfOpen ? ' on' : '')}
            aria-expanded={perfOpen}
            aria-controls="perfPanel"
            onClick={() => openPanel('perf', !perfOpen)}
            title="YouTube performances, with the tab following along"
          >
            ▶<span className="pb-label"> Performances{piece.videos?.length ? ` (${piece.videos.length})` : ''}</span>
          </button>
          <span className="where small">{whereFull}</span>
          <button className={'btn sm loopb' + (loopOn ? ' on' : '')} aria-pressed={loopOn} onClick={toggleLoop} title="Loop (L)">
            ⟲
          </button>
          {loopOn && (
            <label className="loopto small">
              to bar
              <BarInput
                ms={ms}
                value={loop ? loop.b : fromBar}
                min={fromBar}
                label="Loop up to bar"
                onCommit={(b) => {
                  setLoopTo(b);
                  if (player.playing) player.restart(Math.max(fromBar, Math.min(b, player.currentBar() ?? fromBar)), { loop: { a: fromBar, b } });
                }}
              />
            </label>
          )}
          <label className="tempo">
            <span className="small muted">♩ =</span>
            <input
              type="number"
              min={20}
              max={300}
              value={bpm}
              aria-label="Tempo (beats per minute)"
              onChange={(e) => setBpm(Math.max(20, Math.min(300, +e.target.value || 80)))}
            />
          </label>
          <input className="tempo-slider" type="range" min={20} max={240} value={bpm} aria-label="Tempo" onChange={(e) => setBpm(+e.target.value)} />
          <select className="expr" value={expression} aria-label="Expression" onChange={(e) => setExpression(e.target.value as ExpressionName)}>
            {(Object.keys(EXPRESSION) as ExpressionName[]).map((k) => (
              <option key={k} value={k}>
                {EXPRESSION_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}

function Stat({ n, label, bad, accent }: { n: number; label: string; bad?: boolean; accent?: boolean }) {
  return (
    <span className={'stat' + (bad ? ' bad' : '') + (accent ? ' accent' : '')}>
      <b>{n}</b> {label}
    </span>
  );
}
