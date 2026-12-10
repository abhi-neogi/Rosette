// A tempo to type. What you type stays as typed: a tempo in range takes effect at once, and anything else waits
// until Enter or leaving the box (then it is brought into range, or, if empty, goes back). Clamping every
// keystroke made editing impossible: deleting the 0 of 80 left 8, which jumped straight to 20.

import { useEffect, useState } from 'react';

interface Props {
  value: number;
  min?: number;
  max?: number;
  label: string;
  className?: string;
  onChange(bpm: number): void;
}

export default function BpmInput({ value, min = 20, max = 300, label, className, onChange }: Props) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const inRange = (n: number) => Number.isInteger(n) && n >= min && n <= max;
  const commit = () => {
    const n = Math.round(Number(text));
    if (!text.trim() || !Number.isFinite(n)) return setText(String(value));
    const c = Math.max(min, Math.min(max, n));
    setText(String(c));
    if (c !== value) onChange(c);
  };
  return (
    <input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={text}
      aria-label={label}
      className={className}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() && inRange(n) && n !== value) onChange(n);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        else if (e.key === 'Escape') setText(String(value));
      }}
    />
  );
}
