// Splitting a book of pieces: find where each piece starts, with its title and composer, from the text inside the
// PDF. Engraved books (made with notation software) have text: each piece starts with a big title near the top of a
// page and the composer at the top right; a "Contents" page may list composers and page numbers. Scanned books have
// no text; then the app falls back to the PDF's bookmarks, or the user marks the starts. Ported from the original
// app's book.html. Input is pdf.js text (str, position, size) per page; nothing here needs a browser.

export interface TextItem {
  s: string;
  x: number;
  x1: number;
  /** from the top of the page */
  y: number;
  size: number;
}
interface Line {
  y: number;
  size: number;
  items: TextItem[];
  text: string;
  x0: number;
  x1: number;
}
export interface PageText {
  n: number;
  W: number;
  H: number;
  lines: Line[];
  /** looks like a page of music (many short glyphs, few long sentences) */
  music: boolean;
  /** has any text at all */
  text: boolean;
}
export interface FoundPiece {
  start: number;
  /** last page (inclusive); null = up to the next piece */
  end: number | null;
  title: string;
  composer: string;
  sub: string;
  arranger: string;
}

// music fonts draw notes with letters like œ, so those don't count as letters
const LETTER = /[^\P{L}œŒ]/gu;
const letters = (t: string) => (t.match(LETTER) || []).length;
/** real words: some word of 3+ letters, and mostly letters (not "m i m i" fingering or "œ œ" notes) */
const wordy = (t: string) => letters(t) / Math.max(1, t.replace(/\s/g, '').length) >= 0.6 && t.split(/\s+/).some((w) => (w.match(LETTER) || []).length >= 3);
// tempo and playing marks that sit near titles but aren't names
const NOT_NAMES =
  /^((rit|rall|accel|cresc|dim|simile|nat|a tempo|tempo|d\.?c|d\.?s|fine|coda|harm|arm|pizz|gliss|rasg)\b|(allegr|andant|moderat|adagi|lento|larg|prest|vivac|grazios|solemn|dolce|cantabile|legato|maestos|tranquil|tempo di))/i;
