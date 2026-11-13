import type { CustomExercise } from '@rosette/core';

import { api, apiVoid } from './client';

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
}

const BASE = import.meta.env.VITE_API_URL ?? '';
export const bookFileUrl = (id: string) => `${BASE}/api/books/${encodeURIComponent(id)}/file`;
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
