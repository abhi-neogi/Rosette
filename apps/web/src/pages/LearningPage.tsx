// The learning log: time spent learning pieces (reading through, working out fingerings), noted by hand. It is
// a log and nothing more: kept apart from practice time, goals, streaks and the Progress graphs.

import { dayKey } from '@rosette/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';

import {
  addLearning,
  changeLearning,
  listLearning,
  removeLearning,
  type LearningEntry,
  type LearningIn,
} from '../api/learning';
import { listGroups, type PieceGroup } from '../api/lists';
import { listPieces, type Piece } from '../api/pieces';
import { toast } from '../components/Toaster';
import './LearningPage.css';

const fmtMin = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
const fmtDay = (day: string) => {
  const today = dayKey(Date.now());
  if (day === today) return 'Today';
  if (day === dayKey(Date.now() - 86_400_000)) return 'Yesterday';
  const d = new Date(day + 'T12:00:00');
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return d.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
};

export default function LearningPage() {
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const entries = useQuery({ queryKey: ['learning'], queryFn: listLearning });
  const pieces = useQuery({ queryKey: ['pieces'], queryFn: listPieces });
  const groups = useQuery({ queryKey: ['lists'], queryFn: listGroups });
  // which list a piece is in, to tell apart pieces of the same name ("Etude 1" in two books)
  const listOf = useMemo(() => {
    const names = new Map((groups.data ?? []).map((g) => [g.id, g.name]));
    const m = new Map<string, string>();
    for (const p of pieces.data ?? []) if (p.listId && names.has(p.listId)) m.set(p.id, names.get(p.listId)!);
    return m;
  }, [pieces.data, groups.data]);
  const where = (pieceId: string | null) =>
    pieceId && listOf.has(pieceId) ? <span className="lg-where muted small">{listOf.get(pieceId)}</span> : null;
  const [editing, setEditing] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['learning'] });
  const start = pieces.data?.find((p) => p.id === params.get('piece'));

  const byDay = useMemo(() => {
    const m = new Map<string, LearningEntry[]>();
    for (const e of entries.data ?? []) m.set(e.day, [...(m.get(e.day) ?? []), e]);
    return [...m];
  }, [entries.data]);
  const totals = useMemo(() => {
    const m = new Map<string, { title: string; pieceId: string | null; min: number; days: Set<string> }>();
    for (const e of entries.data ?? []) {
      const k = e.pieceId ?? e.title.toLowerCase();
      const t = m.get(k) ?? { title: e.title, pieceId: e.pieceId, min: 0, days: new Set() };
      t.min += e.minutes;
      t.days.add(e.day);
      m.set(k, t);
    }
    return [...m.values()].sort((a, b) => b.min - a.min);
  }, [entries.data]);

  const remove = (e: LearningEntry) =>
    removeLearning(e.id).then(
      () => {
        void refresh();
        toast(`Removed ${fmtMin(e.minutes)} on ${e.title}.`, {
          label: 'Undo',
          run: () =>
            void addLearning({ day: e.day, minutes: e.minutes, title: e.title, pieceId: e.pieceId, note: e.note }).then(
              refresh,
            ),
        });
      },
      (err) => toast(err.message),
    );

  return (
    <div className="learning">
      <header>
        <div className="eyebrow">
          <Link to="/progress">Progress</Link> · Learning
        </div>
        <h1>Learning log</h1>
        <p className="muted">
          Time spent learning new pieces. It’s kept on its own: it doesn’t count towards practice time, your goal,
          streaks or graphs.
        </p>
      </header>

      <section className="card lg-add" aria-labelledby="lgAddH">
        <h2 id="lgAddH">Log learning time</h2>
        <EntryForm
          key={start?.id ?? 'new'}
          pieces={pieces.data ?? []}
          groups={groups.data ?? []}
          initial={{
            day: dayKey(Date.now()),
            minutes: 0,
            title: start?.title ?? '',
            pieceId: start?.id ?? null,
            note: '',
          }}
          submit="Add to log"
          onSave={(e) =>
            addLearning(e).then(() => {
              void refresh();
              toast(`Logged ${fmtMin(e.minutes)} learning ${e.title}.`);
            })
          }
        />
      </section>

      {entries.isLoading && <p className="muted">Loading…</p>}
      {entries.isError && <p className="error">Couldn’t load your learning log: {(entries.error as Error).message}</p>}
      {entries.data && !entries.data.length && (
        <p className="lg-empty muted">
          Nothing logged yet. When you spend time learning a piece, note it here: what you worked on, and for how long.
        </p>
      )}

      {totals.length > 0 && (
        <section className="lg-totals" aria-label="Time per piece">
          {totals.map((t) => (
            <div key={t.pieceId ?? t.title} className="lg-total">
              <span className="lg-name">
                {t.pieceId ? <Link to={`/pieces/${t.pieceId}`}>{t.title}</Link> : <b>{t.title}</b>} {where(t.pieceId)}
              </span>
              <span className="muted small">
                {fmtMin(t.min)} over {t.days.size === 1 ? '1 day' : `${t.days.size} days`}
              </span>
            </div>
          ))}
        </section>
      )}

      {byDay.map(([day, list]) => (
        <section key={day} className="lg-day" aria-label={fmtDay(day)}>
          <h3>
            {fmtDay(day)} <span className="muted small">{fmtMin(list.reduce((a, e) => a + e.minutes, 0))}</span>
          </h3>
          <ul>
            {list.map((e) =>
              editing === e.id ? (
                <li key={e.id} className="card lg-entry">
                  <EntryForm
                    pieces={pieces.data ?? []}
                    groups={groups.data ?? []}
                    initial={e}
                    submit="Save"
                    onCancel={() => setEditing(null)}
                    onSave={(x) =>
                      changeLearning(e.id, x).then(() => {
                        setEditing(null);
                        void refresh();
                      })
                    }
                  />
                </li>
              ) : (
                <li key={e.id} className="card lg-entry">
                  <div className="lg-line">
                    <span className="lg-min">{fmtMin(e.minutes)}</span>
                    {e.pieceId ? <Link to={`/pieces/${e.pieceId}`}>{e.title}</Link> : <b>{e.title}</b>}
                    {where(e.pieceId)}
                    <span className="lg-acts">
                      <button
                        className="btn sm"
                        onClick={() => setEditing(e.id)}
                        aria-label={`Change this entry for ${e.title}`}
                      >
                        Edit
                      </button>
                      <button
                        className="btn sm"
                        onClick={() => void remove(e)}
                        aria-label={`Remove this entry for ${e.title}`}
                      >
                        Remove
                      </button>
                    </span>
                  </div>
                  {e.note && <p className="lg-note">{e.note}</p>}
                </li>
              ),
            )}
          </ul>
        </section>
      ))}
    </div>
  );
}

