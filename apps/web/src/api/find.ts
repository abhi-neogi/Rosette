// Finding music: IMSLP (public-domain scores) and YouTube (performances).

import { api } from './client';
import type { Piece } from './pieces';

export interface Composer {
  id: string;
  name: string;
  works: number;
  guitar: boolean;
  /** found by allowing for misspelling */
  fuzzy: boolean;
}
export interface Work {
  id: string;
  title: string;
  composer: string;
  guitar: boolean;
}
export interface ScoreFile {
  id: string;
  name: string;
  kind: 'PDF' | 'MusicXML';
  size: number | null;
  description: string;
  edition: string;
  scan: string;
  license: string;
  section: string;
  tablature: boolean;
}
export interface WorkFiles {
  work: { id: string; title: string; composer: string; key: string | null; year: string | null; instrumentation: string | null; page: string };
  files: ScoreFile[];
  source: { id: string; name: string; terms: string };
  /** I accepted the source's disclaimer before */
  accepted: boolean;
}
export interface VideoInfo {
  id: string;
  title: string;
  channel: string;
  thumb: string;
  duration?: number | null;
}

const q = (params: Record<string, string>) => new URLSearchParams(params).toString();
export const findOptions = () => api<{ youtubeSearch: boolean }>('/api/find/options');
export const search = (title: string, artist: string, guitar: boolean) =>
  api<{ composers: Composer[]; composer: Composer | null; works: Work[] }>('/api/search?' + q({ title, artist, guitar: guitar ? '1' : '0' }));
export const composerWorks = (id: string, title: string, guitar: boolean) =>
  api<{ works: Work[] }>('/api/search/composer?' + q({ id, title, guitar: guitar ? '1' : '0' }));
export const workFiles = (id: string) => api<WorkFiles>('/api/search/work?' + q({ id }));
export const importScore = (work: string, file: string, accept: boolean) =>
  api<Piece>('/api/search/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'imslp', work, file, accept }) });
export const videoInfo = (url: string) => api<VideoInfo>('/api/youtube/info?' + q({ url }));
export const searchVideos = (text: string) => api<VideoInfo[]>('/api/youtube/search?' + q({ q: text }));
