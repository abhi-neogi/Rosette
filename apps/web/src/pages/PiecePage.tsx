import {
  EXPRESSION,
  STYLES,
  barsToCheck,
  guitarParts,
  loadMusicXml,
  parseMusicXml,
  solve,
  type ExpressionName,
  type Score,
  type StyleName,
} from '@rosette/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useParams } from 'react-router';

import { getPiece, getScoreFiles, updatePiece, type Piece } from '../api/pieces';
import { Player } from '../audio/player';
import TabView from '../components/TabView';
import { useWidth } from '../hooks/useWidth';
import { usePref } from '../hooks/usePref';
import './PiecePage.css';

/** Read a piece's files into a score: for a PDF, the best version of each bar across its readings. */
async function loadScore(p: Piece): Promise<Score> {
  const files = await getScoreFiles(p);
  const xml = await loadMusicXml(files.score);
  const alternates = await Promise.all(files.readings.map(loadMusicXml));
  const score = parseMusicXml(xml, { repair: p.fromOmr, alternates: alternates.length ? alternates : undefined });
  guitarParts(score);
  if (!score.parts.length) throw new Error('No notes were found in this score.');
  return score;
}

export default function PiecePage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const piece = useQuery({
    queryKey: ['piece', id],
    queryFn: () => getPiece(id),
    // while Audiveris is reading the file, ask again every two seconds
    refetchInterval: (q) => (q.state.data?.status === 'reading' ? 2000 : false),
  });
  const ready = piece.data?.status === 'ready';
  const score = useQuery({
    queryKey: ['score', id],
    queryFn: () => loadScore(piece.data!),
    enabled: ready,
    staleTime: Infinity,
    structuralSharing: false, // a Score holds DOM documents: keep it as it is
  });

  if (piece.isPending) return <p className="muted">Loading…</p>;
  if (piece.isError) return <Problem text={piece.error.message} />;
  const p = piece.data;
  if (p.status === 'reading') return <Reading piece={p} />;
  if (p.status === 'failed') return <Problem text={p.error || "This file couldn't be read."} />;
  if (score.isPending) return <p className="muted">Opening {p.title}…</p>;
  if (score.isError) return <Problem text={score.error.message} />;
  return <Workspace piece={p} score={score.data} onRenamed={() => qc.invalidateQueries({ queryKey: ['pieces'] })} />;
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

function Problem({ text }: { text: string }) {
  return (
    <section className="card">
      <p className="error">{text}</p>
      <Link to="/">Back to your pieces</Link>
    </section>
  );
}

const EXPRESSION_LABELS: Record<ExpressionName, string> = { plain: 'Plain', natural: 'Natural', expressive: 'Expressive' };

