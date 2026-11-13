// Managing practice books: upload a PDF (its bookmarks can become exercises), rename, remove (with Undo), and
// edit a book's exercises (a title and a page each, optionally a key, a numbered set and a section).
// The shared library: books an admin shared with everyone; adding one makes your own copy.

import { BOOK_TEMPLATES, TEMPLATE_EXERCISES, type CustomExercise } from '@rosette/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { useMe } from '../api/account';
import {
  importSharedBook,
  listSharedBooks,
  removeBook,
  restoreBook,
  shareBook,
  unshareBook,
  updateBook,
  uploadBook,
  type Book,
} from '../api/books';
import { readPdfFile, type Bookmark } from '../pdf/pdf';
import { toast } from './Toaster';
import './BooksDialog.css';

const KEYS = ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const nice = (k: string) => k.replace('#', '♯').replace(/^(.)b$/, '$1♭');
const KIND: Record<CustomExercise['kind'], string> = { scale: 'Scale', arpeggio: 'Arpeggio / chords', study: 'Study or piece' };
export type BooksView = { v: 'mine' } | { v: 'upload' } | { v: 'shared' } | { v: 'exercises'; id: string };

interface Props {
  books: Book[];
  view: BooksView;
  /** the page shown in the book viewer, for "Page on screen" */
  pageOnScreen?: { bookId: string; page: number } | null;
  onView(v: BooksView): void;
  onClose(): void;
  /** a book was just added: show it */
  onAdded(id: string): void;
}

export default function BooksDialog({ books, view, pageOnScreen, onView, onClose, onAdded }: Props) {
  const dlg = useRef<HTMLDialogElement>(null);
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['books'] });
  const admin = useMe().data?.role === 'admin';
  useEffect(() => {
    const d = dlg.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);

  return (
    <dialog
      ref={dlg}
      className="booksdlg"
      aria-labelledby="booksH"
      onCancel={(e) => (e.preventDefault(), onClose())}
      onClick={(e) => e.target === dlg.current && onClose()}
    >
      <div className="bd-head">
        <h2 id="booksH">Practice books</h2>
        <button className="btn sm" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="seg" role="tablist">
        <button role="tab" aria-pressed={view.v === 'mine' || view.v === 'exercises'} onClick={() => onView({ v: 'mine' })}>
          My books
        </button>
        <button role="tab" aria-pressed={view.v === 'shared'} onClick={() => onView({ v: 'shared' })}>
          Shared library
        </button>
        <button role="tab" aria-pressed={view.v === 'upload'} onClick={() => onView({ v: 'upload' })}>
          Upload a book
        </button>
      </div>
      <div className="bd-body">
        {view.v === 'mine' && <MyBooks books={books} admin={admin} onView={onView} refresh={refresh} />}
        {view.v === 'shared' && (
          <Shared
            books={books}
            admin={admin}
            onAdded={(b) => {
              void refresh();
              onAdded(b.id);
              toast(`Added “${b.short}” to your books.`);
            }}
          />
        )}
        {view.v === 'upload' && (
          <Upload
            onDone={(b, n) => {
              void refresh();
              onAdded(b.id);
              onView({ v: 'exercises', id: b.id });
              toast(`Added “${b.short}”.` + (n ? ` ${n} exercises made from its bookmarks.` : ' Now add its exercises.'));
            }}
          />
        )}
        {view.v === 'exercises' && (
          <Exercises
            book={books.find((b) => b.id === view.id)}
            pageOnScreen={pageOnScreen?.bookId === view.id ? pageOnScreen.page : null}
            onBack={() => onView({ v: 'mine' })}
            refresh={refresh}
          />
        )}
      </div>
      <p className="muted small">
        Your books are private to you. Only upload books you own a copy of.{admin ? ' Share a book only if it’s public domain or yours to share.' : ''}
      </p>
    </dialog>
  );
}

function countOf(b: Book) {
  const n = (b.template ? TEMPLATE_EXERCISES.filter((e) => e.book === b.template).length : 0) + b.exercises.length;
  return n ? `${n} exercise${n > 1 ? 's' : ''}` : 'no exercises yet';
}