const OTHER = 'other';

/** Piece (one of yours, picked from your lists, or any other name), minutes, day and a note. */
function EntryForm(props: {
  pieces: Piece[];
  groups: PieceGroup[];
  initial: LearningIn;
  submit: string;
  onSave: (e: LearningIn) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const { pieces, groups, initial } = props;
  const [pick, setPick] = useState(initial.pieceId ?? (initial.title ? OTHER : ''));
  const [title, setTitle] = useState(initial.pieceId ? '' : initial.title);
  const [minutes, setMinutes] = useState(initial.minutes ? String(initial.minutes) : '');
  const [day, setDay] = useState(initial.day);
  const [note, setNote] = useState(initial.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // your pieces, by list (as in the library), each list A to Z; pieces in no list last
  const sections = useMemo(() => {
    const byTitle = (a: Piece, b: Piece) => a.title.localeCompare(b.title, undefined, { numeric: true });
    const known = new Set(groups.map((g) => g.id));
    const out = groups
      .map((g) => ({ key: g.id, label: g.name, pieces: pieces.filter((p) => p.listId === g.id).sort(byTitle) }))
      .filter((s) => s.pieces.length);
    const loose = pieces.filter((p) => !p.listId || !known.has(p.listId)).sort(byTitle);
    if (loose.length) out.push({ key: 'none', label: out.length ? 'Not in a list' : 'Your pieces', pieces: loose });
    return out;
  }, [pieces, groups]);
  // a piece that has gone from the library still shows as what it was
  const gone = initial.pieceId && pick === initial.pieceId && !pieces.some((p) => p.id === pick);

  const save = (ev: React.FormEvent) => {
    ev.preventDefault();
    const piece = pieces.find((p) => p.id === pick);
    const name = piece ? piece.title : gone ? initial.title : title.trim().replace(/\s+/g, ' ');
    const min = Math.round(+minutes);
    if (!name) return setError(pick === OTHER ? 'Type the name of the piece.' : 'Choose the piece you were learning.');
    if (!(min >= 1 && min <= 1440)) return setError('Minutes: from 1 to 1440.');
    setBusy(true);
    setError('');
    props
      .onSave({
        day,
        minutes: min,
        title: name,
        pieceId: piece?.id ?? (gone ? initial.pieceId : null),
        note: note.trim(),
      })
      .then(
        () => {
          setBusy(false);
          if (!props.onCancel) {
            setMinutes('');
            setNote('');
            setDay(dayKey(Date.now()));
          }
        },
        (err) => {
          setBusy(false);
          setError((err as Error).message);
        },
      );
  };

  return (
    <form className="lg-form" onSubmit={save}>
      <div className="lg-piece">
        <label>
          <span>Piece</span>
          <select value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="" disabled>
              Choose a piece…
            </option>
            {gone && <option value={initial.pieceId!}>{initial.title}</option>}
            {sections.map((s) => (
              <optgroup key={s.key} label={s.label}>
                {s.pieces.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                    {p.composer ? ` · ${p.composer}` : ''}
                  </option>
                ))}
              </optgroup>
            ))}
            <option value={OTHER}>Another piece (not in your library)…</option>
          </select>
        </label>
        {pick === OTHER && (
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Its name, e.g. Sor, Op. 35 No. 1"
            aria-label="Name of the piece"
            maxLength={200}
            autoFocus={!initial.title}
          />
        )}
      </div>
      <label className="lg-mins">
        <span>Minutes</span>
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={1440}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
        />
      </label>
      <label className="lg-dayin">
        <span>Day</span>
        <input
          type="date"
          value={day}
          max={dayKey(Date.now())}
          onChange={(e) => e.target.value && setDay(e.target.value)}
        />
      </label>
      <label className="lg-notein">
        <span>
          Note <span className="muted">(optional)</span>
        </span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={4000}
          placeholder="What you worked on: bars 1–8, fingering for the shifts…"
        />
      </label>
      <div className="lg-btns">
        <button className="btn primary" disabled={busy}>
          {props.submit}
        </button>
        {props.onCancel && (
          <button type="button" className="btn" onClick={props.onCancel}>
            Cancel
          </button>
        )}
        {error && <span className="error small">{error}</span>}
      </div>
    </form>
  );
}
