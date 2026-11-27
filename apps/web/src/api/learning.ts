// The learning log: time spent learning a piece, noted by hand. Kept apart from the practice log (it isn't
// counted in practice time, goals, streaks or graphs).

import { api, apiVoid } from './client';

export interface LearningEntry {
  id: string;
  /** the local day, "2026-11-24" */
  day: string;
  minutes: number;
  title: string;
  pieceId: string | null;
  note: string;
  createdAt: number;
}
export type LearningIn = Pick<LearningEntry, 'day' | 'minutes' | 'title' | 'pieceId' | 'note'>;

const json = (method: string, body: unknown) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const url = (id: string) => `/api/learning/${encodeURIComponent(id)}`;

/** Newest day first. */
export const listLearning = () => api<LearningEntry[]>('/api/learning');
export const addLearning = (e: LearningIn) => api<LearningEntry>('/api/learning', json('POST', e));
export const changeLearning = (id: string, e: Partial<LearningIn>) => api<LearningEntry>(url(id), json('PATCH', e));
export const removeLearning = (id: string) => apiVoid(url(id), { method: 'DELETE' });
