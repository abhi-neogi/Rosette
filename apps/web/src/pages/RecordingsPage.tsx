// My recordings: takes saved from Record & rate, grouped by piece, with their ratings and a score trend.

import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';

import { listRecordings, recordingAudioUrl, removeRecording, renameRecording, restoreRecording, type Recording } from '../api/recordings';
import { toast } from '../components/Toaster';
import './RecordingsPage.css';

const level = (s: number) => (s >= 85 ? 'good' : s >= 65 ? 'fair' : 'poor');
const LEVEL_WORDS = { good: 'good', fair: 'check', poor: 'work on it' } as const;
const when = (t: number) =>
  new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) +
  ', ' +
  new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const dur = (s: number | null) => (s == null ? '' : Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0'));
const mb = (n: number) => (!n ? '' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const groupKey = (r: Recording) => r.pieceId || 'title:' + r.title;
type Sort = 'new' | 'best' | 'old';
const SORTS: Record<Sort, (a: Recording, b: Recording) => number> = {
  new: (a, b) => b.created - a.created,
  old: (a, b) => a.created - b.created,
  best: (a, b) => (b.scores?.overall ?? 0) - (a.scores?.overall ?? 0) || b.created - a.created,
};

export default function RecordingsPage() {
  const recs = useQuery({ queryKey: ['recordings'], queryFn: () => listRecordings() });
  const [params, setParams] = useSearchParams();
  const pick = params.get('piece') ?? '';
  const [sort, setSort] = useState<Sort>('new');
  const list = recs.data ?? [];

  // only one recording plays at a time
  useEffect(() => {
    const h = (e: Event) => document.querySelectorAll('audio').forEach((a) => a !== e.target && a.pause());
    document.addEventListener('play', h, true);
    return () => document.removeEventListener('play', h, true);
  }, []);

  const pieces = new Map<string, string>();
  for (const r of list) if (!pieces.has(groupKey(r))) pieces.set(groupKey(r), r.title || 'Untitled');
  const shown = list.filter((r) => !pick || groupKey(r) === pick).sort(SORTS[sort]);
  const groups = new Map<string, Recording[]>();
  for (const r of shown) groups.set(groupKey(r), [...(groups.get(groupKey(r)) ?? []), r]);

  const remove = (r: Recording) =>
    removeRecording(r.id).then(
      () => {
        void recs.refetch();
        toast(`Deleted “${r.name || r.title}”.`, { label: 'Undo', run: () => void restoreRecording(r.id).then(() => recs.refetch()) });
      },
      (e) => toast(e.message),
    );

  return (
    <div className="recordings">
      <header>
        <div className="eyebrow">Record & rate</div>
        <h1>My recordings</h1>
        <p className="muted">Takes you saved from Record & rate, with their ratings. Listen back and see how you’re getting on.</p>
      </header>
      <div className="rc-tools row">
        <label className="small muted">
          Piece{' '}
          <select value={pieces.has(pick) ? pick : ''} onChange={(e) => setParams(e.target.value ? { piece: e.target.value } : {}, { replace: true })}>
            <option value="">All pieces</option>
            {[...pieces].sort((a, b) => a[1].localeCompare(b[1])).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="small muted">
          Sort{' '}
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="new">Newest first</option>
            <option value="best">Best score</option>
            <option value="old">Oldest first</option>
          </select>
        </label>
        <span className="small muted rc-count">{shown.length ? shown.length + (shown.length === 1 ? ' recording' : ' recordings') : ''}</span>
      </div>

      {recs.isLoading && <p className="muted">Loading…</p>}
      {recs.isError && <p className="error">Couldn’t load your recordings: {(recs.error as Error).message}</p>}
      {recs.data && !list.length && (
        <div className="rc-empty">
          <b>No recordings yet.</b>
          <br />
          Open a piece, press <b>★ Record & rate</b>, play it, then <b>Save recording</b> under the result.
        </div>
      )}

      {[...groups.values()].map((g) => {
        const r0 = g[0];
        const best = Math.max(...g.map((r) => r.scores?.overall ?? 0));
        return (
          <section key={groupKey(r0)} className="rc-group" aria-label={r0.title}>
            <div className="rc-ghead">
              <div>
                <h2>{r0.title || 'Untitled'}</h2>
                <div className="muted small">{[r0.composer, r0.part].filter(Boolean).join(' · ')}</div>
              </div>
              <span className="rc-best mono small">
                {g.length} {g.length === 1 ? 'take' : 'takes'} · best {best}
              </span>
              <Trend list={g} />
              {r0.pieceId && (
                <Link to={`/pieces/${r0.pieceId}`} className="small">
                  Practise it →
                </Link>
              )}
            </div>
            <div className="rc-list">
              {g.map((r) => (
                <Card key={r.id} r={r} onRemove={() => void remove(r)} onRenamed={() => void recs.refetch()} />
              ))}
            </div>
          </section>
        );
      })}
      <p className="muted small rc-foot">Recordings are kept with your account. Only you can hear them.</p>
    </div>
  );
}

/** Scores over time, oldest first. */
function Trend({ list }: { list: Recording[] }) {
  const pts = list
    .filter((r) => r.scores)
    .sort((a, b) => a.created - b.created)
    .map((r) => r.scores!.overall);
  if (pts.length < 2) return null;
  const W = 150,
    H = 34,
    x = (i: number) => 4 + (i * (W - 8)) / (pts.length - 1),
    y = (v: number) => H - 4 - (v / 100) * (H - 8);
  return (
    <svg className="rc-trend" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={'Scores over time: ' + pts.join(', ')}>
      <polyline points={pts.map((v, i) => x(i) + ',' + y(v)).join(' ')} />
      {pts.map((v, i) => (
        <circle key={i} cx={x(i)} cy={y(v)} r={2.5} />
      ))}
    </svg>
  );
}

function Card({ r, onRemove, onRenamed }: { r: Recording; onRemove(): void; onRenamed(): void }) {
  const [renaming, setRenaming] = useState(false);
  const S = r.scores;
  const meta = [
    r.name ? when(r.created) : '',
    r.mode === 'metronome' ? `with metronome, ♩ = ${r.bpm}` : 'free take' + (r.bpm ? `, ♩ ≈ ${r.bpm}` : ''),
    r.bars,
    dur(r.duration),
    mb(r.size),
  ].filter(Boolean);
  const done = (name: string | null) => {
    setRenaming(false);
    if (name == null || name.trim() === r.name) return;
    renameRecording(r.id, name).then(onRenamed, (e) => toast(e.message));
  };
  return (
    <article className="rc-card">
      <div className={'rc-badge ' + (S ? level(S.overall) : '')} title={S?.label}>
        {S?.overall ?? '–'}
      </div>
      <div className="rc-main">
        {renaming ? (
          <input
            className="rc-rename"
            defaultValue={r.name}
            placeholder="Name this take"
            maxLength={120}
            autoFocus
            aria-label="Name"
            onBlur={(e) => done(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') done(e.currentTarget.value);
              if (e.key === 'Escape') done(null);
            }}
          />
        ) : (
          <div className="rc-nm">
            {r.name || when(r.created)}
            <button className="rc-edit" onClick={() => setRenaming(true)} aria-label="Rename">
              ✎
            </button>
          </div>
        )}
        <div className="small muted">{meta.join(' · ')}</div>
        {S?.notes != null && (
          <div className="mono small muted">
            notes {S.notes} · {r.mode === 'metronome' ? 'timing' : 'rhythm'} {S.timing} · tone {S.tone}
            {S.label ? ' · ' + S.label : ''}
            {r.passes?.length ? ' (average)' : ''}
          </div>
        )}
        {!!r.passes?.length && (
          <div className="mono small muted" title="Learning session: each pass's overall score">
            ⟳ passes {r.passes.map((x) => x ?? '–').join(' → ')}
          </div>
        )}
      </div>
      <div className="rc-acts">
        <a
          className="btn sm"
          download={`${r.title || 'Recording'} ${r.name || r.id}.${r.format === 'opus' ? 'webm' : 'wav'}`}
          href={recordingAudioUrl(r.id)}
          title={r.format === 'opus' ? 'Opus audio, 96 kbps (plays in browsers, VLC and most phones)' : 'Uncompressed WAV'}
        >
          Download ({r.format === 'opus' ? 'Opus' : 'WAV'})
        </a>
        <button className="btn sm danger" onClick={onRemove}>
          Delete
        </button>
      </div>
      <div className="rc-wide">
        <audio controls preload="none" src={recordingAudioUrl(r.id)} aria-label={`Play ${r.name || r.title}`} />
        {r.barLevels.length > 0 && (
          <div className="rc-strip" aria-label="Bar by bar">
            {r.barLevels.map(([b, l], i) => (
              <i key={i} className={'rate-' + l} title={`Bar ${b}: ${LEVEL_WORDS[l] ?? l}`} />
            ))}
          </div>
        )}
        {r.pointers.length > 0 && (
          <details>
            <summary className="small">What to work on</summary>
            <ul className="small">
              {r.pointers.map((p) => (
                <li key={p.title}>
                  <b>{p.title}:</b> {p.text}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </article>
  );
}
