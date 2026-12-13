// Theme lab (admins only, for now): try other colour families and font pairings over the real app.
//
// A colour family keeps the current palette's shape. Every colour token is turned around the OKLCH hue
// wheel by the same amount, so each one keeps its lightness and colourfulness: the soft backgrounds stay
// soft, the accent stays as strong against the page, and the calendar keeps its light-to-dark steps.
// The base values are read from the :root rules in global.css, so this follows that file when it changes.

export type Neutrals = 'warm' | 'follow' | 'grey';
export type Mode = 'system' | 'light' | 'dark';

export interface LabState {
  hue: number | null; // the accent's OKLCH hue; null = as it is now
  vivid: number; // accent colourfulness, 1 = as now
  neutrals: Neutrals;
  mode: Mode;
  body: string;
  display: string;
  mono: string;
}

export const DEFAULT: LabState = {
  hue: null,
  vivid: 1,
  neutrals: 'warm',
  mode: 'system',
  body: 'Source Sans 3',
  display: 'Cormorant Garamond',
  mono: 'IBM Plex Mono',
};

export const FAMILIES: { name: string; hue: number | null }[] = [
  { name: 'Brick (now)', hue: null },
  { name: 'Terracotta', hue: 42 },
  { name: 'Rose', hue: 5 },
  { name: 'Plum', hue: 335 },
  { name: 'Violet', hue: 300 },
  { name: 'Indigo', hue: 275 },
  { name: 'Ocean', hue: 245 },
  { name: 'Teal', hue: 195 },
  { name: 'Forest', hue: 150 },
  { name: 'Olive', hue: 115 },
  { name: 'Ochre', hue: 78 },
];

// The tokens each group covers. good / fair / bad (and their paper versions) mean something, so they stay.
const ACCENT = [
  '--accent',
  '--accent-ink',
  '--accent-soft',
  '--paper-accent',
  '--paper-accent-soft',
  '--paper-accent-ink',
  '--heat0',
  '--heat1',
  '--heat2',
  '--heat3',
  '--heat4',
];
const NEUTRAL = [
  '--bg',
  '--surface',
  '--ink',
  '--muted',
  '--line',
  '--paper',
  '--paper-ink',
  '--paper-muted',
  '--paper-faint',
  '--paper-line',
  '--on-rate',
];

// ---- fonts ----

interface Font {
  name: string;
  css: string;
  load?: () => Promise<unknown>;
}
const BODY_FALLBACK = "system-ui, -apple-system, 'Segoe UI', sans-serif";
const DISPLAY_FALLBACK = 'Georgia, serif';
const MONO_FALLBACK = 'ui-monospace, monospace';

export const BODY: Font[] = [
  { name: 'Source Sans 3', css: "'Source Sans 3 Variable'" },
  {
    name: 'IBM Plex Sans',
    css: "'IBM Plex Sans'",
    load: () =>
      Promise.all([
        import('@fontsource/ibm-plex-sans/400.css'),
        import('@fontsource/ibm-plex-sans/500.css'),
        import('@fontsource/ibm-plex-sans/600.css'),
      ]),
  },
  { name: 'Inter', css: "'Inter Variable'", load: () => import('@fontsource-variable/inter/index.css') },
  { name: 'Work Sans', css: "'Work Sans Variable'", load: () => import('@fontsource-variable/work-sans/index.css') },
  { name: 'DM Sans', css: "'DM Sans Variable'", load: () => import('@fontsource-variable/dm-sans/index.css') },
  { name: 'Manrope', css: "'Manrope Variable'", load: () => import('@fontsource-variable/manrope/index.css') },
  {
    name: 'Nunito Sans',
    css: "'Nunito Sans Variable'",
    load: () => import('@fontsource-variable/nunito-sans/index.css'),
  },
  { name: 'Figtree', css: "'Figtree Variable'", load: () => import('@fontsource-variable/figtree/index.css') },
  { name: 'Outfit', css: "'Outfit Variable'", load: () => import('@fontsource-variable/outfit/index.css') },
];

