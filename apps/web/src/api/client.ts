// Talking to the Rosette API. Every request goes through here, so error handling (and, later,
// the login token the phone apps will send) lives in one place.

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// The API's address. Empty = same origin (Vite forwards /api in development). The phone apps will set it.
const BASE = import.meta.env.VITE_API_URL ?? '';

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(BASE + path, init);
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
  return (await r.json()) as T;
}

export async function apiBytes(path: string): Promise<ArrayBuffer> {
  const r = await fetch(BASE + path);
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
