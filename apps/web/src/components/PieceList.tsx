// The music library: search, sort, open, rename (title and composer) and remove (with Undo), in lists.
// Lists group pieces (a book split into pieces, a recital...): make, rename, reorder and remove them, and move
// pieces between them with the ⇄ button or by dragging. Used on the home page and in the library drawer.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';

import { createGroup, listGroups, orderGroups, removeGroup, renameGroup, type PieceGroup } from '../api/lists';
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

const NONE = '_none'; // the pieces not in a list
const DRAG = 'application/x-rosette-piece';
const count = (n: number) => (n === 1 ? '1 piece' : `${n} pieces`);

interface Props {
  pieces: Piece[];
  currentId?: string;
  /** called when a piece is opened (e.g. to close the drawer) */
  onOpen?(): void;
  autoFocusSearch?: boolean;
}

export default function PieceList({ pieces, currentId, onOpen, autoFocusSearch }: Props) {
  const qc = useQueryClient();
  const groupsQ = useQuery({ queryKey: ['lists'], queryFn: listGroups });
  const groups = useMemo(() => groupsQ.data ?? [], [groupsQ.data]);
  const [q, setQ] = useState('');
  const [sort, setSort] = usePref<Sort>('rosette:librarySort', 'recent');
  const [closed, setClosed] = usePref<string[]>('rosette:listsClosed', []);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  // the new-list form; `piece`: move that piece into the new list
  const [making, setMaking] = useState<{ piece?: string } | null>(null);
  const [renamingGroup, setRenamingGroup] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<string | null>(null);
  const confirmTimer = useRef(0);

  const refresh = () => qc.invalidateQueries({ queryKey: ['pieces'] });
  const refreshGroups = () => qc.invalidateQueries({ queryKey: ['lists'] });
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
  /** Two taps to remove, so a stray tap can't do it. */
  const armed = (key: string) => {
    if (confirm === key) {
      setConfirm(null);
      return true;
    }
    setConfirm(key);
    window.clearTimeout(confirmTimer.current);
    confirmTimer.current = window.setTimeout(() => setConfirm(null), 4000);
    return false;
  };

  /** Put pieces in a list (null: out of any list); shown at once, saved behind. */
  async function move(ids: string[], listId: string | null, quiet = false) {
    const set = new Set(ids);
    qc.setQueryData<Piece[]>(['pieces'], (old) => old?.map((p) => (set.has(p.id) ? { ...p, listId } : p)));
    setMoving(null);
    try {
      await Promise.all(ids.map((id) => updatePiece(id, { listId })));
      if (!quiet && ids.length === 1) {
        const p = pieces.find((x) => x.id === ids[0]);
        const to = listId ? groups.find((g) => g.id === listId)?.name : null;
        toast(to ? `Moved “${p?.title}” to ${to}.` : `Took “${p?.title}” out of its list.`);
      }
    } catch (e) {
      toast((e as Error).message);
    }
    void refresh();
  }

  async function makeGroup(name: string, piece?: string) {
    try {
      const g = await createGroup(name);
      qc.setQueryData<PieceGroup[]>(['lists'], (old) => (old?.some((x) => x.id === g.id) ? old : [...(old ?? []), g]));
      setMaking(null);
      if (closed.includes(g.id)) setClosed(closed.filter((k) => k !== g.id));
      if (piece) await move([piece], g.id, true);
      toast(piece ? `Made the list “${g.name}” and moved the piece there.` : `Made the list “${g.name}”. Move pieces into it with ⇄, or drag them.`);
      void refreshGroups();
    } catch (e) {
      toast((e as Error).message);
    }
  }

  async function renameList(g: PieceGroup, name: string) {
    setRenamingGroup(null);
    if (!name || name === g.name) return;
    try {
      const got = await renameGroup(g.id, name);
      qc.setQueryData<PieceGroup[]>(['lists'], (old) => old?.map((x) => (x.id === g.id ? got : x)));
    } catch (e) {
      toast((e as Error).message);
    }
  }

  async function shift(g: PieceGroup, by: -1 | 1) {
    const ids = groups.map((x) => x.id);
    const i = ids.indexOf(g.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    qc.setQueryData<PieceGroup[]>(['lists'], ids.map((id) => groups.find((x) => x.id === id)!));
    try {
      qc.setQueryData(['lists'], await orderGroups(ids));
    } catch (e) {
      toast((e as Error).message);
      void refreshGroups();
    }
  }

  async function dropGroup(g: PieceGroup) {
    const inside = pieces.filter((p) => p.listId === g.id).map((p) => p.id);
    const order = groups.map((x) => x.id);
    try {
      await removeGroup(g.id);
      qc.setQueryData<PieceGroup[]>(['lists'], (old) => old?.filter((x) => x.id !== g.id));
      qc.setQueryData<Piece[]>(['pieces'], (old) => old?.map((p) => (p.listId === g.id ? { ...p, listId: null } : p)));
      toast(`Removed the list “${g.name}”${inside.length ? `; its ${count(inside.length)} stay in your library` : ''}.`, {
        label: 'Undo',
        run: () =>
          void (async () => {
            const back = await createGroup(g.name);
            await orderGroups(order.map((id) => (id === g.id ? back.id : id)));
            await Promise.all(inside.map((id) => updatePiece(id, { listId: back.id })));
          })().then(
            () => (refresh(), refreshGroups()),
            (e) => toast((e as Error).message),
          ),
      });
    } catch (e) {
      toast((e as Error).message);
    }
  }

  const list = useMemo(() => {
    const f = fold(q.trim());
    return pieces
      .filter((p) => !f || fold(`${p.title} ${p.composer} ${p.originalName} ${p.source?.book?.name ?? ''}`).includes(f))
      .sort((SORTS[sort] || SORTS.recent).cmp);
  }, [pieces, q, sort]);

  const known = new Set(groups.map((g) => g.id));
  const listOf = (p: Piece) => (p.listId && known.has(p.listId) ? p.listId : NONE);
  const searching = !!q.trim();
  const toggle = (key: string) => setClosed(closed.includes(key) ? closed.filter((k) => k !== key) : [...closed, key]);

  function item(p: Piece) {
    if (renaming === p.id)
      return (
        <li key={p.id} aria-current={p.id === currentId ? 'page' : undefined}>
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
        </li>
      );
    const here = listOf(p);
    return (
      <li
        key={p.id}
        aria-current={p.id === currentId ? 'page' : undefined}
        className={moving === p.id ? 'pl-moving' : undefined}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG, p.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => setDropAt(null)}
      >
        <div className="pl-item">
          <Link to={`/pieces/${p.id}`} className="pl-open" onClick={onOpen}>
            <span className="t">{p.title}</span>
            <span className="who">{p.composer || '—'}</span>
            <span className="muted small">{meta(p)}</span>
          </Link>
          <div className="pl-acts">
            <button
              className="btn sm"
              aria-label={`Move ${p.title} to a list`}
              aria-expanded={moving === p.id}
              title="Move to a list"
              onClick={() => setMoving(moving === p.id ? null : p.id)}
            >
              ⇄
            </button>
            <button className="btn sm" aria-label={`Rename ${p.title}`} title="Rename: title and composer" onClick={() => setRenaming(p.id)}>
              ✎
            </button>
            <button
              className={'btn sm' + (confirm === p.id ? ' danger' : '')}
              aria-label={confirm === p.id ? `Confirm removing ${p.title}` : `Remove ${p.title}`}
              onClick={() => armed(p.id) && void remove(p)}
            >
              {confirm === p.id ? 'Remove?' : '×'}
            </button>
          </div>
        </div>
        {moving === p.id && (
          <div className="pl-moveto" role="group" aria-label={`Move ${p.title} to`}>
            <span className="muted small">Move to</span>
            {groups.map((g) => (
              <button key={g.id} className="btn sm" disabled={here === g.id} onClick={() => void move([p.id], g.id)}>
                {g.name}
              </button>
            ))}
            {here !== NONE && (
              <button className="btn sm" onClick={() => void move([p.id], null)}>
                Out of “{groups.find((g) => g.id === here)?.name}”
              </button>
            )}
            <button className="btn sm primary" onClick={() => (setMaking({ piece: p.id }), setMoving(null))}>
              + New list…
            </button>
          </div>
        )}
      </li>
    );
  }

  /** A list's pieces, under its name; pieces can be dropped on it. */
  function section(key: string, g: PieceGroup | null, items: Piece[], total: number, index: number) {
    const open = searching || !closed.includes(key);
    const name = g ? g.name : 'Not in a list';
    return (
      <section
        key={key}
        className={'pl-group' + (dropAt === key ? ' drop' : '') + (g ? '' : ' none')}
        aria-label={name}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(DRAG)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (dropAt !== key) setDropAt(key);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropAt(null)}
        onDrop={(e) => {
          e.preventDefault();
          setDropAt(null);
          const id = e.dataTransfer.getData(DRAG);
          const p = pieces.find((x) => x.id === id);
          if (p && listOf(p) !== key) void move([id], g ? g.id : null);
        }}
      >
        <div className="pl-gh">
          {g && renamingGroup === g.id ? (
            <form
              className="pl-gname"
              onSubmit={(e) => {
                e.preventDefault();
                void renameList(g, String(new FormData(e.currentTarget).get('name') || '').trim());
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setRenamingGroup(null);
                }
              }}
            >
              <input name="name" defaultValue={g.name} aria-label="List name" maxLength={120} autoFocus />
              <button type="button" className="btn sm" onClick={() => setRenamingGroup(null)}>
                Cancel
              </button>
              <button className="btn sm primary">Save</button>
            </form>
          ) : (
            <>
              <button className="pl-gtoggle" aria-expanded={open} onClick={() => toggle(key)} disabled={searching}>
                <span className="pl-caret" aria-hidden>
                  {open ? '▾' : '▸'}
                </span>
                <span className="pl-gtitle">{name}</span>
                <span className="muted small">{searching ? `${items.length} of ${total}` : total}</span>
              </button>
              {g && (
                <div className="pl-acts">
                  <button className="btn sm" aria-label={`Move ${g.name} up`} title="Move the list up" disabled={index === 0} onClick={() => void shift(g, -1)}>
                    ↑
                  </button>
                  <button
                    className="btn sm"
                    aria-label={`Move ${g.name} down`}
                    title="Move the list down"
                    disabled={index === groups.length - 1}
                    onClick={() => void shift(g, 1)}
                  >
                    ↓
                  </button>
                  <button className="btn sm" aria-label={`Rename the list ${g.name}`} title="Rename the list" onClick={() => setRenamingGroup(g.id)}>
                    ✎
                  </button>
                  <button
                    className={'btn sm' + (confirm === 'g:' + g.id ? ' danger' : '')}
                    aria-label={confirm === 'g:' + g.id ? `Confirm removing the list ${g.name}` : `Remove the list ${g.name}`}
                    title="Remove the list (its pieces stay in your library)"
                    onClick={() => armed('g:' + g.id) && void dropGroup(g)}
                  >
                    {confirm === 'g:' + g.id ? 'Remove list?' : '×'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
        {open &&
          (items.length ? (
            <ul>{items.map(item)}</ul>
          ) : (
            !searching && (
              <p className="muted small pl-empty">{g ? 'No pieces yet. Move pieces here with ⇄, or drag them onto this list.' : 'Every piece is in a list.'}</p>
            )
          ))}
      </section>
    );
  }

  const byList = new Map<string, Piece[]>();
  const totals = new Map<string, number>();
  for (const p of pieces) totals.set(listOf(p), (totals.get(listOf(p)) ?? 0) + 1);
  for (const p of list) byList.set(listOf(p), [...(byList.get(listOf(p)) ?? []), p]);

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
        <button className="btn sm" onClick={() => setMaking(making ? null : {})} aria-expanded={!!making} title="Make a list to group pieces">
          + List
        </button>
      </div>
      {making && (
        <form
          className="pl-newlist"
          onSubmit={(e) => {
            e.preventDefault();
            const name = String(new FormData(e.currentTarget).get('name') || '').trim();
            if (name) void makeGroup(name, making.piece);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setMaking(null);
            }
          }}
        >
          <label className="small muted" htmlFor="pl-newname">
            {making.piece ? `New list for “${pieces.find((p) => p.id === making.piece)?.title}”` : 'New list'}
          </label>
          <div className="row">
            <input id="pl-newname" name="name" placeholder="e.g. Sor, 20 Studies · Recital" maxLength={120} autoFocus required />
            <button type="button" className="btn sm" onClick={() => setMaking(null)}>
              Cancel
            </button>
            <button className="btn sm primary">Make the list</button>
          </div>
        </form>
      )}
      {pieces.length > 0 && (
        <p className="muted small pl-count">
          {count(pieces.length)}
          {groups.length > 0 && ` · ${groups.length === 1 ? '1 list' : `${groups.length} lists`}`}
        </p>
      )}
      {groups.length === 0 ? (
        <ul>{list.map(item)}</ul>
      ) : (
        <div className="pl-groups">
          {groups.map((g, i) => (searching && !byList.get(g.id)?.length ? null : section(g.id, g, byList.get(g.id) ?? [], totals.get(g.id) ?? 0, i)))}
          {!(searching && !byList.get(NONE)?.length) && section(NONE, null, byList.get(NONE) ?? [], totals.get(NONE) ?? 0, -1)}
        </div>
      )}
      {pieces.length > 0 && list.length === 0 && <p className="muted">No piece matches “{q}”.</p>}
    </div>
  );
}