function Workspace({ piece, score, onRenamed }: { piece: Piece; score: Score; onRenamed(): void }) {
  const [partIdx, setPartIdx] = useState(0);
  const [style, setStyle] = usePref<StyleName>('rosette:style', 'balanced');
  const [expression, setExpression] = usePref<ExpressionName>('rosette:expression', 'natural');
  const [fingers, setFingers] = usePref('rosette:fingers', true);
  const [bpm, setBpm] = usePref(`rosette:bpm:${piece.id}`, score.tempo?.bpm ?? 80);
  const [fromBar, setFromBar] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [ref, width] = useWidth<HTMLDivElement>();

  const part = score.parts[Math.min(partIdx, score.parts.length - 1)];
  const solution = useMemo(() => solve(part, { style: STYLES[style] }), [part, style]);
  const player = useMemo(() => new Player(), []);
  const { state: playState, bar: barNow } = useSyncExternalStore(player.subscribe, player.getSnapshot);
  useEffect(() => () => player.stop(), [player]);

  // the first time a piece opens: record it, and take the title and composer from the score if it has them
  const marked = useRef(false);
  useEffect(() => {
    if (marked.current) return;
    marked.current = true;
    const fromFile = piece.title === piece.originalName.replace(/\.[^.]+$/, '');
    const body: Parameters<typeof updatePiece>[1] = { opened: true };
    if (fromFile && score.title) body.title = score.title;
    if (!piece.composer && score.composer) body.composer = score.composer;
    updatePiece(piece.id, body).then(onRenamed, () => {});
  }, [piece, score, onRenamed]);

  const play = (bar = fromBar) => {
    setFromBar(bar);
    void player.play({ parts: score.parts, current: part, assign: solution.assign, fromBar: bar, bpm, expression });
  };
  const toggle = () => (playState === 'idle' ? play() : player.stop());

  // Space plays and stops (except while typing)
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.code !== 'Space' || /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(t.tagName) || t.isContentEditable) return;
      e.preventDefault();
      toggleRef.current();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const changeStyle = (s: StyleName) => {
    player.stop();
    setStyle(s);
  };
  const st = solution.stats;
  const check = barsToCheck(part);
  const title = piece.title !== piece.originalName.replace(/\.[^.]+$/, '') ? piece.title : score.title || piece.title;
  const playingBar = barNow != null ? part.measures[barNow]?.number : null;

  return (
    <div className="workspace">
      <header className="piece-head">
        <div className="eyebrow">
          {score.parts.length === 1 ? '1 guitar part' : `${score.parts.length} guitar parts`} · {part.measures.length} bars
          {score.tempo && ` · ♩ = ${score.tempo.bpm}`}
        </div>
        <h1>{title}</h1>
        <p className="muted small">
          {[piece.composer || score.composer, piece.fromOmr && `read from ${piece.originalName}: check a few bars against the original`]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </header>

      <section className="controls card">
        {score.parts.length > 1 && (
          <div className="seg" role="group" aria-label="Part">
            {score.parts.map((pt, i) => (
              <button key={pt.id} aria-pressed={i === partIdx} onClick={() => (player.stop(), setPartIdx(i))}>
                {pt.display}
              </button>
            ))}
          </div>
        )}
        <div className="seg" role="group" aria-label="Fingering style">
          {(Object.keys(STYLES) as StyleName[]).map((k) => (
            <button key={k} aria-pressed={k === style} onClick={() => changeStyle(k)}>
              {STYLES[k].label}
            </button>
          ))}
        </div>
        <p className="muted small hint">{STYLES[style].hint}</p>
        <div className="stats small">
          <Stat n={st.shifts} label="position shifts" />
          <Stat n={st.maxFret} label="highest fret" />
          <Stat n={st.stretches} label={st.stretches === 1 ? 'wide stretch' : 'wide stretches'} />
          <Stat n={st.barres} label={st.barres === 1 ? 'barre' : 'barres'} />
          <Stat n={st.open} label="open-string notes" />
          {check > 0 && <Stat n={check} label="bars to check (⚠)" bad />}
          {score.barsFromOthers > 0 && <Stat n={score.barsFromOthers} label="bars from a second reading" />}
          {solution.unplayable.size > 0 && <Stat n={solution.unplayable.size} label="notes out of range" bad />}
        </div>
        <label className="check small">
          <input type="checkbox" checked={fingers} onChange={(e) => setFingers(e.target.checked)} /> Left-hand finger numbers
        </label>
      </section>

      {note && (
        <div className="note-banner card" role="status">
          <span>{note}</span>
          <button className="btn sm" onClick={() => setNote(null)}>
            OK
          </button>
        </div>
      )}

      <div ref={ref} className="tab-host">
        {width > 0 && (
          <TabView
            part={part}
            solution={solution}
            width={width}
            showFingers={fingers}
            player={player}
            onPlayFrom={(bar) => play(bar)}
            onCheckBar={(bar) => setNote(`Bar ${part.measures[bar].number}: ${part.measures[bar].suspect}`)}
          />
        )}
      </div>

      {/* the player: fixed at the bottom, within thumb reach on a phone */}
      <div className="playerbar" role="region" aria-label="Playback">
        <div className="wrap playerbar-in">
          <button className="btn primary play" onClick={toggle} aria-label={playState === 'idle' ? 'Play' : 'Stop'}>
            {playState === 'idle' ? '▶' : playState === 'loading' ? '…' : '■'}
          </button>
          <span className="where small">
            {playState === 'playing' && playingBar != null ? `Bar ${playingBar}` : `From bar ${part.measures[fromBar]?.number ?? 1}`}
          </span>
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
          <input
            className="tempo-slider"
            type="range"
            min={20}
            max={240}
            value={bpm}
            aria-label="Tempo"
            onChange={(e) => setBpm(+e.target.value)}
          />
          <select value={expression} aria-label="Expression" onChange={(e) => setExpression(e.target.value as ExpressionName)}>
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

function Stat({ n, label, bad }: { n: number; label: string; bad?: boolean }) {
  return (
    <span className={'stat' + (bad ? ' bad' : '')}>
      <b>{n}</b> {label}
    </span>
  );
}