export const DISPLAY: Font[] = [
  { name: 'Cormorant Garamond', css: "'Cormorant Garamond Variable'" },
  {
    name: 'Bodoni Moda',
    css: "'Bodoni Moda'",
    load: () =>
      Promise.all([
        import('@fontsource/bodoni-moda/500.css'),
        import('@fontsource/bodoni-moda/600.css'),
        import('@fontsource/bodoni-moda/700.css'),
      ]),
  },
  {
    name: 'Playfair Display',
    css: "'Playfair Display Variable'",
    load: () =>
      Promise.all([
        import('@fontsource-variable/playfair-display/index.css'),
        import('@fontsource-variable/playfair-display/wght-italic.css'),
      ]),
  },
  {
    name: 'Fraunces',
    css: "'Fraunces Variable'",
    load: () =>
      Promise.all([
        import('@fontsource-variable/fraunces/index.css'),
        import('@fontsource-variable/fraunces/wght-italic.css'),
      ]),
  },
  {
    name: 'DM Serif Display',
    css: "'DM Serif Display'",
    load: () =>
      Promise.all([
        import('@fontsource/dm-serif-display/400.css'),
        import('@fontsource/dm-serif-display/400-italic.css'),
      ]),
  },
  {
    name: 'Lora',
    css: "'Lora Variable'",
    load: () =>
      Promise.all([import('@fontsource-variable/lora/index.css'), import('@fontsource-variable/lora/wght-italic.css')]),
  },
  {
    name: 'EB Garamond',
    css: "'EB Garamond Variable'",
    load: () =>
      Promise.all([
        import('@fontsource-variable/eb-garamond/index.css'),
        import('@fontsource-variable/eb-garamond/wght-italic.css'),
      ]),
  },
  {
    name: 'Libre Baskerville',
    css: "'Libre Baskerville Variable'",
    load: () =>
      Promise.all([
        import('@fontsource-variable/libre-baskerville/index.css'),
        import('@fontsource-variable/libre-baskerville/wght-italic.css'),
      ]),
  },
  {
    name: 'Newsreader',
    css: "'Newsreader Variable'",
    load: () =>
      Promise.all([
        import('@fontsource-variable/newsreader/index.css'),
        import('@fontsource-variable/newsreader/wght-italic.css'),
      ]),
  },
];

export const MONO: Font[] = [
  { name: 'IBM Plex Mono', css: "'IBM Plex Mono'" },
  {
    name: 'JetBrains Mono',
    css: "'JetBrains Mono Variable'",
    load: () => import('@fontsource-variable/jetbrains-mono/index.css'),
  },
  {
    name: 'DM Mono',
    css: "'DM Mono'",
    load: () =>
      Promise.all([
        import('@fontsource/dm-mono/400.css'),
        import('@fontsource/dm-mono/500.css'),
        import('@fontsource/dm-mono/300.css'),
      ]),
  },
];

export const PAIRINGS: { name: string; body: string; display: string }[] = [
  { name: 'Source Sans + Cormorant (now)', body: 'Source Sans 3', display: 'Cormorant Garamond' },
  { name: 'Plex Sans + Bodoni Moda (before)', body: 'IBM Plex Sans', display: 'Bodoni Moda' },
  { name: 'Inter + Playfair Display', body: 'Inter', display: 'Playfair Display' },
  { name: 'Work Sans + Fraunces', body: 'Work Sans', display: 'Fraunces' },
  { name: 'DM Sans + DM Serif Display', body: 'DM Sans', display: 'DM Serif Display' },
  { name: 'Figtree + Newsreader', body: 'Figtree', display: 'Newsreader' },
  { name: 'Nunito Sans + Lora', body: 'Nunito Sans', display: 'Lora' },
  { name: 'Manrope + EB Garamond', body: 'Manrope', display: 'EB Garamond' },
  { name: 'Outfit + Libre Baskerville', body: 'Outfit', display: 'Libre Baskerville' },
];