// scanned books sometimes carry machine-read junk ("F;nfE"): don't trust that as a title
const plausible = (t: string) =>
  !/[;§|\\{}<>_=~^*@#$%]/.test(t) && t.split(/\s+/).some((w) => (w.match(LETTER) || []).length >= 3 && /[aeiouyáéíóúàèìòùâêîôûäëïöüåæø]/i.test(w));
const median = (a: number[]) => {
  const b = a.slice().sort((x, y) => x - y);
  return b.length ? b[b.length >> 1] : 0;
};
const fold = (t: string) =>
  (t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** A page's text items -> lines (small superscripts like the "o" in "No" join their line). */
export function readPage(n: number, W: number, H: number, raw: TextItem[]): PageText {
  const items = raw.filter((i) => i.s && i.s.trim());
  const short = items.filter((i) => i.s.trim().length <= 2).length,
    long = items.filter((i) => i.s.length > 25).length;
  items.sort((a, b) => a.y - b.y || a.x - b.x);
  const groups: { y: number; size: number; items: TextItem[] }[] = [];
  for (const it of items) {
    const L = groups.find((l) => Math.abs(l.y - it.y) <= Math.max(3, Math.min(l.size, it.size) * 0.45));
    if (L) {
      L.items.push(it);
      L.size = Math.max(L.size, it.size);
    } else groups.push({ y: it.y, size: it.size, items: [it] });
  }
  const lines: Line[] = groups.map((L) => {
    L.items.sort((a, b) => a.x - b.x);
    // the line's own text: leave out small fingering letters and markings at its height
    const main = L.items.filter((i) => i.size >= L.size * 0.86);
    let t = '',
      prev: TextItem | null = null;
    for (const it of main) {
      t += prev && it.x - prev.x1 > L.size * 0.18 && !/\s$/.test(t) ? ' ' + it.s : it.s;
      prev = it;
    }
    return {
      ...L,
      text: t.replace(/\s+/g, ' ').trim(),
      x0: main[0].x,
      x1: Math.max(...main.map((i) => i.x1)),
      y: Math.min(...L.items.filter((i) => i.size >= L.size * 0.8).map((i) => i.y)),
    };
  });
  return { n, W, H, lines, music: short >= 40 && long < 10, text: items.length > 0 };
}

/** The title (and subtitle, composer, arranger) at the top of a page, if a piece starts there. */
export function headingOf(pg: PageText) {
  const { W, H, lines } = pg;
  const body = median(lines.filter((l) => wordy(l.text)).map((l) => l.size)) || 11;
  const cands = lines.filter((l) => l.y < H * 0.22 && wordy(l.text) && plausible(l.text) && l.size >= Math.max(16, body * 1.4) && !/^\d+$/.test(l.text));
  if (!cands.length) return null;
  const T = cands.sort((a, b) => b.size - a.size || a.y - b.y)[0];
  const below = lines.filter((l) => l !== T && l.y > T.y && l.y < Math.max(H * 0.25, T.y + 80));
  const sub = below
    .filter((l) => l.size >= 12 && l.size < T.size * 0.85 && wordy(l.text) && !NOT_NAMES.test(l.text) && Math.abs((l.x0 + l.x1) / 2 - W / 2) < W * 0.2)
    .map((l) =>
      l.text
        .replace(/\bN\s*o?\s*(\d)/g, 'No. $1')
        .replace(/\(\s*(c\.\s*)?\d{3,4}\s*[-–]\s*\d{3,4}\s*\)/g, '')
        .trim(),
    )
    .filter(Boolean)
    .join(' · ');
  const composer: string[] = [];
  let arranger = '';
  for (const l of below.filter((l) => l.x0 > W * 0.55 && l.size >= 9.5 && l.size <= 13.5).sort((a, b) => a.y - b.y)) {
    const t = l.text;
    if (/^arr\.?\s/i.test(t)) {
      arranger = t.replace(/^arr\.?\s*/i, '');
      continue;
    }
    if (/^\(?\s*(c\.\s*)?\d{3,4}/.test(t) || !wordy(t) || !plausible(t) || NOT_NAMES.test(t)) continue;
    composer.push(t);
  }
  return { title: T.text, sub, composer: composer.join(' '), arranger };
}

/** A "Contents" page: entries of page number, title and composer. */
export function contentsOf(pg: PageText) {
  if (!pg.lines.some((l) => /contents|índice|indice|table des mati/i.test(l.text))) return [];
  const out: { y: number; page: number | null; title: string; composer: string }[] = [];
  for (const L of pg.lines) {
    const cols: { x: number; x1: number; t: string }[] = [];
    let cur: { x: number; x1: number; t: string } | null = null;
    for (const it of L.items) {
      if (cur && it.x - cur.x1 < 24) {
        cur.t += (it.x - cur.x1 > 2 ? ' ' : '') + it.s;
        cur.x1 = it.x1;
      } else {
        cur = { x: it.x, x1: it.x1, t: it.s };
        cols.push(cur);
      }
    }
    const num = cols.find((c) => /^\d{1,3}$/.test(c.t.trim()));
    const words = cols.filter((c) => c !== num && wordy(c.t));
    if (words.length) out.push({ y: L.y, page: num ? +num.t : null, title: words[0].t.trim(), composer: words[1] ? words[1].t.trim() : '' });
  }
  // a title and its page number or composer can sit on lines a point apart: merge those
  const merged: typeof out = [];
  for (const e of out) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(prev.y - e.y) <= 3) {
      prev.page = prev.page || e.page;
      prev.composer = prev.composer || e.composer || (e.title !== prev.title ? e.title : '');
    } else merged.push(e);
  }
  return merged.filter((e) => e.title && !/contents/i.test(e.title));
}

export type BookDetection =
  | { kind: 'scanned' } // no text in the book
  | { kind: 'none' } // text, but no headings
  | { kind: 'unsure'; pieces: FoundPiece[] } // few headings, or mostly non-music pages: check them
  | { kind: 'found'; pieces: FoundPiece[]; composers: number; skipped: number };

/** Find the pieces of a book from its pages' text. */
export function findPieces(pages: PageText[]): BookDetection {
  const N = pages.length;
  if (!pages.some((p) => p.text)) return { kind: 'scanned' };
  const toc = pages.flatMap(contentsOf);
  // printed page numbers -> offset to PDF pages, for the contents' page numbers
  const offs = pages
    .map((p) => {
      const L = p.lines.find((l) => l.y < p.H * 0.08 && /^\d{1,3}$/.test(l.text));
      return L ? p.n - +L.text : null;
    })
    .filter((v): v is number => v != null);
  const offset = offs.length ? median(offs) : null;
  const found: Omit<FoundPiece, 'end'>[] = [];
  for (const p of pages) {
    if (!p.music) continue;
    const h = headingOf(p);
    if (!h) continue;
    let composer = h.composer;
    if (!composer) {
      const e =
        toc.find((e) => offset != null && e.page != null && e.page + offset === p.n) ||
        toc.find((e) => fold(e.title) && (fold(h.title).startsWith(fold(e.title)) || fold(e.title).startsWith(fold(h.title))));
      if (e) composer = e.composer;
    }
    found.push({ start: p.n, title: h.title, sub: h.sub, composer, arranger: h.arranger });
  }
  if (!found.length) return { kind: 'none' };
  // each piece ends before the next, leaving out non-music pages at its end (tips, blank pages)
  const music = new Set(pages.filter((p) => p.music).map((p) => p.n));
  const pieces: FoundPiece[] = found.map((f, i) => {
    const next = i + 1 < found.length ? found[i + 1].start : N + 1;
    let end = next - 1;
    while (end > f.start && !music.has(end)) end--;
    return { ...f, end: end < next - 1 ? end : null };
  });
  const skipped = pages.filter((p) => !p.music).length;
  const composers = pieces.filter((p) => p.composer).length;
  if ((pieces.length < 3 && !composers) || skipped > N * 0.6) return { kind: 'unsure', pieces };
  return { kind: 'found', pieces, composers, skipped };
}

/** Each piece's last page: its own end, but never past the page before the next piece. Pieces sorted by start. */
export function pieceRanges<T extends { start: number; end: number | null }>(pieces: T[], pageCount: number): (T & { last: number })[] {
  const sorted = [...pieces].sort((a, b) => a.start - b.start);
  return sorted.map((p, i) => {
    const nextStart = i + 1 < sorted.length ? sorted[i + 1].start : pageCount + 1;
    return { ...p, last: Math.max(p.start, Math.min(p.end ?? nextStart - 1, nextStart - 1, pageCount)) };
  });
}