function MyBooks({ books, admin, onView, refresh }: { books: Book[]; admin: boolean; onView(v: BooksView): void; refresh(): void }) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  const [rights, setRights] = useState(false);
  const qc = useQueryClient();
  if (!books.length)
    return (
      <div className="bd-empty">
        <p>No practice books yet.</p>
        <button className="btn primary sm" onClick={() => onView({ v: 'upload' })}>
          Upload a PDF
        </button>
      </div>
    );
  const save = (b: Book, field: 'title' | 'short', v: string) => {
    v = v.trim();
    if (!v || v === b[field]) return;
    updateBook(b.id, { [field]: v }).then(
      () => (refresh(), toast('Saved.')),
      (e) => toast(e.message),
    );
  };
  return (
    <ul className="bd-list">
      {books.map((b) => (
        <li key={b.id}>
          <div className="bd-main">
            <input className="bd-title" defaultValue={b.title} aria-label="Title" onBlur={(e) => save(b, 'title', e.target.value)} />
            <input
              className="bd-short"
              defaultValue={b.short}
              maxLength={40}
              aria-label="Short name (on the book button)"
              title="Short name (on the book button)"
              onBlur={(e) => save(b, 'short', e.target.value)}
            />
            <span className="muted small">
              {[b.pages ? `${b.pages} pages` : '', countOf(b), b.template ? 'built-in exercises' : '', b.sharedAs ? 'shared with everyone' : '', b.sharedFrom ? 'from the shared library' : '']
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
          <div className="bd-acts">
            <button className="btn sm" onClick={() => onView({ v: 'exercises', id: b.id })}>
              Exercises…
            </button>
            {admin && !b.sharedFrom && (
              <button className="btn sm" onClick={() => (setSharing(sharing === b.id ? null : b.id), setRights(false))} aria-expanded={sharing === b.id}>
                {b.sharedAs ? 'Share again…' : 'Share…'}
              </button>
            )}
            <button
              className={'btn sm' + (confirm === b.id ? ' danger' : '')}
              onClick={() => {
                if (confirm !== b.id) return setConfirm(b.id);
                setConfirm(null);
                removeBook(b.id).then(
                  () => {
                    refresh();
                    toast(`Removed “${b.short}”.`, { label: 'Undo', run: () => void restoreBook(b.id).then(refresh) });
                  },
                  (e) => toast(e.message),
                );
              }}
            >
              {confirm === b.id ? 'Remove?' : 'Remove'}
            </button>
          </div>
          {sharing === b.id && (
            <div className="bd-share">
              <p className="small">
                {b.sharedAs
                  ? 'Update the shared copy with this book’s title, exercises and PDF.'
                  : 'Everyone using Rosette will see this book in the shared library and can add a copy to their books.'}
              </p>
              <label className="check small">
                <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} /> This book is in the public domain, or I have the right to
                share it.
              </label>
              <button
                className="btn sm primary"
                disabled={!rights}
                onClick={() =>
                  shareBook(b.id).then(
                    () => {
                      setSharing(null);
                      refresh();
                      void qc.invalidateQueries({ queryKey: ['shared-books'] });
                      toast(`“${b.short}” is in the shared library.`);
                    },
                    (e) => toast(e.message),
                  )
                }
              >
                Share with everyone
              </button>
            </div>
          )}
        </li>
      ))}
      <li className="muted small bd-hint">Titles save when you leave the box. The short name is what's on the book button.</li>
    </ul>
  );
}

