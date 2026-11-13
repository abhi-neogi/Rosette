// Parity with the original app (SheetMusicHelper): the same scores must give the same bars, notes,
// repairs and fingerings in the old JavaScript and in this TypeScript port.
//
// Runs only when ROSETTE_PARITY_DIR points at a SheetMusicHelper folder (its tabs/*.js and music-library/
// are only read). Elsewhere, such as CI, it is skipped.
//   ROSETTE_PARITY_DIR=~/Documents/Projects/SheetMusicHelper pnpm --filter @rosette/core test parity

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS, PartSession, STYLES, guitarParts, loadMusicXml, parseMusicXml, solve, type Part, type Score } from '../src';

const DIR = process.env.ROSETTE_PARITY_DIR;
const LIB = DIR ? join(DIR, 'music-library') : '';
const enabled = !!DIR && existsSync(join(DIR, 'tabs', 'musicxml.js'));

/* eslint-disable @typescript-eslint/no-explicit-any */
const old = enabled
  ? (() => {
      const req = createRequire(import.meta.url);
      return { X: req(join(DIR!, 'tabs', 'musicxml.js')), E: req(join(DIR!, 'tabs', 'engine.js')) };
    })()
  : null;

interface PieceFiles {
  name: string;
  xml: string;
  alternates: string[];
  fromOMR: boolean;
  choices: any[] | null;
}

async function pieces_(): Promise<PieceFiles[]> {
  const out: PieceFiles[] = [];
  for (const name of readdirSync(LIB).sort()) {
    const meta = join(LIB, name, 'piece.json');
    if (name.startsWith('_') || !existsSync(meta)) continue;
    const p = JSON.parse(readFileSync(meta, 'utf8'));
    const read = async (f: string) => loadMusicXml(new Uint8Array(readFileSync(join(LIB, name, f))).buffer);
    if (!p.score || !existsSync(join(LIB, name, p.score))) continue;
    const alternates = [];
    for (const f of Array.isArray(p.alternates) ? p.alternates : []) if (existsSync(join(LIB, name, f))) alternates.push(await read(f));
    out.push({ name, xml: await read(p.score), alternates, fromOMR: !!p.fromOMR, choices: Array.isArray(p.choices) ? p.choices : null });
  }
  return out;
}

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const summary = (parts: any[]) =>
  parts.map((p) => ({
    id: p.id,
    name: p.name,
    offset: p.offset,
    measures: p.measures.map((m: any) => [m.number, r6(m.start), r6(m.length), m.beats, m.beatType, m.suspect]),
    notes: p.notes.map((n: any) => [n.id, n.midi, r6(n.start), r6(n.end), n.measure, !!n.slurred, !!n.grace, n.segs.length]),
  }));
const pick = (parts: any[]) => guitarParts({ parts } as Score).parts as any[];

describe.skipIf(!enabled)('parity with the original app', () => {
  it('reads every piece in the library the same way, and fingers it the same way in every style', async () => {
    const list = await pieces_();
    expect(list.length).toBeGreaterThan(0);
    let solved = 0;
    for (const pc of list) {
      const opts = { repair: pc.fromOMR, alternates: pc.alternates.length ? pc.alternates : undefined };
      const a = old!.X.parse(pc.xml, opts);
      const b = parseMusicXml(pc.xml, opts);
      expect([b.title, b.composer, b.tempo, b.tripletsFixed, b.barsFromOthers], pc.name).toEqual([
        a.title,
        a.composer,
        a.tempo,
        a.tripletsFixed,
        a.barsFromOthers,
      ]);
      expect(summary(b.parts), pc.name).toEqual(summary(a.parts));

      const oldParts = pick(a.parts),
        newParts = pick(b.parts) as Part[];
      for (let i = 0; i < newParts.length; i++) {
        for (const style of Object.keys(STYLES) as (keyof typeof STYLES)[]) {
          const ra = old!.E.solve(oldParts[i], { style: old!.E.STYLES[style] });
          const rb = solve(newParts[i], { style: STYLES[style] });
          const label = `${pc.name} part ${i + 1} ${style}`;
          expect([...rb.assign].sort(), label).toEqual([...ra.assign].sort());
          expect(rb.stats, label).toEqual(ra.stats);
          expect(r6(rb.cost), label).toBe(r6(ra.cost));
          expect([...rb.unplayable].sort(), label).toEqual([...ra.unplayable].sort());
          solved++;
        }
      }
    }
    console.log(`parity: ${list.length} pieces, ${solved} part × style fingerings identical`);
  });

  it('brings back the fingering choices saved with each piece in the original app', async () => {
    let pieces = 0,
      notes = 0;
    for (const pc of await pieces_()) {
      if (!pc.choices) continue;
      const parts = guitarParts(parseMusicXml(pc.xml, { repair: pc.fromOMR, alternates: pc.alternates.length ? pc.alternates : undefined })).parts;
      pc.choices.forEach((saved, i) => {
        if (!saved || !parts[i] || !saved.assign?.length) return;
        const ses = new PartSession(parts[i]);
        ses.restore(saved);
        ses.setSettings(DEFAULT_SETTINGS);
        // every note keeps the string it had when it was saved (pitch fixes and added notes included)
        for (const [id, s] of saved.assign as [string, number][]) {
          if (!ses.note(id)) continue;
          expect(ses.result.assign.get(id)?.s, `${pc.name} ${id}`).toBe(s);
          notes++;
        }
        for (const a of saved.added || []) expect(ses.note(a.id)?.added, `${pc.name} added ${a.id}`).toBe(true);
      });
      pieces++;
    }
    expect(pieces).toBeGreaterThan(0);
    console.log(`saved choices: ${pieces} pieces, ${notes} notes back on their saved strings`);
  });
});
