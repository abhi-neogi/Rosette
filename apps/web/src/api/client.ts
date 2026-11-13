// Talking to the Rosette API. Every request goes through here, so error handling and the phone apps' sign-in
// token live in one place.
//
// The web app is served by the API's own address and signs in with a cookie. The phone apps (Capacitor) run the
// same code from files inside the app, so they talk to a server elsewhere: its address is chosen on the sign-in
// page (or built in with VITE_API_URL), and they sign in with a token sent as `Authorization: Bearer`. Files
// opened by address (audio, PDFs) get a signed media key in the URL instead (?mk=), as players can't send headers.

import { Capacitor } from '@capacitor/core';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Running inside the iOS or Android app. */
export const isApp = Capacitor.isNativePlatform();

const SERVER = 'rosette:server',
  TOKEN = 'rosette:token',
  MEDIA = 'rosette:media-key';
const load = (k: string) => {
  try {
    return localStorage.getItem(k) ?? '';
  } catch {
    return '';
  }
};
const keep = (k: string, v: string) => {
  try {
    if (v) localStorage.setItem(k, v);
    else localStorage.removeItem(k);
  } catch {
    /* storage unavailable */
  }
};

/** The API's address. Empty = this site (Vite forwards /api in development). */
export function apiBase(): string {
  return (isApp && load(SERVER)) || import.meta.env.VITE_API_URL || '';
}
/** The apps: which server to use ("192.168.1.3:8787" -> "http://192.168.1.3:8787"). */
export function setServer(address: string) {
  let a = address.trim().replace(/\/+$/, '');
  if (a && !/^https?:\/\//i.test(a)) a = 'http://' + a;
  keep(SERVER, a);
}

let token = isApp ? load(TOKEN) : '';
let mediaKey = isApp ? load(MEDIA) : '';
/** The apps: keep what sign-in returned (empty strings sign out). */
export function setAppSession(s: { token?: string; mediaKey?: string }) {
  if (!isApp) return;
  if (s.token !== undefined) keep(TOKEN, (token = s.token));
  if (s.mediaKey !== undefined) keep(MEDIA, (mediaKey = s.mediaKey));
}

/** The request's headers, with the apps' token. */
export function withAuth(init?: RequestInit): RequestInit {
  if (!isApp) return { credentials: 'include', ...init };
  const headers = new Headers(init?.headers);
  headers.set('X-Rosette-Client', 'app');
  if (token) headers.set('Authorization', 'Bearer ' + token);
  return { ...init, credentials: 'omit', headers };
}

/** The address of a file to open directly (an <audio>, a PDF, a download link). */
export function mediaUrl(path: string): string {
  return apiBase() + path + (isApp && mediaKey ? (path.includes('?') ? '&' : '?') + 'mk=' + encodeURIComponent(mediaKey) : '');
}

/** Fires 'signed-out' when the server answers 401 (the session ended: signed out elsewhere, turned off...). */
export const authEvents = new EventTarget();
function signedOut() {
  setAppSession({ token: '', mediaKey: '' });
  authEvents.dispatchEvent(new Event('signed-out'));
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  if (isApp && !apiBase()) throw new ApiError('Enter the address of your Rosette server to start.', 0);
  let r: Response;
  try {
    r = await fetch(apiBase() + path, withAuth(init));
  } catch (e) {
    if (isApp) throw new ApiError(`Can’t reach the Rosette server at ${apiBase() || '(not set)'}. Is it running, and on the same Wi-Fi?`, 0);
    throw e;
  }
  if (r.status === 401) signedOut();
  if (!r.ok) {
    let message = `Something went wrong (${r.status})`;
    try {
      const j = await r.json();
      if (typeof j.detail === 'string') message = j.detail;
    } catch {
      /* not JSON */
    }
    throw new ApiError(message, r.status);
  }
  return r;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return (await (await request(path, init)).json()) as T;
}

/** A request with no answer to read (204 No Content). */
export async function apiVoid(path: string, init?: RequestInit): Promise<void> {
  await request(path, init);
}

export async function apiBytes(path: string): Promise<ArrayBuffer> {
  const r = await fetch(apiBase() + path, withAuth());
  if (r.status === 401) signedOut();
  if (!r.ok) throw new ApiError(`Could not download (${r.status})`, r.status);
  return r.arrayBuffer();
}

export interface Health {
  ok: boolean;
  version: string;
  database: boolean;
  storage: boolean;
  audiveris: boolean;
}

export const getHealth = () => api<Health>('/api/health');
