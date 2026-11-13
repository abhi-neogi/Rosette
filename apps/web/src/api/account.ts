// Your account: signing in and out, the profile, and (for admins) everyone's accounts.

import { useQuery } from '@tanstack/react-query';

import { ApiError, api, apiVoid } from './client';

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
export const LEVELS = ['Beginner', 'Intermediate', 'Advanced', 'Professional'];

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Who is signed in, or null. */
export async function getMe(): Promise<Me | null> {
  try {
    return await api<Me>('/api/me');
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}
/** Who is signed in (null: nobody), cached for the page's life and refreshed when a request says signed out. */
export const useMe = () => useQuery({ queryKey: ['me'], queryFn: getMe, staleTime: Infinity, retry: false });

export const getAuthOptions = () => api<{ google: boolean; signup: boolean }>('/api/auth/options');
export const login = (username: string, password: string) => api<Me>('/api/auth/login', json('POST', { username, password }));
export const register = (b: { username: string; email: string; password: string; name: string }) => api<Me>('/api/auth/register', json('POST', b));
export const logout = () => apiVoid('/api/auth/logout', { method: 'POST' });
export const updateMe = (b: { name?: string; email?: string; profile?: Profile }) => api<Me>('/api/me', json('PATCH', b));
export const changePassword = (current: string, next: string) => api<Me>('/api/me/password', json('POST', { current, new: next }));
export const unlinkGoogle = () => api<Me>('/api/me/unlink-google', { method: 'POST' });
const BASE = import.meta.env.VITE_API_URL ?? '';
export const googleUrl = (mode: 'login' | 'link', next = '/') => `${BASE}/api/auth/google/start?mode=${mode}&next=${encodeURIComponent(next)}`;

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
