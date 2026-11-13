import { useState } from 'react';

/**
 * A setting remembered on this device (style, tempo...). Browser storage can be unavailable (private
 * browsing, blocked storage), so it falls back to the default without failing.
 */
export function usePref<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = (v: T) => {
    setValue(v);
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* not saved; fine */
    }
  };
  return [value, set];
}
