// A book's page next to the metronome: the exercise's page, turned with ‹ › or the arrow keys, remembered per
// exercise. Full screen shows two pages side by side on a wide screen, like an open book.

import { useEffect, useRef, useState } from 'react';

import { loadPdf } from '../pdf/pdf';
import './BookViewer.css';

const STORE = 'rosette:book-pages';
const remembered = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(STORE) || '{}');
  } catch {
    return {};
  }
};
const remember = (key: string, page: number | null) => {
  try {
    const s = remembered();
    if (page == null) delete s[key];
    else s[key] = page;
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    /* not remembered: fine */
  }
};

interface Props {
  url: string;
  title: string;
  /** the exercise's page */
  start: number;
  /** what the page turned to is remembered under */
  rememberKey: string;
  /** the book's page count, once known */
  onPages?(n: number): void;
  /** the page on screen changed */
  onPage?(page: number): void;
}

export default function BookViewer({ url, title, start, rememberKey, onPages, onPage }: Props) {
  const card = useRef<HTMLElement>(null);
  const pagesBox = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(() => remembered()[rememberKey] ?? start);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [full, setFull] = useState(false);
  const [width, setWidth] = useState(0);
  const onPagesRef = useRef(onPages);
  onPagesRef.current = onPages;
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;
  useEffect(() => onPageRef.current?.(page), [page]);

  // a new exercise: its page (or where you left it)
  useEffect(() => setPage(remembered()[rememberKey] ?? start), [rememberKey, start]);

  useEffect(() => {
    const el = pagesBox.current!;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    const fs = () => setFull(document.fullscreenElement === card.current);
    document.addEventListener('fullscreenchange', fs);
    return () => {
      ro.disconnect();
      document.removeEventListener('fullscreenchange', fs);
    };
  }, []);

  const two = full && innerWidth > innerHeight * 1.2;
  const shown = Math.min(two ? 2 : 1, total ? total - page + 1 : 1);

  // draw the page(s)
  useEffect(() => {
    if (!width) return;
    let cancelled = false;
    (async () => {
      try {
        const doc = await loadPdf(url);
        if (cancelled) return;
        setTotal(doc.numPages);
        onPagesRef.current?.(doc.numPages);
        const p0 = Math.max(1, Math.min(doc.numPages, page));
        const n = Math.min(two ? 2 : 1, doc.numPages - p0 + 1);
        const pages = await Promise.all(Array.from({ length: n }, (_, i) => doc.getPage(p0 + i)));
        const box = pagesBox.current!;
        const gap = 12,
          availW = width - gap * (n - 1),
          availH = full ? box.clientHeight : Infinity,
          dpr = devicePixelRatio || 1;
        const canvases: HTMLCanvasElement[] = [];
        for (const pg of pages) {
          const vp1 = pg.getViewport({ scale: 1 });
          const scale = Math.min(availW / n / vp1.width, availH / vp1.height);
          const vp = pg.getViewport({ scale: scale * dpr });
          const c = document.createElement('canvas');
          c.width = Math.floor(vp.width);
          c.height = Math.floor(vp.height);
          c.style.width = Math.floor(vp.width / dpr) + 'px';
          c.style.height = Math.floor(vp.height / dpr) + 'px';
          c.setAttribute('aria-label', `${title}, page ${pg.pageNumber}`);
          c.setAttribute('role', 'img');
          await pg.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
          if (cancelled) return;
          canvases.push(c);
        }
        box.replaceChildren(...canvases);
        setError('');
      } catch (e) {
        if (!cancelled) {
          console.error(e);
          setError('Could not show the book here. Use “Open PDF” instead.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, page, width, full, two, title]);

  const go = (delta: number) => {
    if (!total) return;
    const p = Math.max(1, Math.min(total, page + delta * (two ? 2 : 1)));
    if (p === page) return;
    setPage(p);
    remember(rememberKey, p === start ? null : p);
  };
  const toggleFull = () => (document.fullscreenElement ? void document.exitFullscreen() : void card.current?.requestFullscreen?.().catch(() => {}));

  // ← → (or Page Up / Down) turn pages, F for full screen (not while typing)
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const t = (e.target instanceof HTMLElement ? e.target : document.body) as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || document.querySelector('dialog[open]')) return;
    const delta = e.key === 'ArrowRight' || e.key === 'PageDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'PageUp' ? -1 : 0;
    if (delta) {
      e.preventDefault();
      go(delta);
    } else if (e.key === 'f' || e.key === 'F') toggleFull();
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e);
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, []);

  return (
    <section ref={card} className={'card bookviewer' + (full ? ' full' : '')} aria-label={`${title}: the book`}>
      <div className="bv-bar">
        <b className="bv-title">{title}</b>
        <div className="bv-turn" role="group" aria-label="Turn pages">
          <button className="btn sm" onClick={() => go(-1)} disabled={page <= 1} aria-label="Previous page">
            ‹
          </button>
          <span className="bv-page" aria-live="polite">
            {total ? `Page ${shown > 1 ? `${page}–${page + shown - 1}` : page} of ${total}` : 'Loading…'}
          </span>
          <button className="btn sm" onClick={() => go(1)} disabled={!total || page + shown - 1 >= total} aria-label="Next page">
            ›
          </button>
        </div>
        {page !== start && (
          <button className="btn sm" onClick={() => (setPage(start), remember(rememberKey, null))}>
            Back to page {start}
          </button>
        )}
        <button className="btn sm" onClick={toggleFull}>
          {full ? 'Exit full screen' : 'Full screen'}
        </button>
        <a className="btn sm" href={`${url}#page=${page}`} target="_blank" rel="noreferrer">
          Open PDF ↗
        </a>
      </div>
      {error && <p className="error small">{error}</p>}
      <div className="bv-pages" ref={pagesBox} />
      <p className="muted small bv-keys">
        <kbd>←</kbd> <kbd>→</kbd> turn pages · <kbd>F</kbd> full screen
      </p>
    </section>
  );
}
