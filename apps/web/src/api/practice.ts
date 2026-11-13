// The practice log on the server, with a safety net: a session that can't be saved (offline, server down)
// waits in this browser and is sent the next time the log is loaded. Sessions have ids made here, so sending
// one twice just saves it again.
//
// (With accounts, waiting sessions will be labelled with their owner, as the original app did, so on a shared
// computer they only go into the right person's log.)

import type { PracticeSession } from '@rosette/core';

import { api, apiVoid } from './client';

const QUEUE = 'rosette:practice-queue';
const BASE = import.meta.env.VITE_API_URL ?? '';

function readQueue(): PracticeSession[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE) || '[]');
  } catch {
    return [];
  }
}
function writeQueue(q: PracticeSession[]) {
  try {
    if (q.length) localStorage.setItem(QUEUE, JSON.stringify(q));
    else localStorage.removeItem(QUEUE);
  } catch {
    /* storage unavailable: nothing more we can do */
  }
}
function enqueue(s: PracticeSession) {
  writeQueue([...readQueue().filter((x) => x.id !== s.id), s]);
}

const url = (id: string) => `/api/practice/sessions/${encodeURIComponent(id)}`;
const put = (s: PracticeSession) =>
  api<PracticeSession>(url(s.id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) });

/** Save a session; if it can't reach the server it's kept here for later. -> true if it reached the server */
export async function saveSession(s: PracticeSession): Promise<boolean> {
  try {
    await put(s);
    return true;
  } catch {
    enqueue(s);
    return false;
  }
}

/** For a page that's closing: a beacon outlives the page (fetch might be cancelled). */
export function beaconSession(s: PracticeSession) {
  const ok = navigator.sendBeacon?.(BASE + url(s.id), new Blob([JSON.stringify(s)], { type: 'application/json' }));
  if (!ok) enqueue(s);
}

/** The log (optionally from a day on), after sending anything that was waiting. */
export async function loadSessions(since?: string): Promise<{ sessions: PracticeSession[]; offline: boolean }> {
  const waiting = readQueue();
  const left: PracticeSession[] = [];
  for (const s of waiting) {
    try {
      await put(s);
    } catch {
      left.push(s);
    }
  }
  writeQueue(left);
  try {
    const sessions = await api<PracticeSession[]>('/api/practice/sessions' + (since ? `?since=${since}` : ''));
    return { sessions, offline: false };
  } catch {
    return { sessions: left, offline: true };
  }
}

export const deleteSession = (id: string) => apiVoid(url(id), { method: 'DELETE' });

export interface PracticeSettings {
  goalMin: number;
}
export const getPracticeSettings = () => api<PracticeSettings>('/api/practice/settings').catch(() => ({ goalMin: 30 }));
export const putPracticeSettings = (s: PracticeSettings) =>
  api<PracticeSettings>('/api/practice/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) });
