import type { YouTubeVideo } from '@rosette/core';

import { api, apiBytes, apiVoid, ApiError } from './client';

export interface Piece {
  id: string;
  title: string;
  composer: string;
  status: 'reading' | 'ready' | 'failed';
  error: string | null;
  originalName: string;
  fromOmr: boolean;
  movements: number;
  readings: number;
  createdAt: number;
  openedAt: number | null;
  parts: number | null;
  bars: number | null;
  /** where it came from: a book's pages, IMSLP, the original app */
  source: { book?: { name: string; pages?: string }; photos?: number; importedFrom?: string; id?: string; work?: string; page?: string; license?: string } | null;
  /** YouTube performances, with their sync taps */
  videos: YouTubeVideo[];
  rereading: boolean;
  canReread: boolean;
  existing: boolean;
  /** the library list it is in (null: none) */
  listId: string | null;
}

export const ACCEPT = '.pdf,.png,.jpg,.jpeg,.tif,.tiff,.bmp,.webp,.heic,.heif,image/*,.mxl,.musicxml,.xml';

/** `photos`: how many photographed pages were joined into this PDF (the server words its advice for photos) */
export async function uploadPiece(file: File, photos = 0): Promise<Piece> {
  const body = new FormData();
  body.append('file', file);
  if (photos) body.append('photos', String(photos));
  return api<Piece>('/api/pieces', { method: 'POST', body });
}

export const listPieces = () => api<Piece[]>('/api/pieces');
export const getPiece = (id: string) => api<Piece>(`/api/pieces/${encodeURIComponent(id)}`);
export const updatePiece = (
  id: string,
  body: { title?: string; composer?: string; opened?: boolean; parts?: number; bars?: number; listId?: string | null },
) =>
  api<Piece>(`/api/pieces/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

/** The piece's score and, for a PDF, its other readings (bytes; MusicXML or compressed .mxl). */
export async function getScoreFiles(p: Piece): Promise<{ score: ArrayBuffer; readings: ArrayBuffer[] }> {
  const id = encodeURIComponent(p.id);
  const [score, ...readings] = await Promise.all([
    apiBytes(`/api/pieces/${id}/score`),
    ...Array.from({ length: p.readings }, (_, n) => apiBytes(`/api/pieces/${id}/readings/${n}`)),
  ]);
  return { score, readings };
}

export { ApiError };

export interface PieceEdits {
  choices: unknown[] | null;
  choicesAt: number | null;
  settings: Record<string, unknown> | null;
}
export const getEdits = (id: string) => api<PieceEdits>(`/api/pieces/${encodeURIComponent(id)}/edits`);
/** keepalive: the save still goes through if the page is closing */
export const saveEdits = (id: string, body: Partial<PieceEdits>, keepalive = false) =>
  api<PieceEdits>(`/api/pieces/${encodeURIComponent(id)}/edits`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    keepalive,
  });

const post = (path: string) => api<Piece>(path, { method: 'POST' });
export const removePiece = (id: string) => apiVoid(`/api/pieces/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const restorePiece = (id: string) => post(`/api/pieces/${encodeURIComponent(id)}/restore`);
export const rereadPiece = (id: string) => post(`/api/pieces/${encodeURIComponent(id)}/reread`);

export const putVideos = (id: string, videos: YouTubeVideo[]) =>
  api<Piece>(`/api/pieces/${encodeURIComponent(id)}/videos`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(videos) });

/** One piece cut out of a book (Split a book): read in the background like any PDF. */
export function uploadFromBook(pdf: Blob, fileName: string, meta: { title: string; composer: string; book: string; pages: string; listId?: string }) {
  const body = new FormData();
  body.append('file', pdf, fileName);
  for (const [k, v] of Object.entries(meta)) if (v != null) body.append(k, v);
  return api<Piece>('/api/pieces/from-book', { method: 'POST', body });
}
