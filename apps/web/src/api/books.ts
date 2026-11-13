import type { CustomExercise } from '@rosette/core';

import { api, apiVoid, mediaUrl } from './client';

export interface Book {
  id: string;
  title: string;
  short: string;
  pages: number | null;
  /** a built-in exercise list (segovia, grades, giuliani) */
  template: string | null;
  exercises: CustomExercise[];
  size: number;
  createdAt: number;
  /** copied from this shared book */
  sharedFrom?: string | null;
  /** shared with everyone as this shared book (an admin's book) */
  sharedAs?: string | null;
}

/** A book an admin shared with everyone. */
export interface SharedBook {
  id: string;
  title: string;
  short: string;
  pages: number | null;
  template: string | null;
  exercises: CustomExercise[];
  size: number;
  sharedAt: number;
  /** who shared it (admins only) */
  sharedBy: string | null;
}

export const bookFileUrl = (id: string) => mediaUrl(`/api/books/${encodeURIComponent(id)}/file`);
export const listBooks = () => api<Book[]>('/api/books');

export function uploadBook(file: File, meta: { title?: string; short?: string; pages?: number | null }) {
  const body = new FormData();
  body.append('file', file);
  if (meta.title) body.append('title', meta.title);
  if (meta.short) body.append('short', meta.short);
  if (meta.pages) body.append('pages', String(meta.pages));
  return api<Book>('/api/books', { method: 'POST', body });
}
export const updateBook = (id: string, body: Partial<Pick<Book, 'title' | 'short' | 'pages' | 'exercises'>>) =>
  api<Book>(`/api/books/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
export const removeBook = (id: string) => apiVoid(`/api/books/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const restoreBook = (id: string) => api<Book>(`/api/books/${encodeURIComponent(id)}/restore`, { method: 'POST' });

export const listSharedBooks = () => api<SharedBook[]>('/api/shared-books');
export const sharedBookFileUrl = (id: string) => mediaUrl(`/api/shared-books/${encodeURIComponent(id)}/file`);
export const importSharedBook = (id: string) => api<Book>(`/api/shared-books/${encodeURIComponent(id)}/import`, { method: 'POST' });
export const shareBook = (id: string) =>
  api<SharedBook>(`/api/books/${encodeURIComponent(id)}/share`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
export const unshareBook = (id: string) => apiVoid(`/api/shared-books/${encodeURIComponent(id)}`, { method: 'DELETE' });
