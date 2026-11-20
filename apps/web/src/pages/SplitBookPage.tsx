// Split a book (special feature): open a PDF with several pieces, find where each starts (from the page titles,
// a contents page or the bookmarks), fix anything that's wrong, and add each piece to the library on its own.
// The book stays on this device; only each piece's pages are sent, cut out here with pdf-lib, and read in the
// background like any PDF. The pieces can go in a list in the library (a new one named after the book, or one
// already there).

import { findPieces, pieceRanges, readPage, type FoundPiece, type PageText, type TextItem } from '@rosette/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';

import { createGroup, listGroups } from '../api/lists';
import { listPieces, uploadFromBook } from '../api/pieces';
import { openPdfData } from '../pdf/pdf';
import './SplitBookPage.css';

const COLORS = ['#8a3b24', '#3d6f8e', '#9a6b14', '#2f6b3a', '#7a3f8a', '#b0613f', '#4a5d23', '#1f6f6b'];
type Status = '' | 'wait' | 'busy' | 'done' | 'error';
interface Row extends FoundPiece {
  key: number;
  on: boolean;
  status: Status;
  msg: string;
  pieceId: string | null;
}
let keySeq = 0;
const row = (p: Partial<FoundPiece> & { start: number }): Row => ({
  end: null, title: '', composer: '', sub: '', arranger: '', on: true, status: '', msg: '', pieceId: null, key: ++keySeq, ...p,
}); // prettier-ignore
const cleanName = (t: string) =>
  (t || 'Piece')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'Piece';