function Shared({ books, admin, onAdded }: { books: Book[]; admin: boolean; onAdded(b: Book): void }) {
  const q = useQuery({ queryKey: ['shared-books'], queryFn: listSharedBooks });
  const [busy, setBusy] = useState('');
  if (q.isLoading) return <p className="muted">Loading…</p>;
  if (!q.data?.length)
    return (
      <div className="bd-empty">
        <p>Nothing in the shared library yet.</p>
        {admin && <p className="muted small">Share one of your books (My books → Share…) to put it here for everyone.</p>}
      </div>
    );
  return (
    <ul className="bd-list">
      {q.data.map((s) => {
        const have = books.find((b) => b.sharedFrom === s.id || b.sharedAs === s.id);
        const n = (s.template ? TEMPLATE_EXERCISES.filter((e) => e.book === s.template).length : 0) + s.exercises.length;
        return (
          <li key={s.id}>
            <div className="bd-main">
              <span className="bd-title">{s.title}</span>
              <span className="muted small">
                {[s.pages ? `${s.pages} pages` : '', n ? `${n} exercises` : 'no exercises yet', 'shared ' + new Date(s.sharedAt).toLocaleDateString()].filter(Boolean).join(' · ')}
              </span>
            </div>
            <div className="bd-acts">
              {have ? (
                <span className="muted small">In your books</span>
              ) : (
                <button
                  className="btn sm primary"
                  disabled={busy === s.id}
                  onClick={() => {
                    setBusy(s.id);
                    importSharedBook(s.id).then(onAdded, (e) => toast(e.message)).finally(() => setBusy(''));
                  }}
                >
                  Add to my books
                </button>
              )}
              {admin && (
                <button
                  className="btn sm"
                  onClick={() =>
                    unshareBook(s.id).then(
                      () => (void q.refetch(), toast(`“${s.short}” is no longer shared. Copies people added stay theirs.`)),
                      (e) => toast(e.message),
                    )
                  }
                >
                  Stop sharing
                </button>
              )}
            </div>
          </li>
        );
      })}
      <li className="muted small bd-hint">Adding a book makes your own copy: your exercises and progress on it are yours.</li>
    </ul>
  );
}

function Upload({ onDone }: { onDone(b: Book, exercises: number): void }) {
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<{ pages: number; bookmarks: Bookmark[] } | null>(null);
  const [title, setTitle] = useState('');
  const [short, setShort] = useState('');
  const [useMarks, setUseMarks] = useState(true);
  const [busy, setBusy] = useState('');
  const pick = async (f: File | undefined) => {
    setFile(f ?? null);
    setInfo(null);
    if (!f) return;
    if (!title) setTitle(f.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' '));
    setBusy('Reading the PDF…');
    try {
      setInfo(await readPdfFile(f));
      setBusy('');
    } catch {
      setBusy('That file doesn’t look like a readable PDF.');
    }
  };
  const go = async () => {
    if (!file) return;
    setBusy('Uploading…');
    try {
      let b = await uploadBook(file, { title, short, pages: info?.pages });
      const marks = useMarks && info?.bookmarks.length ? info.bookmarks : [];
      if (marks.length)
        b = await updateBook(b.id, { exercises: marks.map((m, i) => ({ id: `x-${i + 1}`, title: m.title, page: m.page, group: m.group, kind: 'study' })) });
      onDone(b, b.exercises.length);
    } catch (e) {
      setBusy((e as Error).message);
    }
  };
  return (
    <div className="bd-form">
      <label>
        PDF file
        <input type="file" accept="application/pdf,.pdf" onChange={(e) => void pick(e.target.files?.[0])} />
      </label>
      <div className="row">
        <label className="grow">
          Title
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Carcassi · 25 Melodic Studies, Op. 60" />
        </label>
        <label>
          Short name
          <input type="text" value={short} maxLength={40} onChange={(e) => setShort(e.target.value)} placeholder="Carcassi" />
        </label>
      </div>
      {info && <p className="muted small">{info.pages} pages.</p>}
      {!!info?.bookmarks.length && (
        <label className="check">
          <input type="checkbox" checked={useMarks} onChange={(e) => setUseMarks(e.target.checked)} /> Make {info.bookmarks.length} exercises from the PDF’s
          bookmarks (you can edit them later)
        </label>
      )}
      <div className="row">
        <button className="btn primary sm" disabled={!file || !info || busy === 'Uploading…'} onClick={() => void go()}>
          Add to my books
        </button>
        <span className="muted small" role="status">
          {busy}
        </span>
      </div>
      <p className="muted small">
        Up to 60 MB. Then add exercises (a title and a page) to pick them in the practice room and track each one.
      </p>
    </div>
  );
}

