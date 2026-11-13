import type { Score } from './types';

/**
 * The parts worth showing: those with notes, and only the guitar ones when the score says which they are.
 * Each gets a display name ("Guitar 2" when the score's names are generic or repeated). Changes `score.parts`.
 */
export function guitarParts(score: Score): Score {
  let parts = score.parts.filter((p) => p.notes.length);
  const gtr = parts.filter((p) => p.guessGuitar);
  if (gtr.length && gtr.length < parts.length) parts = gtr;
  const generic = (n: string) => !n || /^(voice|p\d+|part\s*\d*|staff|music|untitled)$/i.test(n);
  const names = parts.map((p) => p.name);
  parts.forEach((p, i) => {
    const dup = names.filter((n) => n === p.name).length > 1;
    p.display = generic(p.name) || dup ? (parts.length > 1 ? 'Guitar ' + (i + 1) : 'Guitar') : p.name;
  });
  score.parts = parts;
  return score;
}

/** Bars recognition doubted (⚠), minus bars the user has since added notes to. */
export const barsToCheck = (p: Score['parts'][number]) =>
  p.measures.filter((m) => m.suspect && !p.notes.some((n) => n.added && n.measure === m.index)).length;
