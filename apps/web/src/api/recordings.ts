import { api, apiVoid, mediaUrl } from './client';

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
  /** learning mode: each pass's overall score (null: not rated) */
  passes?: (number | null)[];
  size: number;
  created: number;
  /** how it's stored: Opus (96 kbps, since compression) or WAV (earlier, and imported) */
  format: 'opus' | 'wav';
}
export type RecordingMeta = Omit<Recording, 'id' | 'size' | 'created' | 'format'>;

const one = (id: string) => `/api/recordings/${encodeURIComponent(id)}`;
export const recordingAudioUrl = (id: string) => mediaUrl(one(id) + '/audio');

export const listRecordings = (pieceId?: string) => api<Recording[]>('/api/recordings' + (pieceId ? '?piece=' + encodeURIComponent(pieceId) : ''));
/** Save a take: Opus in WebM (compressed in the browser) or WAV. */
export function saveRecording(audio: Blob, meta: RecordingMeta) {
  const body = new FormData();
  body.append('file', audio, audio.type === 'audio/webm' ? 'take.webm' : 'take.wav');
  body.append('meta', JSON.stringify(meta));
  return api<Recording>('/api/recordings', { method: 'POST', body });
}
export const renameRecording = (id: string, name: string) =>
  api<Recording>(one(id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
export const removeRecording = (id: string) => apiVoid(one(id), { method: 'DELETE' });
export const restoreRecording = (id: string) => api<Recording>(one(id) + '/restore', { method: 'POST' });

export { useMe, type Me } from './account';
