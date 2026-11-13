// pdf.js, loaded only when a book is shown (it's large). Documents are cached by URL for the page's life.

import type { PDFDocumentProxy } from 'pdfjs-dist';
import { isApp } from '../api/client';

let lib: Promise<typeof import('pdfjs-dist')> | null = null;
function pdfjs() {
  lib ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([m, worker]) => {
    m.GlobalWorkerOptions.workerSrc = worker.default;
    return m;
  });
  return lib;
}

const docs = new Map<string, Promise<PDFDocumentProxy>>();

/** A PDF from a URL (the browser sends the login cookie with it). */
export function loadPdf(url: string): Promise<PDFDocumentProxy> {
  let d = docs.get(url);
  if (!d) {
    // the apps' links carry a media key, not cookies (and cookies aren't allowed across origins)
    d = pdfjs().then((m) => m.getDocument({ url, withCredentials: !isApp }).promise);
    d.catch(() => docs.delete(url));
    docs.set(url, d);
  }
  return d;
}

export interface Bookmark {
  title: string;
  page: number;
  group: string;
}

/** A local PDF file's page count and bookmarks (outline), for turning bookmarks into exercises. */
export async function readPdfFile(file: File): Promise<{ pages: number; bookmarks: Bookmark[] }> {
  const m = await pdfjs();
  const doc = await m.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const out: Bookmark[] = [];
  type Node = { title: string; dest: string | unknown[] | null; items: Node[] };
  async function walk(nodes: Node[] | null, group: string | null, depth: number) {
    for (const n of nodes || []) {
      if (out.length >= 300) return;
      let page: number | null = null;
      try {
        const dest = typeof n.dest === 'string' ? await doc.getDestination(n.dest) : n.dest;
        const ref = dest?.[0] as Parameters<typeof doc.getPageIndex>[0] | number | undefined;
        if (ref != null) page = (typeof ref === 'number' ? ref : await doc.getPageIndex(ref)) + 1;
      } catch {
        /* a bookmark without a page */
      }
      const title = (n.title || '').trim();
      // leaves become exercises; a top-level bookmark with children names their section
      if (page && title && (!n.items?.length || depth > 0)) out.push({ title, page, group: group || 'Bookmarks' });
      if (n.items?.length && depth < 2) await walk(n.items, depth === 0 ? title : group, depth + 1);
    }
  }
  try {
    await walk((await doc.getOutline()) as Node[] | null, null, 0);
  } catch {
    /* no outline */
  }
  const pages = doc.numPages;
  void doc.destroy();
  return { pages, bookmarks: out };
}

/** Open a PDF from bytes (a book chosen on this device). */
export async function openPdfData(data: Uint8Array): Promise<PDFDocumentProxy> {
  const m = await pdfjs();
  return m.getDocument({ data }).promise;
}
