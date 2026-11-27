// Home, once signed in: today's practice against the goal and the streak, where you left off (the piece you opened
// last, the exercise you practised last), quick ways in, and your recent pieces.

import { fmtMinutes, homeMessages, summary, type PracticeSession } from '@rosette/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';

import { useMe } from '../api/account';
import { useOptions } from '../api/options';
import { listPieces } from '../api/pieces';
import { getPracticeSettings, loadSessions } from '../api/practice';
import { GREATS } from '../content/greats';
import './HomePage.css';

const greeting = (h: number) => (h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');
const ago = (t: number) => {
  const d = Math.floor((Date.now() - t) / 86_400_000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 7 ? `${d} days ago` : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

export default function HomePage() {
  const me = useMe().data!;
  const pieces = useQuery({ queryKey: ['pieces'], queryFn: listPieces });
  const settings = useQuery({ queryKey: ['practice-settings'], queryFn: getPracticeSettings });
  const [log, setLog] = useState<PracticeSession[] | null>(null);
  useEffect(() => void loadSessions().then((r) => setLog(r.sessions)), []);
  const goal = settings.data?.goalMin ?? 30;
  const x = log ? summary(log) : null;
  const todayMin = x ? x.todaySeconds / 60 : 0;
  const recent = [...(pieces.data ?? [])].filter((p) => p.status !== 'failed').sort((a, b) => Math.max(b.openedAt ?? 0, b.createdAt) - Math.max(a.openedAt ?? 0, a.createdAt));
  const lastPiece = recent.find((p) => p.openedAt);
  const lastExercise = log ? [...log].filter((s) => s.book !== 'tabs').sort((a, b) => b.start - a.start)[0] : undefined;
  const great = GREATS[Math.floor(Date.now() / 86_400_000) % GREATS.length]; // one a day
  const first = (me.name || me.username).split(' ')[0];
  const options = useOptions();
  const words = log && options.data?.home_messages.on ? homeMessages(log, goal) : [];

  return (
    <div className="home">
      <header className="hm-head">
        <div className="eyebrow">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        <h1>
          {greeting(new Date().getHours())}, {first}.
        </h1>
      </header>

      {words.length > 0 && (
        <section className="hm-words" aria-label="A word on your practice">
          {words.map((m) => (
            <p key={m.kind} className={'hm-word ' + m.kind}>
              <span className="hm-word-mark" aria-hidden="true">
                {m.kind === 'cheer' ? '♪' : '→'}
              </span>
              <span>
                {m.text}
                {m.to && m.kind === 'idea' && (
                  <>
                    {' '}
                    <Link to={m.to}>{m.to.startsWith('/pieces/') ? 'Open it' : 'Practise'}</Link>
                  </>
                )}
              </span>
            </p>
          ))}
          <Link className="hm-words-off" to="/profile#options">
            Turn off
          </Link>
        </section>
      )}

      <div className="hm-grid">
        <section className="card hm-today" aria-labelledby="todayH">
          <h2 id="todayH">Today</h2>
          <div className="hm-ring" role="img" aria-label={`${Math.round(todayMin)} of ${goal} minutes practised today`}>
            <svg viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="50" className="track" />
              <circle cx="60" cy="60" r="50" className="fill" strokeDasharray={`${Math.min(1, todayMin / goal) * 314.16} 314.16`} transform="rotate(-90 60 60)" />
            </svg>
            <div>
              <b>{Math.round(todayMin)}</b>
              <span>of {goal} min</span>
            </div>
          </div>
          <p className="hm-streak">
            {x ? (
              x.streak ? (
                <>
                  <b>{x.streak}-day streak</b>
                  {x.bestStreak > x.streak ? ` · best ${x.bestStreak}` : ' · your best yet'}
                </>
              ) : (
                'Practise today to start a streak.'
              )
            ) : (
              ' '
            )}
          </p>
          <div className="row">
            <Link className="btn primary" to="/practice">
              {todayMin >= goal ? 'Keep practising' : 'Start practising'}
            </Link>
            <Link className="btn" to="/progress">
              Progress
            </Link>
          </div>
        </section>

        <section className="card hm-continue" aria-labelledby="contH">
          <h2 id="contH">Pick up where you left off</h2>
          {lastPiece ? (
            <Link className="hm-big" to={`/pieces/${lastPiece.id}`}>
              <span className="hm-kicker">Piece · opened {ago(lastPiece.openedAt!)}</span>
              <b>{lastPiece.title}</b>
              <span className="muted">{lastPiece.composer}</span>
            </Link>
          ) : (
            <Link className="hm-big" to="/find">
              <span className="hm-kicker">Your first piece</span>
              <b>Find a public-domain score</b>
              <span className="muted">Search Tárrega, Sor, Giuliani and hundreds more</span>
            </Link>
          )}
          {lastExercise && (
            <Link className="hm-big small" to="/practice">
              <span className="hm-kicker">Exercise · {ago(lastExercise.start)}</span>
              <b>{lastExercise.title}</b>
              <span className="muted">
                {fmtMinutes(lastExercise.seconds)}
                {lastExercise.maxBpm ? ` · up to ${lastExercise.maxBpm} BPM` : ''}
              </span>
            </Link>
          )}
        </section>
      </div>

      <nav className="hm-quick" aria-label="Quick ways in">
        <Link to="/pieces">
          <span aria-hidden="true">＋</span>
          <b>Add a piece</b>
          <small>PDF, photo or MusicXML</small>
        </Link>
        <Link to="/find">
          <span aria-hidden="true">⌕</span>
          <b>Find music</b>
          <small>Public-domain scores</small>
        </Link>
        <Link to="/practice">
          <span aria-hidden="true">♩</span>
          <b>Practice room</b>
          <small>Metronome, books, scales</small>
        </Link>
        <Link to="/guide">
          <span aria-hidden="true">❡</span>
          <b>Guitar guide</b>
          <small>Tuning, terms, fretboard</small>
        </Link>
      </nav>

      {recent.length > 0 && (
        <section aria-labelledby="recentH">
          <div className="hm-h">
            <h2 id="recentH">Your recent pieces</h2>
            <Link to="/pieces">All {pieces.data?.length} pieces →</Link>
          </div>
          <div className="hm-recent">
            {recent.slice(0, 6).map((p) => (
              <Link key={p.id} to={`/pieces/${p.id}`} className="card hm-piece">
                <b>{p.title}</b>
                <span className="muted small">{p.composer || ' '}</span>
                <span className="muted small hm-meta">
                  {p.status === 'reading' ? 'Being read…' : p.openedAt ? `Opened ${ago(p.openedAt)}` : `Added ${ago(p.createdAt)}`}
                  {p.bars ? ` · ${p.bars} bars` : ''}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="card hm-great" aria-labelledby="greatH">
        <div>
          <div className="eyebrow">A great of the guitar</div>
          <h2 id="greatH">{great.name}</h2>
          <p className="muted small">
            {great.born}–{great.died} · {great.from}
          </p>
          <p>{great.line}</p>
        </div>
        <div className="row">
          <Link className="btn sm" to={great.practice ? '/practice' : '/find?artist=' + encodeURIComponent(great.q)}>
            {great.practice ? 'Practise his scales' : 'Find their music'} →
          </Link>
          <Link className="btn sm" to="/about#greats">
            Meet all the greats
          </Link>
        </div>
      </section>
    </div>
  );
}
