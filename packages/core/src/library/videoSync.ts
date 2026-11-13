// Following a performance video with the score. The user taps at bar lines while the video plays; each tap is
// [score position (quarters), video time (seconds)]. Between taps the map is linear. A tap on an earlier bar
// than the one before it is a repeat (a jump back). Ported from the original app's Performances panel.

import type { Measure } from '../musicxml/types';

export type Tap = [q: number, t: number];

export interface YouTubeVideo {
  id: string;
  title: string;
  channel: string;
  thumb: string;
  taps: Tap[];
}

function barAt(ms: Measure[], q: number) {
  let k = 0;
  for (let i = 0; i < ms.length; i++) {
    if (ms[i].start <= q + 1e-6) k = i;
    else break;
  }
  return k;
}

/** Quarters from tap i to the next; a jump back (repeat) counts as the tapped bar's length. */
function span(ms: Measure[], taps: Tap[], i: number) {
  if (i + 1 < taps.length && taps[i + 1][0] > taps[i][0] + 1e-6) return taps[i + 1][0] - taps[i][0];
  return ms[barAt(ms, taps[i][0])].length;
}
const secPerQ = (ms: Measure[], taps: Tap[], i: number) => (i + 1 < taps.length ? (taps[i + 1][1] - taps[i][1]) / span(ms, taps, i) : null);

/** Video time -> score position (null with fewer than two taps). Taps sorted by time. */
export function videoToScore(ms: Measure[], taps: Tap[], t: number): number | null {
  if (taps.length < 2) return null;
  let i = 0;
  while (i + 1 < taps.length && taps[i + 1][1] <= t) i++;
  if (t < taps[0][1]) return taps[0][0] - (taps[0][1] - t) / secPerQ(ms, taps, 0)!;
  if (i === taps.length - 1) {
    const sp = secPerQ(ms, taps, taps.length - 2)!;
    return taps[i][0] + (t - taps[i][1]) / sp;
  }
  return taps[i][0] + ((t - taps[i][1]) / (taps[i + 1][1] - taps[i][1])) * span(ms, taps, i);
}

/** Score position -> video time (the first time it's played). */
export function scoreToVideo(ms: Measure[], taps: Tap[], q: number): number | null {
  if (taps.length < 2) return null;
  for (let i = 0; i + 1 < taps.length; i++) {
    const a = taps[i][0],
      sp = span(ms, taps, i);
    if (q >= a - 1e-6 && q < a + sp - 1e-6) return taps[i][1] + (q - a) * secPerQ(ms, taps, i)!;
  }
  const z = taps.length - 1;
  return q < taps[0][0] ? taps[0][1] - (taps[0][0] - q) * secPerQ(ms, taps, 0)! : taps[z][1] + (q - taps[z][0]) * secPerQ(ms, taps, z - 1)!;
}

/** Add a tap at bar `bar` at video time t; a second tap within 0.15 s replaces the first. Returns the new list. */
export function addTap(ms: Measure[], taps: Tap[], bar: number, t: number): Tap[] {
  const tp: Tap = [ms[bar].start, Math.round(t * 1000) / 1000];
  return [...taps.filter((x) => Math.abs(x[1] - t) > 0.15), tp].sort((a, b) => a[1] - b[1]);
}

/** The bar a tap belongs to (for "next bar to tap"). */
export const tapBar = (ms: Measure[], tap: Tap) => barAt(ms, tap[0]);

/** A YouTube video id from a link (watch, youtu.be, shorts, embed, live) or a bare id; null otherwise. */
export function youTubeId(text: string): string | null {
  const s = (text || '').trim();
  const ID = /^[A-Za-z0-9_-]{11}$/;
  if (ID.test(s)) return s;
  let u: URL;
  try {
    u = new URL(s.includes('://') ? s : 'https://' + s);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  let cand = '';
  if (host.endsWith('youtu.be')) cand = u.pathname.replace(/^\/+/, '').split('/')[0];
  else if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
    cand = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/)?.[1] ?? '');
  } else return null;
  return ID.test(cand) ? cand : null;
}
