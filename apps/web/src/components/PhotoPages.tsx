// The pages of a piece being added from photos: numbered in order, with more added at the end (one photo at a time
// as they are taken, or several at once), moved up or down, or taken out, then read together as one piece.
import { useEffect, useMemo, useRef } from 'react';

import './PhotoPages.css';

export interface PhotoPage {
  key: string;
  file: File;
}

interface Props {
  pages: PhotoPage[];
  onChange: (pages: PhotoPage[]) => void;
  onAddMore: () => void;
  title: string;
  onTitle: (t: string) => void;
  onRead: () => void;
  onCancel: () => void;
  busy: string | null;
}

export default function PhotoPages({ pages, onChange, onAddMore, title, onTitle, onRead, onCancel, busy }: Props) {
  // one preview per photo, made once and let go when the photo goes
  const urls = useRef(new Map<string, string>());
  const shown = useMemo(() => {
    const m = urls.current;
    for (const p of pages) if (!m.has(p.key)) m.set(p.key, URL.createObjectURL(p.file));
    for (const [k, u] of m)
      if (!pages.some((p) => p.key === k)) {
        URL.revokeObjectURL(u);
        m.delete(k);
      }
    return pages.map((p) => ({ ...p, url: m.get(p.key)! }));
  }, [pages]);
  useEffect(() => {
    const m = urls.current;
    return () => {
      m.forEach((u) => URL.revokeObjectURL(u));
      m.clear();
    };
  }, []);

  const move = (i: number, by: number) => {
    const next = [...pages];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  };
  const n = pages.length;

  return (
    <div className="photo-pages">
      <p className="small muted pp-help">
        Photos are read as one piece, page 1 first. Add each page as you take it, or several at once, and put them in
        order here.
      </p>
      <ol className="pp-list">
        {shown.map((p, i) => (
          <li key={p.key} className="pp-page">
            <img src={p.url} alt={`Page ${i + 1}: ${p.file.name}`} />
            <span className="pp-num" aria-hidden="true">
              {i + 1}
            </span>
            <div className="pp-tools">
              <button
                type="button"
                className="pp-tool"
                disabled={!!busy || i === 0}
                onClick={() => move(i, -1)}
                aria-label={`Move page ${i + 1} earlier`}
              >
                ‹
              </button>
              <button
                type="button"
                className="pp-tool"
                disabled={!!busy}
                onClick={() => onChange(pages.filter((q) => q.key !== p.key))}
                aria-label={`Take out page ${i + 1}`}
              >
                ×
              </button>
              <button
                type="button"
                className="pp-tool"
                disabled={!!busy || i === n - 1}
                onClick={() => move(i, 1)}
                aria-label={`Move page ${i + 1} later`}
              >
                ›
              </button>
            </div>
          </li>
        ))}
        <li>
          <button type="button" className="pp-add" disabled={!!busy} onClick={onAddMore}>
            <span aria-hidden="true">＋</span>
            Page {n + 1}
          </button>
        </li>
      </ol>
      <label className="pp-title">
        <span className="small muted">Title</span>
        <input
          value={title}
          onChange={(e) => onTitle(e.target.value)}
          placeholder="What is the piece called?"
          maxLength={200}
          disabled={!!busy}
        />
      </label>
      <div className="pp-actions">
        <button type="button" className="btn primary" disabled={!!busy || !n} onClick={onRead}>
          {busy ?? `Read ${n === 1 ? 'this page' : `these ${n} pages`}`}
        </button>
        <button type="button" className="btn" disabled={!!busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
