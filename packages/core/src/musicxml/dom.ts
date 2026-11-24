// Small helpers for reading MusicXML with the DOM (direct children only, like the MusicXML schema).

export const kids = (el: Element | null | undefined, tag: string): Element[] =>
  el ? Array.from(el.children).filter((c) => c.tagName === tag) : [];

export const kid = (el: Element | null | undefined, tag: string): Element | null => kids(el, tag)[0] || null;

/** Text of the first child `tag`, trimmed, or `d` when there is none. */
export function txt<D extends string | null>(el: Element | null | undefined, tag: string, d: D): string | D {
  const k = kid(el, tag);
  return k ? (k.textContent || '').trim() : d;
}

/** Number in the first child `tag`, or `d` when there is none (or it isn't a number). */
export function num<D extends number | null>(el: Element | null | undefined, tag: string, d: D): number | D {
  const v = parseFloat(txt(el, tag, ''));
  return isNaN(v) ? d : v;
}

/** A count that must be above zero (divisions, beats, beat type), or `d` when it is missing or isn't: times are
 * divided by these, and recognition sometimes writes 0 (seen on photos), which would make every time in the piece NaN. */
export function positive(el: Element | null | undefined, tag: string, d: number): number {
  const v = num(el, tag, d);
  return Number.isFinite(v) && v > 0 ? v : d;
}
