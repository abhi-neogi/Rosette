import { describe, expect, it } from 'vitest';

import { addTap, findPieces, pieceRanges, readPage, scoreToVideo, videoToScore, youTubeId, type Measure, type Tap, type TextItem } from '../src';

const ms = Array.from({ length: 8 }, (_, i) => ({ index: i, number: String(i + 1), start: i * 4, length: 4, beats: 4, beatType: 4, fifths: 0 })) as unknown as Measure[];

describe('following a video', () => {
  it('maps between video time and score position, with a repeat', () => {
    // bars 1–2 at 2 s a bar, then a jump back to bar 1 (repeat), then on to bar 3 at 3 s a bar
    let taps: Tap[] = [];
    [[0, 10], [1, 12], [0, 14], [1, 16], [2, 18], [3, 21]].forEach(([bar, t]) => (taps = addTap(ms, taps, bar, t)));
    expect(videoToScore(ms, taps, 11)).toBeCloseTo(2); // half way through bar 1
    expect(videoToScore(ms, taps, 13)).toBeCloseTo(6); // bar 2, before the jump back
    expect(videoToScore(ms, taps, 15)).toBeCloseTo(2); // bar 1 again
    expect(videoToScore(ms, taps, 19.5)).toBeCloseTo(10); // bar 3 at 3 s a bar
    expect(videoToScore(ms, taps, 9)).toBeCloseTo(-2); // before the first tap
    expect(scoreToVideo(ms, taps, 2)).toBeCloseTo(11); // the first time bar 1 is played
    expect(scoreToVideo(ms, taps, 10)).toBeCloseTo(19.5);
    expect(videoToScore(ms, taps.slice(0, 1), 11)).toBeNull();
  });
  it('replaces a double tap', () => {
    const taps = addTap(ms, addTap(ms, [], 0, 5), 1, 5.1);
    expect(taps).toEqual([[4, 5.1]]);
  });
  it('reads YouTube links', () => {
    for (const link of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10', 'youtu.be/dQw4w9WgXcQ', 'https://youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'])
      expect(youTubeId(link), link).toBe('dQw4w9WgXcQ');
    expect(youTubeId('https://vimeo.com/123')).toBeNull();
    expect(youTubeId('https://youtube.com/watch?v=short')).toBeNull();
  });
});

/** A page of music with a heading: lots of note glyphs, a big title, a composer at the top right. */
function musicPage(n: number, title?: string, composer?: string, extra: TextItem[] = []): ReturnType<typeof readPage> {
  const items: TextItem[] = [...extra];
  for (let i = 0; i < 60; i++) items.push({ s: 'œ', x: 50 + (i % 30) * 15, x1: 58 + (i % 30) * 15, y: 200 + Math.floor(i / 30) * 80, size: 20 });
  if (title) items.push({ s: title, x: 200, x1: 400, y: 60, size: 24 });
  if (composer) items.push({ s: composer, x: 420, x1: 560, y: 110, size: 11 });
  items.push({ s: 'Andante', x: 60, x1: 110, y: 140, size: 11 }, { s: 'dolce e cantabile', x: 60, x1: 160, y: 300, size: 11 });
  return readPage(n, 600, 800, items);
}

describe('splitting a book', () => {
  it('finds pieces from page headings, leaving out text pages at their end', () => {
    const pages = [
      readPage(1, 600, 800, [{ s: 'Preface to this edition of the studies, with notes on playing', x: 50, x1: 550, y: 100, size: 11 }]),
      musicPage(2, 'Lágrima', 'Francisco Tárrega'),
      musicPage(3),
      musicPage(4, 'Adelita', 'Francisco Tárrega'),
      readPage(5, 600, 800, [{ s: 'Performance notes for Adelita and its ornaments', x: 50, x1: 550, y: 100, size: 11 }]),
      musicPage(6, 'Estudio en Si menor', 'Fernando Sor'),
    ];
    const d = findPieces(pages);
    expect(d.kind).toBe('found');
    if (d.kind !== 'found') return;
    expect(d.pieces.map((p) => [p.start, p.end, p.title, p.composer])).toEqual([
      [2, null, 'Lágrima', 'Francisco Tárrega'],
      [4, 4, 'Adelita', 'Francisco Tárrega'], // page 5 (notes) is left out
      [6, null, 'Estudio en Si menor', 'Fernando Sor'],
    ]);
    expect(pieceRanges(d.pieces, 6).map((p) => p.last)).toEqual([3, 4, 6]);
    expect(d.composers).toBe(3);
  });

  it('takes composers from a contents page', () => {
    const toc = readPage(1, 600, 800, [
      { s: 'Contents', x: 250, x1: 350, y: 60, size: 20 },
      { s: 'Lágrima', x: 60, x1: 140, y: 120, size: 11 },
      { s: 'Tárrega', x: 300, x1: 380, y: 120, size: 11 },
      { s: '2', x: 520, x1: 530, y: 120, size: 11 },
    ]);
    const d = findPieces([toc, musicPage(2, 'Lágrima'), musicPage(3, 'Adelita'), musicPage(4, 'Recuerdos')]);
    expect(d.kind).toBe('found');
    if (d.kind === 'found') expect(d.pieces[0].composer).toBe('Tárrega');
  });

  it('says when a book is scanned (no text)', () => {
    expect(findPieces([readPage(1, 600, 800, []), readPage(2, 600, 800, [])]).kind).toBe('scanned');
  });
});
