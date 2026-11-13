// Parity with the original app's catalog.js: the built-in book exercises, their labels and the notes allowed in
// each key are the same, so the old practice log (and its ratings) line up. Runs when ROSETTE_PARITY_DIR is set.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { FREE_EXERCISES, TEMPLATE_EXERCISES, itemLabel, pitchClasses } from '../src';

const DIR = process.env.ROSETTE_PARITY_DIR;
const enabled = !!DIR && existsSync(join(DIR, 'tabs', 'catalog.js'));

/* eslint-disable @typescript-eslint/no-explicit-any */
const old: any = enabled
  ? (() => {
      new Function(readFileSync(join(DIR!, 'tabs', 'catalog.js'), 'utf8'))();
      return (globalThis as any).Catalog;
    })()
  : null;

const FIELDS = ['id', 'book', 'group', 'title', 'kind', 'keys', 'mode', 'page', 'rh', 'continuous', 'tip', 'bpm', 'sub', 'count', 'beats', 'grade'];
const pick = (o: any) => Object.fromEntries(FIELDS.map((k) => [k, o[k] ?? null]));

describe.skipIf(!enabled)('catalog parity with the original app', () => {
  it('has the same built-in exercises for the three books', () => {
    const want = old.items.filter((i: any) => i.book !== 'free').map(pick);
    expect(TEMPLATE_EXERCISES.map(pick)).toEqual(want);
    expect(FREE_EXERCISES.map((e) => e.id)).toEqual(old.items.filter((i: any) => i.book === 'free').map((i: any) => i.id));
  });

  it('labels exercises and allows the same notes in every key', () => {
    let n = 0;
    for (const e of TEMPLATE_EXERCISES) {
      const o = old.byId(e.id);
      for (const key of [...(e.keys || []), null])
        for (const quality of ['major', 'minor'])
          for (const num of [null, 3]) {
            expect(itemLabel(e, key, quality, num)).toBe(old.itemLabel(o, key, quality, num));
            const a = old.pitchClasses(o, key, quality),
              b = pitchClasses(e, key, quality);
            expect(b && [...b].sort(), `${e.id} ${key} ${quality}`).toEqual(a && [...a].sort());
            n++;
          }
    }
    console.log(`catalog: ${TEMPLATE_EXERCISES.length} exercises, ${n} labels and note sets identical`);
  });
});