const find = (list: Font[], name: string) => list.find((f) => f.name === name) ?? list[0];

// ---- colour maths (OKLab, after Björn Ottosson) ----

type RGB = [number, number, number];
type LCH = [number, number, number];

function hexToRgb(hex: string): RGB | null {
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB;
}
const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLin = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function rgbToLch([r0, g0, b0]: RGB): LCH {
  const [r, g, b] = [toLin(r0), toLin(g0), toLin(b0)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

function lchToLinear([L, C, H]: LCH): RGB {
  const A = C * Math.cos((H * Math.PI) / 180);
  const B = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (c: RGB) => c.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/** OKLCH to hex, giving up colourfulness (not lightness or hue) when the colour is beyond what a screen shows. */
function lchToHex([L, C, H]: LCH): string {
  let lin = lchToLinear([L, C, H]);
  if (!inGamut(lin)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(lchToLinear([L, mid, H]))) lo = mid;
      else hi = mid;
    }
    lin = lchToLinear([L, lo, H]);
  }
  return (
    '#' +
    lin
      .map((v) =>
        Math.round(Math.min(1, Math.max(0, fromLin(Math.min(1, Math.max(0, v))))) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

// ---- the base palette, read from global.css ----

type Tokens = Record<string, string>;
const STYLE_ID = 'theme-lab';

function readBase(): { light: Tokens; dark: Tokens } {
  const light: Tokens = {};
  const dark: Tokens = {};
  const take = (rule: CSSStyleRule, into: Tokens) => {
    for (const p of Array.from(rule.style)) if (p.startsWith('--')) into[p] = rule.style.getPropertyValue(p).trim();
  };
  for (const sheet of Array.from(document.styleSheets)) {
    if ((sheet.ownerNode as Element | null)?.id === STYLE_ID) continue;
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // another origin's sheet
    }
    for (const r of Array.from(rules)) {
      if (r instanceof CSSStyleRule && r.selectorText === ':root') take(r, light);
      else if (r instanceof CSSMediaRule && /prefers-color-scheme:\s*dark/.test(r.conditionText)) {
        for (const inner of Array.from(r.cssRules))
          if (inner instanceof CSSStyleRule && inner.selectorText === ':root') take(inner, dark);
      }
    }
  }
  return { light, dark: { ...light, ...dark } };
}

const chevron = (hex: string) =>
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 8'%3E%3Cpath d='M1 1.5l5 5 5-5' fill='none' stroke='%23${hex.slice(1)}' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`;

function recolour(base: Tokens, s: LabState, shift: number): Tokens {
  const out: Tokens = {};
  const turn = (name: string, chroma: (c: number) => number) => {
    const rgb = base[name] && hexToRgb(base[name]);
    if (!rgb) return;
    const [L, C, H] = rgbToLch(rgb);
    out[name] = lchToHex([L, chroma(C), (H + shift + 360) % 360]);
  };
  for (const n of ACCENT) turn(n, (c) => c * s.vivid);
  if (s.neutrals === 'follow') for (const n of NEUTRAL) turn(n, (c) => c);
  if (s.neutrals === 'grey') for (const n of NEUTRAL) turn(n, () => 0);
  const muted = out['--muted'] ?? base['--muted'];
  if (muted && hexToRgb(muted)) out['--chevron'] = chevron(muted);
  return out;
}

export function isDefault(s: LabState) {
  return (Object.keys(DEFAULT) as (keyof LabState)[]).every((k) => s[k] === DEFAULT[k]);
}

/** The tokens this state changes, for light and dark. */
export function tokensFor(s: LabState): { light: Tokens; dark: Tokens } {
  const base = readBase();
  const baseHue = hexToRgb(base.light['--accent'] ?? '') ? rgbToLch(hexToRgb(base.light['--accent'])!)[2] : 0;
  const shift = s.hue == null ? 0 : s.hue - baseHue;
  const colours = s.hue != null || s.vivid !== 1 || s.neutrals !== 'warm';
  const fonts: Tokens = {};
  if (s.body !== DEFAULT.body) fonts['--font-body'] = `${find(BODY, s.body).css}, ${BODY_FALLBACK}`;
  if (s.display !== DEFAULT.display) fonts['--font-display'] = `${find(DISPLAY, s.display).css}, ${DISPLAY_FALLBACK}`;
  if (s.mono !== DEFAULT.mono) fonts['--font-mono'] = `${find(MONO, s.mono).css}, ${MONO_FALLBACK}`;
  return {
    light: { ...(colours ? recolour(base.light, s, shift) : {}), ...fonts },
    dark: colours ? recolour(base.dark, s, shift) : {},
  };
}

/** The accent and its soft background in a family, for its swatch. */
export function swatch(hue: number | null): [string, string] {
  const base = readBase().light;
  const acc = base['--accent'];
  const soft = base['--accent-soft'];
  if (hue == null || !hexToRgb(acc) || !hexToRgb(soft)) return [acc, soft];
  const a = rgbToLch(hexToRgb(acc)!);
  const b = rgbToLch(hexToRgb(soft)!);
  return [lchToHex([a[0], a[1], hue]), lchToHex([b[0], b[1], (b[2] - a[2] + hue + 360) % 360])];
}

const block = (sel: string, t: Tokens, extra = '') =>
  `${sel} {\n${Object.entries(t)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n')}${extra}\n}`;

let generation = 0; // a newer apply or a clear wins over one still loading its fonts

/** Put a state on the page (or take the lab's styles off it when nothing is changed). */
export async function apply(s: LabState) {
  const mine = ++generation;
  await Promise.all(
    [find(BODY, s.body), find(DISPLAY, s.display), find(MONO, s.mono)].map((f) => f.load?.().catch(() => {})),
  );
  if (mine !== generation) return;
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (isDefault(s)) {
    el?.remove();
    return;
  }
  const { light, dark } = tokensFor(s);
  const base = readBase();
  // a forced mode needs that mode's whole palette, not only what the lab changed
  const full = (m: 'light' | 'dark') => ({ ...base[m], ...light, ...(m === 'dark' ? dark : {}) });
  const css =
    s.mode === 'system'
      ? `${block(':root:root', light)}\n@media (prefers-color-scheme: dark) {\n${block(':root:root', dark)}\n}`
      : block(':root:root', full(s.mode), `\n  color-scheme: ${s.mode};`);
  if (!el) {
    el = document.createElement('style');
    el.id = STYLE_ID;
    document.head.appendChild(el);
  } else document.head.appendChild(el); // keep it last, after any styles loaded since
  el.textContent = css;
}

/** Take the lab's look off the page. */
export function clear() {
  generation++;
  document.getElementById(STYLE_ID)?.remove();
}

/** What to paste into global.css to keep a state. */
export function cssToKeep(s: LabState) {
  const { light, dark } = tokensFor(s);
  const lines = [`/* Theme lab: ${describe(s)} */`, block(':root', light)];
  if (Object.keys(dark).length)
    lines.push(`@media (prefers-color-scheme: dark) {\n${block('  :root', dark).replace(/\n/g, '\n  ')}\n}`);
  return lines.join('\n');
}

export function describe(s: LabState) {
  const fam = FAMILIES.find((f) => f.hue === s.hue)?.name ?? `hue ${s.hue}`;
  const bits = [
    s.hue == null ? 'current colours' : fam,
    s.vivid !== 1 ? `vividness ${Math.round(s.vivid * 100)}%` : '',
    s.neutrals !== 'warm' ? `${s.neutrals} neutrals` : '',
    `${s.body} / ${s.display} / ${s.mono}`,
  ];
  return bits.filter(Boolean).join(', ');
}
