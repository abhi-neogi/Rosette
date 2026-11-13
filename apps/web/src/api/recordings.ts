import { useQuery } from '@tanstack/react-query';

import { api, apiVoid } from './client';

/** A saved take and how it was rated. */
export interface Recording {
  id: string;
  pieceId: string | null;
  title: string;
  composer: string;
  part: string;
  name: string;
  mode: 'metronome' | 'free';
  bpm: number | null;
  bars: string;
  barFrom: string;
  barTo: string;
  scores: { overall: number; notes: number | null; timing: number | null; tone: number | null; label: string } | null;
  metrics: Record<string, number | null>;
  barLevels: [string, 'good' | 'fair' | 'poor'][];
  pointers: { title: string; text: string; sev: number }[];
  duration: number | null;
  size: number;
  created: number;
}
export type RecordingMeta = Omit<Recording, 'id' | 'size' | 'created'>;

const BASE = import.meta.env.VITE_API_URL ?? '';
const one = (id: string) => `/api/recordings/${encodeURIComponent(id)}`;
export const recordingAudioUrl = (id: string) => `${BASE}${one(id)}/audio`;

export const listRecordings = (pieceId?: string) => api<Recording[]>('/api/recordings' + (pieceId ? '?piece=' + encodeURIComponent(pieceId) : ''));
export function saveRecording(wav: Blob, meta: RecordingMeta) {
  const body = new FormData();
  body.append('file', wav, 'take.wav');
  body.append('meta', JSON.stringify(meta));
  return api<Recording>('/api/recordings', { method: 'POST', body });
}
export const renameRecording = (id: string, name: string) =>
  api<Recording>(one(id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
export const removeRecording = (id: string) => apiVoid(one(id), { method: 'DELETE' });
export const restoreRecording = (id: string) => api<Recording>(one(id) + '/restore', { method: 'POST' });

export interface Me {
  id: string;
  name: string;
  role: string;
  /** special features on this account (e.g. "rate_pieces") */
  features: string[];
}
export const getMe = () => api<Me>('/api/me');
/** Who is signed in and what they may use (cached for the page's life). */
export const useMe = () => useQuery({ queryKey: ['me'], queryFn: getMe, staleTime: Infinity });