function Exercises({ book, pageOnScreen, onBack, refresh }: { book?: Book; pageOnScreen: number | null; onBack(): void; refresh(): void }) {
  const [title, setTitle] = useState('');
  const [page, setPage] = useState(pageOnScreen ?? 1);
  const [kind, setKind] = useState<CustomExercise['kind']>('study');
  const [key, setKey] = useState('');
  const [mode, setMode] = useState('major');
  const [count, setCount] = useState('');
  const [group, setGroup] = useState('');
  const [msg, setMsg] = useState('');
  if (!book) return <p className="muted">That book is gone.</p>;
  const builtIn = book.template ? TEMPLATE_EXERCISES.filter((e) => e.book === book.template).length : 0;
  const save = (list: CustomExercise[], note: string) =>
    updateBook(book.id, { exercises: list }).then(
      () => (refresh(), setMsg(note)),
      (e) => setMsg(e.message),
    );
  return (
    <div className="bd-ex">
      <p>
        <button className="btn sm" onClick={onBack}>
          ← My books
        </button>{' '}
        <b>{book.title}</b>
      </p>
      {builtIn > 0 && (
        <p className="muted small">
          This book comes with {builtIn} built-in exercises ({BOOK_TEMPLATES[book.template!]?.short}). Yours are added after them.
        </p>
      )}
      {book.exercises.length ? (
        <ul className="bd-exlist">
          {book.exercises.map((x) => (
            <li key={x.id}>
              <span>
                <b>{x.title}</b>{' '}
                <span className="muted small">
                  · page {x.page} · {KIND[x.kind]}
                  {x.key ? ` · ${nice(x.key)} ${x.mode === 'minor-any' ? 'minor' : 'major'}` : ''}
                  {x.count ? ` · ${x.count} numbers` : ''}
                  {x.group ? ` · ${x.group}` : ''}
                </span>
              </span>
              <button className="btn sm" aria-label={`Remove ${x.title}`} onClick={() => void save(book.exercises.filter((y) => y.id !== x.id), 'Removed.')}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No exercises of your own yet.</p>
      )}
      <form
        className="bd-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return setMsg('Give the exercise a title.');
          const x: CustomExercise = { id: 'x-' + Math.random().toString(36).slice(2, 10), title: title.trim(), page: Math.max(1, page || 1), kind };
          if (key) Object.assign(x, { key, mode });
          if (+count > 1) x.count = +count;
          if (group.trim()) x.group = group.trim();
          void save([...book.exercises, x], 'Exercise added.').then(() => setTitle(''));
        }}
      >
        <h3>Add an exercise</h3>
        <div className="row">
          <label className="grow">
            Title
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Study No. 1 in C" />
          </label>
          <label>
            PDF page
            <input type="number" min={1} max={book.pages ?? undefined} value={page} onChange={(e) => setPage(+e.target.value)} />
          </label>
          {pageOnScreen != null && (
            <button type="button" className="btn sm" onClick={() => setPage(pageOnScreen)}>
              Page on screen ({pageOnScreen})
            </button>
          )}
        </div>
        <div className="row">
          <label>
            Type
            <select value={kind} onChange={(e) => setKind(e.target.value as CustomExercise['kind'])}>
              {Object.entries(KIND).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Key (for rating wrong notes)
            <select value={key} onChange={(e) => setKey(e.target.value)}>
              <option value="">Any / not set</option>
              {KEYS.map((k) => (
                <option key={k} value={k}>
                  {nice(k)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Major or minor
            <select value={mode} onChange={(e) => setMode(e.target.value)} disabled={!key}>
              <option value="major">Major</option>
              <option value="minor-any">Minor</option>
            </select>
          </label>
          <label>
            Numbered items
            <input type="number" min={0} max={200} value={count} placeholder="—" onChange={(e) => setCount(e.target.value)} title="For a set like “24 studies”" />
          </label>
          <label>
            Section
            <input type="text" value={group} onChange={(e) => setGroup(e.target.value)} placeholder="My exercises" />
          </label>
        </div>
        <div className="row">
          <button className="btn primary sm">Add exercise</button>
          <span className="muted small" role="status">
            {msg}
          </span>
        </div>
      </form>
    </div>
  );
}
