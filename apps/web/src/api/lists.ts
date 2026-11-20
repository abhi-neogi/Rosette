// Lists of pieces: the library's groups (a book split into pieces, a recital programme...). A piece is in at most
// one list; it is moved with updatePiece(id, { listId }).

import { api, apiVoid } from './client';

export interface PieceGroup {
  id: string;
  name: string;
  position: number;
  createdAt: number;
}

const json = (method: string, body: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const listGroups = () => api<PieceGroup[]>('/api/lists');
/** The same name again gives the list already there. */
export const createGroup = (name: string) => api<PieceGroup>('/api/lists', json('POST', { name }));
export const renameGroup = (id: string, name: string) => api<PieceGroup>(`/api/lists/${encodeURIComponent(id)}`, json('PATCH', { name }));
export const orderGroups = (ids: string[]) => api<PieceGroup[]>('/api/lists/order', json('PUT', ids));
/** Its pieces stay in the library, outside any list. */
export const removeGroup = (id: string) => apiVoid(`/api/lists/${encodeURIComponent(id)}`, { method: 'DELETE' });
