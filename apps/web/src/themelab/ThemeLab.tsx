// The theme lab's panel: admins only for now (App.tsx loads it, as its own chunk, only for an admin).

import { useEffect, useState } from 'react';

import {
  BODY,
  DEFAULT,
  DISPLAY,
  FAMILIES,
  MONO,
  PAIRINGS,
  apply,
  clear,
  cssToKeep,
  describe,
  swatch,
  type LabState,
  type Mode,
  type Neutrals,
} from './palette';
import './ThemeLab.css';

const STORE = 'rosette.themeLab2'; // 2: since Brick + Source Sans / Cormorant became the default

function load(): { state: LabState; open: boolean } {
  try {
    const j = JSON.parse(localStorage.getItem(STORE) || '{}');
    return { state: { ...DEFAULT, ...j.state }, open: !!j.open };
  } catch {
    return { state: DEFAULT, open: false };
  }
}

export default function ThemeLab() {
  const [{ state: initial, open: wasOpen }] = useState(load);
  const [s, setS] = useState<LabState>(initial);
  const [open, setOpen] = useState(wasOpen);
  const [copied, setCopied] = useState('');

  useEffect(() => {
    void apply(s);
    try {
      localStorage.setItem(STORE, JSON.stringify({ state: s, open }));
    } catch {
      /* not remembered; fine */
    }
  }, [s, open]);
  useEffect(() => clear, []); // signing out (or out of admin) takes the lab's look off

  const set = (p: Partial<LabState>) => setS((o) => ({ ...o, ...p }));
  const pairing = PAIRINGS.find((p) => p.body === s.body && p.display === s.display)?.name ?? '';

  const copy = async () => {
    const css = cssToKeep(s);
    try {
      await navigator.clipboard.writeText(css);
      setCopied('Copied. Paste it at the end of global.css (or send it to Claude).');
    } catch {
      console.log(css);
      setCopied('Could not copy; it is in the console.');
    }
  };

  if (!open)
    return (
      <button type="button" className="tl-fab" onClick={() => setOpen(true)} title="Theme lab (admins only)">
        Theme
      </button>
    );

  return (
    <aside className="tl-panel" aria-label="Theme lab">
      <header>
        <b>Theme lab</b> <span>admins only</span>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close">
          ×
        </button>
      </header>

      <h4>Colour family</h4>
      <div className="tl-swatches">
        {FAMILIES.map((f) => {
          const [a, soft] = swatch(f.hue);
          return (
            <button
              key={f.name}
              type="button"
              aria-pressed={s.hue === f.hue}
              onClick={() => set({ hue: f.hue })}
              title={f.name}
            >
              <i style={{ background: `linear-gradient(135deg, ${a} 55%, ${soft} 55%)` }} />
              <small>{f.name.replace(' (now)', '')}</small>
            </button>
          );
        })}
      </div>
      <label>
        Hue <output>{s.hue == null ? 'now' : `${s.hue}°`}</output>
        <input
          type="range"
          min={0}
          max={359}
          value={s.hue ?? 42}
          onChange={(e) => set({ hue: Number(e.target.value) })}
          className="tl-hue"
        />
      </label>
      <label>
        Vividness <output>{Math.round(s.vivid * 100)}%</output>
        <input
          type="range"
          min={50}
          max={150}
          step={5}
          value={Math.round(s.vivid * 100)}
          onChange={(e) => set({ vivid: Number(e.target.value) / 100 })}
        />
      </label>

      <h4>Backgrounds and text</h4>
      <div className="tl-seg">
        {(
          [
            ['warm', 'Warm (now)'],
            ['follow', 'Follow colour'],
            ['grey', 'Grey'],
          ] as [Neutrals, string][]
        ).map(([v, l]) => (
          <button key={v} type="button" aria-pressed={s.neutrals === v} onClick={() => set({ neutrals: v })}>
            {l}
          </button>
        ))}
      </div>

      <h4>Light or dark</h4>
      <div className="tl-seg">
        {(
          [
            ['system', 'Device'],
            ['light', 'Light'],
            ['dark', 'Dark'],
          ] as [Mode, string][]
        ).map(([v, l]) => (
          <button key={v} type="button" aria-pressed={s.mode === v} onClick={() => set({ mode: v })}>
            {l}
          </button>
        ))}
      </div>

      <h4>Fonts</h4>
      <label>
        Pairing
        <select
          value={pairing}
          onChange={(e) => {
            const p = PAIRINGS.find((x) => x.name === e.target.value);
            if (p) set({ body: p.body, display: p.display });
          }}
        >
          {!pairing && <option value="">Mixed</option>}
          {PAIRINGS.map((p) => (
            <option key={p.name}>{p.name}</option>
          ))}
        </select>
      </label>
      <label>
        Text
        <select value={s.body} onChange={(e) => set({ body: e.target.value })}>
          {BODY.map((f) => (
            <option key={f.name}>{f.name}</option>
          ))}
        </select>
      </label>
      <label>
        Headings
        <select value={s.display} onChange={(e) => set({ display: e.target.value })}>
          {DISPLAY.map((f) => (
            <option key={f.name}>{f.name}</option>
          ))}
        </select>
      </label>
      <label>
        Numbers
        <select value={s.mono} onChange={(e) => set({ mono: e.target.value })}>
          {MONO.map((f) => (
            <option key={f.name}>{f.name}</option>
          ))}
        </select>
      </label>
      <p className="tl-sample">
        <span style={{ fontFamily: 'var(--font-display)' }}>Recuerdos</span> · 0 2 3 · 80 BPM
      </p>

      <footer>
        <button type="button" onClick={() => setS(DEFAULT)}>
          Reset
        </button>
        <button type="button" onClick={copy}>
          Copy CSS
        </button>
      </footer>
      <p className="tl-note">{copied || describe(s)}</p>
    </aside>
  );
}