export default function SplitBookPage() {
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array; pdf: PDFDocumentProxy } | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [book, setBook] = useState('');
  const [composer, setComposer] = useState('');
  const [msg, setMsg] = useState('');
  const [zoom, setZoom] = useState(140);
  const [running, setRunning] = useState(false);
  const [over, setOver] = useState(false);
  // the list the pieces go in: '' none, 'new' a new one (named `listName`, or after the book), or a list's id
  const [listChoice, setListChoice] = useState('new');
  const [listName, setListName] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const library = useQuery({ queryKey: ['pieces'], queryFn: listPieces });
  const groups = useQuery({ queryKey: ['lists'], queryFn: listGroups });
  const newListName = (listName ?? book).trim();
  const N = file?.pdf.numPages ?? 0;
  const ranged = pieceRanges(rows, N);

  async function open(f: File | undefined) {
    if (!f || running) return;
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') return setMsg('Please choose a PDF.');
    const bytes = new Uint8Array(await f.arrayBuffer());
    let pdf: PDFDocumentProxy;
    try {
      pdf = await openPdfData(bytes.slice());
    } catch (e) {
      return setMsg('That PDF could not be opened (' + (e as Error).message + ').');
    }
    setFile({ name: f.name, bytes, pdf });
    setBook(f.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' '));
    setRows([]);
    setListChoice('new');
    setListName(null);
    void detect(pdf, f.name.replace(/\.pdf$/i, ''));
  }

  async function detect(pdf: PDFDocumentProxy, bookName = book) {
    setMsg('Reading the pages for titles and composers…');
    const pages: PageText[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      try {
        const page = await pdf.getPage(n);
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const items: TextItem[] = [];
        for (const it of tc.items as { str?: string; transform: number[]; width?: number }[]) {
          if (!it.str) continue;
          items.push({ s: it.str, x: it.transform[4], x1: it.transform[4] + (it.width || 0), y: vp.height - it.transform[5], size: Math.hypot(it.transform[2], it.transform[3]) });
        }
        pages.push(readPage(n, vp.width, vp.height, items));
      } catch {
        pages.push(readPage(n, 600, 800, []));
      }
      if (n % 10 === 0) setMsg(`Reading the pages for titles and composers… ${n} / ${pdf.numPages}`);
    }
    const d = findPieces(pages);
    let found: Row[] = [];
    if (d.kind === 'found' || d.kind === 'unsure') found = d.pieces.map((p) => row(p));
    else found = (await fromBookmarks(pdf)).map((p) => row(p));
    found = markExisting(found, bookName);
    setRows(found);
    if (d.kind === 'found')
      setMsg(
        `Found ${found.length} pieces from the page titles${d.composers ? `, with composers for ${d.composers}` : ''}${d.skipped ? `. ${d.skipped} text or blank pages are left out` : ''}. Check them, fix anything that’s wrong, then add.`,
      );
    else if (d.kind === 'unsure')
      setMsg(`Found ${found.length} headings, but this looks like a scanned book, so they may be wrong or incomplete. Check each start, click pages to add missing ones, and fix the titles.`);
    else if (found.length) setMsg(`Filled in ${found.length} pieces from the book’s bookmarks. Check the starts and titles before adding.`);
    else
      setMsg(
        d.kind === 'scanned'
          ? 'This book is scanned (no text inside), so titles can’t be read automatically. Click the first page of each piece, and type the titles.'
          : 'No piece titles found on the pages. Click the first page of each piece to mark it.',
      );
  }

  // pieces of this book already in the library start unticked
  function markExisting(list: Row[], bookName: string) {
    const lib = library.data ?? [];
    return pieceRanges(list, N || Infinity).map((p) => {
      const have = lib.find((x) => x.source?.book?.name === bookName.trim() && x.source.book.pages === `${p.start}-${p.last}`);
      return have ? { ...p, on: false, status: 'done' as Status, pieceId: have.id } : p;
    });
  }

  const update = (key: number, change: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...change } : r)));

  function clickPage(n: number, shift: boolean) {
    if (running) return;
    const sorted = pieceRanges(rows, N);
    if (shift) {
      // end the piece that contains this page just before it
      const p = sorted.filter((x) => x.start < n).pop();
      if (p) update(p.key, { end: n - 1 });
      return;
    }
    const at = rows.find((r) => r.start === n);
    if (at) return setRows(rows.filter((r) => r !== at));
    // a start inside a piece with a set end keeps that end for the new piece
    const prev = sorted.filter((x) => x.start < n).pop();
    const np = row({ start: n });
    if (prev?.end != null && prev.end >= n) {
      np.end = prev.end;
      setRows([...rows.map((r) => (r.key === prev.key ? { ...r, end: null } : r)), np]);
    } else setRows([...rows, np]);
  }

  async function addAll() {
    const todo = ranged.filter((p) => p.on && p.status !== 'done');
    if (!todo.length || !file) return;
    const missing = todo.find((p) => !p.title.trim());
    if (missing) return setMsg(`Give every piece a title first (the one starting on page ${missing.start} has none).`);
    if (listChoice === 'new' && !newListName) return setMsg('Give the new list a name, or choose “No list”.');
    setRunning(true);
    let listId: string | undefined = listChoice && listChoice !== 'new' ? listChoice : undefined;
    if (listChoice === 'new') {
      try {
        const g = await createGroup(newListName);
        listId = g.id;
        setListChoice(g.id); // adding more later goes in the same list
        void qc.invalidateQueries({ queryKey: ['lists'] });
      } catch (e) {
        setRunning(false);
        return setMsg('The list could not be made (' + (e as Error).message + ').');
      }
    }
    todo.forEach((p) => update(p.key, { status: 'wait', msg: '' }));
    const { PDFDocument } = await import('pdf-lib');
    let src;
    try {
      src = await PDFDocument.load(file.bytes, { ignoreEncryption: true });
    } catch (e) {
      setRunning(false);
      todo.forEach((p) => update(p.key, { status: '' }));
      return setMsg('This PDF could not be split (' + (e as Error).message + ').');
    }
    let ok = 0,
      failed = 0;
    for (const p of todo) {
      update(p.key, { status: 'busy' });
      try {
        const out = await PDFDocument.create();
        const idx = Array.from({ length: p.last - p.start + 1 }, (_, i) => p.start - 1 + i);
        (await out.copyPages(src, idx)).forEach((pg) => out.addPage(pg));
        const data = await out.save();
        const piece = await uploadFromBook(new Blob([data as BlobPart], { type: 'application/pdf' }), cleanName(p.title) + '.pdf', {
          title: p.title.trim(),
          composer: (p.composer || composer).trim(),
          book: book.trim(),
          pages: `${p.start}-${p.last}`,
          listId,
        });
        update(p.key, { status: 'done', pieceId: piece.id, on: false, msg: piece.existing ? 'Already in your library.' : '' });
        ok++;
      } catch (e) {
        update(p.key, { status: 'error', msg: (e as Error).message });
        failed++;
      }
    }
    setRunning(false);
    void qc.invalidateQueries({ queryKey: ['pieces'] });
    const inList = listId ? groups.data?.find((g) => g.id === listId)?.name ?? (listChoice === 'new' ? newListName : '') : '';
    setMsg(`${ok} ${ok === 1 ? 'piece' : 'pieces'} added to your library${inList ? `, in the list “${inList}”` : ''}; each is being read in the background.` + (failed ? ` ${failed} failed: fix or untick them and press Add again.` : ''));
  }
  useEffect(() => {
    if (!running) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', h);
    return () => removeEventListener('beforeunload', h);
  }, [running]);

  const picker = (
    <input
      ref={input}
      type="file"
      accept=".pdf,application/pdf"
      hidden
      onChange={(e) => {
        void open(e.target.files?.[0]);
        e.target.value = '';
      }}
    />
  );
  const owner = new Map<number, (typeof ranged)[number] & { i: number }>();
  ranged.forEach((p, i) => {
    for (let n = p.start; n <= p.last; n++) owner.set(n, { ...p, i });
  });
  const todoCount = ranged.filter((p) => p.on && p.status !== 'done').length;

  return (
    <div
      className="split"
      onDragOver={(e) => (e.preventDefault(), setOver(true))}
      onDragLeave={(e) => !e.relatedTarget && setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void open(e.dataTransfer.files[0]);
      }}
    >
      <header>
        <div className="eyebrow">★ Special feature</div>
        <h1>Split a book</h1>
        <p className="muted">Add each piece in a book of pieces to your library on its own. Only the pages you choose are read.</p>
      </header>
      {picker}
      {!file ? (
        <section className={'card sp-pick' + (over ? ' over' : '')}>
          <p>
            Choose a PDF with several pieces in it. Titles and composers are read from the pages when the book has text inside (most engraved books do). The book stays
            on this device until you add the pieces.
          </p>
          <p className="muted small">Add books you own or may use, for your own practice. The pieces are private to your account.</p>
          <div className="row">
            <button className="btn primary" onClick={() => input.current?.click()}>
              Choose a PDF
            </button>
            <span className="muted small">or drop it here</span>
          </div>
          <ol className="sp-steps small">
            <li>Pieces are found for you</li>
            <li>Check them; click pages to fix the starts</li>
            <li>Add them to your library</li>
          </ol>
          {msg && <p className="error small">{msg}</p>}
        </section>
      ) : (
        <>
          <p className="sp-msg small" role="status">
            {msg}
          </p>
          <div className="card sp-bar">
            <label>
              Book
              <input value={book} onChange={(e) => setBook(e.target.value)} />
            </label>
            <label>
              Composer (for every piece)
              <input value={composer} onChange={(e) => setComposer(e.target.value)} placeholder="e.g. Fernando Sor" />
            </label>
            <div className="seg" role="group" aria-label="Page size">
              {[100, 140, 200].map((w, i) => (
                <button key={w} aria-pressed={zoom === w} onClick={() => setZoom(w)}>
                  {'SML'[i]}
                </button>
              ))}
            </div>
            <button className="btn sm" disabled={running} onClick={() => (setRows([]), void detect(file.pdf))} title="Read titles and composers again (replaces the list)">
              ↻ Find pieces again
            </button>
            <button className="btn sm" disabled={running} onClick={() => input.current?.click()}>
              Another book
            </button>
            <span className="muted small">
              {N} pages · {(file.bytes.length / 1048576).toFixed(1)} MB
            </span>
          </div>
          <div className="sp-layout">
            <section className="card sp-pages-card">
              <p className="small muted">
                Click a page to start a piece there; click a start again to remove it. <b>Shift-click</b> a page to end the piece before it (leaves out text pages).
              </p>
              <div className="sp-pages" style={{ '--tw': zoom + 'px' } as React.CSSProperties}>
                {Array.from({ length: N }, (_, i) => i + 1).map((n) => {
                  const p = owner.get(n);
                  return (
                    <Thumb
                      key={n}
                      pdf={file.pdf}
                      n={n}
                      color={p ? COLORS[p.i % COLORS.length] : 'transparent'}
                      state={!p ? (rows.length ? 'out' : '') : p.on || p.status === 'done' ? 'in' : 'out'}
                      tag={p && p.start === n ? `${p.i + 1} · ${p.title || 'Untitled'}` : null}
                      onClick={(shift) => clickPage(n, shift)}
                    />
                  );
                })}
              </div>
            </section>
            <aside className="card sp-side" aria-labelledby="spH">
              <div className="sp-h">
                <h2 id="spH">Pieces</h2>
                <span className="small muted">{rows.length ? `${ranged.filter((p) => p.on).length} of ${rows.length} chosen` : ''}</span>
              </div>
              <div className="row">
                <label className="check small">
                  <input
                    type="checkbox"
                    checked={rows.length > 0 && rows.every((r) => r.on || r.status === 'done')}
                    disabled={running}
                    onChange={(e) => setRows(rows.map((r) => (r.status === 'done' ? r : { ...r, on: e.target.checked })))}
                  />{' '}
                  All
                </label>
                <button className="btn primary" disabled={running || !todoCount} onClick={() => void addAll()}>
                  {running ? 'Adding…' : `Add ${todoCount || ''} to library`}
                </button>
                {ranged.some((p) => p.status === 'done') && !running && (
                  <Link className="btn sm" to="/pieces">
                    Go to my pieces →
                  </Link>
                )}
              </div>
              <div className="sp-group">
                <label>
                  <span className="small muted">Put them in a list in your library</span>
                  <select value={listChoice} disabled={running} onChange={(e) => setListChoice(e.target.value)}>
                    <option value="new">New list{newListName ? `: ${newListName}` : '…'}</option>
                    {groups.data?.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                    <option value="">No list</option>
                  </select>
                </label>
                {listChoice === 'new' && (
                  <input
                    value={listName ?? book}
                    disabled={running}
                    maxLength={120}
                    aria-label="Name of the new list"
                    placeholder="Name of the list"
                    onChange={(e) => setListName(e.target.value)}
                  />
                )}
              </div>
              <ul className="sp-list">
                {!ranged.length && <li className="muted small">No pieces yet. Click the page where the first piece starts.</li>}
                {ranged.map((p, i) => (
                  <li key={p.key} className={p.on || p.status === 'done' ? '' : 'off'} style={{ '--c': COLORS[i % COLORS.length] } as React.CSSProperties}>
                    <div className="sp-row">
                      <input type="checkbox" checked={p.on} disabled={running || p.status === 'done'} aria-label={`Add piece ${i + 1}`} onChange={(e) => update(p.key, { on: e.target.checked })} />
                      <input className="sp-title" value={p.title} placeholder={`Title of piece ${i + 1}`} aria-label="Title" onChange={(e) => update(p.key, { title: e.target.value })} />
                      <button className="btn sm" disabled={running} aria-label={`Remove piece ${i + 1}`} onClick={() => setRows(rows.filter((r) => r.key !== p.key))}>
                        ×
                      </button>
                    </div>
                    <input className="sp-comp" value={p.composer} placeholder={composer || 'Composer'} aria-label="Composer" onChange={(e) => update(p.key, { composer: e.target.value })} />
                    <div className="small muted sp-range">
                      pages <b>{p.start}</b> to{' '}
                      <input
                        type="number"
                        min={p.start}
                        max={N}
                        value={p.last}
                        aria-label="Last page"
                        onChange={(e) => {
                          const v = Math.round(+e.target.value);
                          update(p.key, { end: v >= p.start && v <= N ? v : null });
                        }}
                      />{' '}
                      · {p.last - p.start + 1} p.
                    </div>
                    {(p.sub || p.arranger) && (
                      <div className="small sp-hint">
                        {p.sub && !p.title.includes(p.sub) && (
                          <button className="linklike" onClick={() => update(p.key, { title: `${p.title} (${p.sub})` })}>
                            + {p.sub}
                          </button>
                        )}
                        {p.arranger && <span className="muted">arr. {p.arranger}</span>}
                      </div>
                    )}
                    {p.status === 'busy' && (
                      <div className="small sp-st">
                        <span className="spin" /> Sending pages {p.start}–{p.last}…
                      </div>
                    )}
                    {p.status === 'wait' && <div className="small sp-st muted">Waiting…</div>}
                    {p.status === 'done' && (
                      <div className="small sp-st ok">
                        ✓ In your library{p.msg ? ` (${p.msg.replace(/\.$/, '').toLowerCase()})` : ''}. <Link to={`/pieces/${p.pieceId}`}>Open →</Link>
                      </div>
                    )}
                    {p.status === 'error' && <div className="small sp-st error">{p.msg}</div>}
                  </li>
                ))}
              </ul>
              <p className="muted small">Each piece is read by Audiveris in the background, about a minute a page; you can keep using Rosette meanwhile.</p>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}

/** A page thumbnail, drawn when it comes near the screen. */
function Thumb({ pdf, n, color, state, tag, onClick }: { pdf: PDFDocumentProxy; n: number; color: string; state: string; tag: string | null; onClick(shift: boolean): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const el = ref.current!;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        void (async () => {
          try {
            const page = await pdf.getPage(n);
            const vp = page.getViewport({ scale: 360 / page.getViewport({ scale: 1 }).width });
            const c = document.createElement('canvas');
            c.width = vp.width;
            c.height = vp.height;
            await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
            el.querySelector('.sp-ph')?.replaceWith(c);
            setDrawn(true);
          } catch {
            /* the number is enough */
          }
        })();
      },
      { rootMargin: '400px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [pdf, n]);
  return (
    <button
      ref={ref}
      className={'sp-pg ' + state + (tag ? ' start' : '') + (drawn ? ' drawn' : '')}
      style={{ '--c': color } as React.CSSProperties}
      aria-label={`Page ${n}${tag ? ', start of ' + tag : ''}`}
      onClick={(e) => onClick(e.shiftKey)}
    >
      <span className="sp-ph" />
      <span className="sp-no">{n}</span>
      {tag && <span className="sp-tag">{tag}</span>}
    </button>
  );
}

/** The book's own bookmarks give the starts, when it has them. */
async function fromBookmarks(pdf: PDFDocumentProxy): Promise<{ start: number; title: string }[]> {
  type Node = { title: string; dest: string | unknown[] | null; items: Node[] };
  let items: Node[] | null = null;
  try {
    items = (await pdf.getOutline()) as Node[] | null;
  } catch {
    return [];
  }
  if (!items?.length) return [];
  if (items.length === 1 && items[0].items?.length > 1) items = items[0].items; // a single "Contents" parent
  const found: { start: number; title: string }[] = [];
  for (const it of items) {
    try {
      const dest = typeof it.dest === 'string' ? await pdf.getDestination(it.dest) : it.dest;
      if (!dest) continue;
      const ref = dest[0] as Parameters<typeof pdf.getPageIndex>[0] | number;
      const idx = typeof ref === 'number' ? ref : await pdf.getPageIndex(ref);
      if (Number.isInteger(idx) && !found.some((f) => f.start === idx + 1)) found.push({ start: idx + 1, title: (it.title || '').trim() });
    } catch {
      /* a bookmark without a page */
    }
  }
  return found.sort((a, b) => a.start - b.start);
}
