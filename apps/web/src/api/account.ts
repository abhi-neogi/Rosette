// Your account: signing in and out, the profile, and (for admins) everyone's accounts.

import { useQuery } from '@tanstack/react-query';

import { ApiError, api, apiBase, apiVoid, isApp, setAppSession } from './client';

export interface Profile {
  instrument?: string;
  level?: string;
  bio?: string;
  favourites?: string;
}
export interface Me {
  id: string;
  username: string;
  email: string;
  name: string;
  role: 'user' | 'admin';
  hasPassword: boolean;
  google: boolean;
  profile: Profile;
  /** special features on this account (e.g. "rate_pieces") */
  features: string[];
  grants: string[];
  plan: string | null;
  created: number;
  lastLogin: number | null;
  disabled: boolean;
}
/** What sign-in returns to the phone apps (kept by the client, not in the cache). */
interface Signed extends Me {
  token?: string;
  mediaKey?: string;
}
const signedIn = (m: Signed): Me => {
  setAppSession({ token: m.token, mediaKey: m.mediaKey });
  const me: Me & Partial<Signed> = { ...m };
  delete me.token;
  delete me.mediaKey;
  return me;
};
export const LEVELS = ['Beginner', 'Intermediate', 'Advanced', 'Professional'];

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Who is signed in, or null. */
export async function getMe(): Promise<Me | null> {
  try {
    return signedIn(await api<Signed>('/api/me'));
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}
/** Who is signed in (null: nobody), cached for the page's life and refreshed when a request says signed out. */
// (the apps check every few hours, which also renews their media key)
export const useMe = () =>
  useQuery({ queryKey: ['me'], queryFn: getMe, staleTime: isApp ? 4 * 3600_000 : Infinity, refetchInterval: isApp ? 4 * 3600_000 : false, retry: false });

export const getAuthOptions = () =>
  api<{ google: boolean; signup: boolean }>('/api/auth/options').then((o) => ({ ...o, google: o.google && googleOffered }));
export const login = (username: string, password: string) => api<Signed>('/api/auth/login', json('POST', { username, password })).then(signedIn);
export const register = (b: { username: string; email: string; password: string; name: string }) =>
  api<Signed>('/api/auth/register', json('POST', b)).then(signedIn);
export const logout = () => apiVoid('/api/auth/logout', { method: 'POST' }).finally(() => setAppSession({ token: '', mediaKey: '' }));
export const updateMe = (b: { name?: string; email?: string; profile?: Profile }) => api<Me>('/api/me', json('PATCH', b));
export const changePassword = (current: string, next: string) => api<Signed>('/api/me/password', json('POST', { current, new: next })).then(signedIn);
export const unlinkGoogle = () => api<Me>('/api/me/unlink-google', { method: 'POST' });
/** Google sign-in goes through the browser and back to the web app, so the phone apps don't offer it yet. */
export const googleOffered = !isApp;
export const googleUrl = (mode: 'login' | 'link', next = '/') => `${apiBase()}/api/auth/google/start?mode=${mode}&next=${encodeURIComponent(next)}`;

// ---------- admin ----------
export interface AdminUser extends Me {
  pieces: number;
  minutes: number;
  recordings: number;
}
export interface Feature {
  name: string;
  about: string;
  roles: string[];
}
export const listUsers = () => api<{ users: AdminUser[]; features: Record<string, Feature> }>('/api/admin/users');
export const adminUpdate = (id: string, b: { role?: string; disabled?: boolean; grants?: string[] }) =>
  api<Me>(`/api/admin/users/${encodeURIComponent(id)}`, json('PATCH', b));
export const adminResetPassword = (id: string) => api<{ password: string }>(`/api/admin/users/${encodeURIComponent(id)}/reset-password`, { method: 'POST' });
export const adminDelete = (id: string) => apiVoid(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** Only a path on this site (never //elsewhere or https://...). */
export const safeNext = (p: string | null) => (p && p.startsWith('/') && !p.startsWith('//') && !p.includes('\\') ? p : '/');
