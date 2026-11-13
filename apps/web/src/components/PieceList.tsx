// The music library: search, sort, open, rename (title and composer) and remove (with Undo).
// Used on the home page and in the library drawer on a piece's page.

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';

import { removePiece, restorePiece, updatePiece, type Piece } from '../api/pieces';
import { usePref } from '../hooks/usePref';
import { toast } from './Toaster';
import './PieceList.css';

type Sort = 'recent' | 'title' | 'composer' | 'added';
const SORTS: Record<Sort, { label: string; cmp(a: Piece, b: Piece): number }> = {
  recent: { label: 'Recently opened', cmp: (a, b) => (b.openedAt || b.createdAt) - (a.openedAt || a.createdAt) },
  title: { label: 'Title', cmp: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }) },
  composer: {
    label: 'Composer',
    cmp: (a, b) =>
      (a.composer || '~').localeCompare(b.composer || '~', undefined, { sensitivity: 'base' }) || SORTS.title.cmp(a, b),
  },
  added: { label: 'Recently added', cmp: (a, b) => b.createdAt - a.createdAt },
};

/** Accent-insensitive search: "tarrega" finds "Tárrega". */
const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

function ago(t: number) {
  const d = Math.floor((Date.now() - t) / 86400000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function meta(p: Piece): string {
  if (p.status === 'reading') return 'Reading the score…';
  if (p.status === 'failed') return "Couldn't be read";
  return [
    p.parts ? `${p.parts} ${p.parts === 1 ? 'part' : 'parts'}` : '',
    p.bars ? `${p.bars} bars` : '',
    p.source?.book ? `from ${p.source.book.name.replace(/[-_]+/g, ' ')}${p.source.book.pages ? ' p. ' + p.source.book.pages : ''}` : '',
    p.openedAt ? `opened ${ago(p.openedAt)}` : 'not opened yet',
  ]
    .filter(Boolean)
    .join(' · ');
}

interface Props {
  pieces: Piece[];
  currentId?: string;
  /** called when a piece is opened (e.g. to close the drawer) */
  onOpen?(): void;
  autoFocusSearch?: boolean;
}

export default function PieceList({ pieces, currentId, onOpen, autoFocusSearch }: Props) {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [sort, setSort] = usePref<Sort>('rosette:librarySort', 'recent');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const confirmTimer = useRef(0);

  const refresh = () => qc.invalidateQueries({ queryKey: ['pieces'] });
  const rename = useMutation({
    mutationFn: (v: { id: string; title: string; composer: string }) => updatePiece(v.id, { title: v.title, composer: v.composer }),
    onSuccess: (p) => {
      setRenaming(null);
      qc.setQueryData(['piece', p.id], p);
      refresh();
      toast('Saved.');
    },
    onError: (e) => toast(e.message),
  });
  const remove = async (p: Piece) => {
    try {
      await removePiece(p.id);
      refresh();
      toast(`Removed “${p.title}”.`, {
        label: 'Undo',
        run: () => void restorePiece(p.id).then(refresh, (e) => toast(e.message)),
      });
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const list = useMemo(() => {
    const f = fold(q.trim());
    return pieces
      .filter((p) => !f || fold(`${p.title} ${p.composer} ${p.originalName} ${p.source?.book?.name ?? ''}`).includes(f))
      .sort((SORTS[sort] || SORTS.recent).cmp);
  }, [pieces, q, sort]);

  return (
    <div className="piecelist">
      <div className="pl-tools">
        <input
          type="search"
          placeholder="Search title, composer, book"
          aria-label="Search your pieces"
          value={q}
          autoFocus={autoFocusSearch}
          onChange={(e) => setQ(e.target.value)}
        />
        <select value={sort} aria-label="Sort by" onChange={(e) => setSort(e.target.value as Sort)}>
          {(Object.keys(SORTS) as Sort[]).map((k) => (
            <option key={k} value={k}>
              {SORTS[k].label}
            </option>
          ))}
        </select>
      </div>
      {pieces.length > 0 && <p className="muted small pl-count">{pieces.length === 1 ? '1 piece' : `${pieces.length} pieces`}</p>}
      <ul>
        {list.map((p) => (
          <li key={p.id} aria-current={p.id === currentId ? 'page' : undefined}>
            {renaming === p.id ? (
              <form
                className="pl-rename"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  rename.mutate({ id: p.id, title: String(f.get('title') || '').trim() || p.title, composer: String(f.get('composer') || '').trim() });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setRenaming(null);
                  }
                }}
              >
                <input name="title" defaultValue={p.title} aria-label="Title" placeholder="Title" autoFocus />
                <input name="composer" defaultValue={p.composer} aria-label="Composer" placeholder="Composer" />
                <div className="row">
                  <button type="button" className="btn sm" onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                  <button className="btn sm primary" disabled={rename.isPending}>
                    Save
                  </button>
                </div>
              </form>
            ) : (
              <>
                <Link to={`/pieces/${p.id}`} className="pl-open" onClick={onOpen}>
                  <span className="t">{p.title}</span>
                  <span className="who">{p.composer || '—'}</span>
                  <span className="muted small">{meta(p)}</span>
                </Link>
                <div className="pl-acts">
                  <button className="btn sm" aria-label={`Rename ${p.title}`} title="Rename: title and composer" onClick={() => setRenaming(p.id)}>
                    ✎
                  </button>
                  <button
                    className={'btn sm' + (confirm === p.id ? ' danger' : '')}
                    aria-label={confirm === p.id ? `Confirm removing ${p.title}` : `Remove ${p.title}`}
                    onClick={() => {
                      // two taps to remove, so a stray tap can't do it (and Undo is offered afterwards)
                      if (confirm !== p.id) {
                        setConfirm(p.id);
                        window.clearTimeout(confirmTimer.current);
                        confirmTimer.current = window.setTimeout(() => setConfirm(null), 4000);
                        return;
                      }
                      setConfirm(null);
                      void remove(p);
                    }}
                  >
                    {confirm === p.id ? 'Remove?' : '×'}
                  </button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      {pieces.length > 0 && list.length === 0 && <p className="muted">No piece matches “{q}”.</p>}
    </div>
  );
}
