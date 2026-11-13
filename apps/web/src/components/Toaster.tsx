// Short messages at the bottom of the screen, optionally with one action ("Undo"). Call toast() from anywhere;
// <Toaster/> (in App) shows the latest one.

import { useEffect, useSyncExternalStore } from 'react';

import './Toaster.css';

interface Toast {
  id: number;
  text: string;
  action?: { label: string; run(): void };
}

let current: Toast | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

export function toast(text: string, action?: Toast['action']) {
  if (!text) return;
  current = { id: Date.now() + Math.random(), text, action };
  emit();
}
export function dismissToast() {
  current = null;
  emit();
}

export default function Toaster() {
  const t = useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => current,
  );
  useEffect(() => {
    if (!t) return;
    const timer = setTimeout(() => current?.id === t.id && dismissToast(), t.action ? 6000 : 3200);
    return () => clearTimeout(timer);
  }, [t]);
  if (!t) return null;
  return (
    <div className="toast" role="status" key={t.id}>
      <span>{t.text}</span>
      {t.action && (
        <button
          onClick={() => {
            t.action!.run();
            dismissToast();
          }}
        >
          {t.action.label}
        </button>
      )}
    </div>
  );
}
