// The practice log on the server, with a safety net: a session that can't be saved (offline, server down)
// waits in this browser and is sent the next time the log is loaded. Sessions have ids made here, so sending
// one twice just saves it again.
//
// Waiting sessions are labelled with the account that practised, so on a shared computer they only ever go into
// that person's log.

import type { PracticeSession } from '@rosette/core';

import { api, apiBase, apiVoid, isApp, withAuth } from './client';

const QUEUE = 'rosette:practice-queue';

type Waiting = PracticeSession & { owner?: string };
let owner = '';
/** Who is signed in (set by the app): waiting sessions are theirs. */
export function setPracticeOwner(id: string) {
  owner = id;
}

function readAll(): Waiting[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE) || '[]');
  } catch {
    return [];
  }
}
/** Only this account's waiting sessions (unlabelled ones are from before accounts: the admin's, id "local"). */
const mine = (s: Waiting) => (s.owner ?? 'local') === owner;
function readQueue(): PracticeSession[] {
  return readAll()
    .filter(mine)
    .map(({ owner: _o, ...s }) => s); // eslint-disable-line @typescript-eslint/no-unused-vars
}
function writeQueue(q: PracticeSession[]) {
  const all = [...readAll().filter((s) => !mine(s)), ...q.map((s) => ({ ...s, owner }))];
  try {
    if (all.length) localStorage.setItem(QUEUE, JSON.stringify(all));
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

/** For a page that's closing: a beacon outlives the page (fetch might be cancelled). The apps can't put their
 * token on a beacon, so they use a keepalive request (which also outlives the page). */
export function beaconSession(s: PracticeSession) {
  if (isApp) {
    enqueue(s); // sent again next time unless this gets through
    void fetch(apiBase() + url(s.id), withAuth({ method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) }))
      .then((r) => r.ok && writeQueue(readQueue().filter((x) => x.id !== s.id)))
      .catch(() => {});
    return;
  }
  const ok = navigator.sendBeacon?.(apiBase() + url(s.id), new Blob([JSON.stringify(s)], { type: 'application/json' }));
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
