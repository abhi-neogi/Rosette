// A bar number to type: shows the bar's printed number, and takes effect on Enter or when you leave it (not on
// every keystroke, so typing "16" doesn't jump to bar 1 on the way). Arrow keys step a bar.

import type { Measure } from '@rosette/core';
import { useEffect, useState } from 'react';

/** The bar index for a typed bar number: its printed number first ("12a", a pickup "0"), else its position. */
export function barIndexOf(ms: Measure[], text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const exact = ms.findIndex((m) => m.number === t);
  if (exact >= 0) return exact;
  const n = parseInt(t, 10);
  if (!Number.isFinite(n)) return null;
  const byNumber = ms.findIndex((m) => parseInt(m.number, 10) === n);
  return byNumber >= 0 ? byNumber : Math.max(0, Math.min(ms.length - 1, n - 1));
}

interface Props {
  ms: Measure[];
  /** the bar index shown */
  value: number;
  min?: number;
  max?: number;
  label: string;
  disabled?: boolean;
  className?: string;
  onCommit(idx: number): void;
}

export default function BarInput({ ms, value, min = 0, max = ms.length - 1, label, disabled, className, onCommit }: Props) {
  const shown = ms[value]?.number ?? String(value + 1);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = (raw = text) => {
    const i = barIndexOf(ms, raw);
    if (i == null) return setText(shown);
    const c = Math.max(min, Math.min(max, i));
    setText(ms[c].number);
    if (c !== value) onCommit(c);
  };
  return (
    <input
      className={'barinput ' + (className ?? '')}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={text}
      size={Math.max(2, shown.length)}
      aria-label={label}
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      // disabling a focused input blurs it (Chrome): that isn't the person choosing a bar
      onBlur={(e) => (e.currentTarget.disabled ? setText(shown) : commit(e.currentTarget.value))}
      onFocus={(e) => e.target.select()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit(e.currentTarget.value);
        } else if (e.key === 'Escape') setText(shown);
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const c = Math.max(min, Math.min(max, value + (e.key === 'ArrowUp' ? 1 : -1)));
          if (c !== value) onCommit(c);
        }
      }}
    />
  );
}
