// Parity with the original app's listening (listen.js) and piece rating (rate.js): synthetic takes with planted
// mistakes, and the takes saved in the original app's recordings/ folder, give identical results.
// Runs only when ROSETTE_PARITY_DIR points at a SheetMusicHelper folder (only read).

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  analyze,
  decodeWav,
  expectedEvents,
  guitarParts,
  loadMusicXml,
  measureLatency,
  parseMusicXml,
  PartSession,
  ratePiece,
  type AnalyzeOptions,
  type Part,
  type RateOptions,
} from '../src';
import { Take, rng } from './synth';

const DIR = process.env.ROSETTE_PARITY_DIR;
const enabled = !!DIR && existsSync(join(DIR, 'tabs', 'listen.js')) && existsSync(join(DIR, 'tabs', 'rate.js'));

/* eslint-disable @typescript-eslint/no-explicit-any */
const old: any = enabled
  ? (() => {
      const L = createRequire(import.meta.url)(join(DIR!, 'tabs', 'listen.js'));
      const win: any = { Listen: L };
      new Function('window', readFileSync(join(DIR!, 'tabs', 'rate.js'), 'utf8'))(win);
      return { L, R: win.PieceRater };
    })()
  : null;

const SR = 44100;
const C_MAJOR = new Set([0, 2, 4, 5, 7, 9, 11]);
const scale = [48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72];
const upDown = [...scale, ...scale.slice(0, -1).reverse()];

/** A scale in eighths with the click, with optional mistakes. -> the take and the options both apps get */
function scaleTake(o: { bpm?: number; drag?: number; wrong?: number[]; skip?: number[]; late?: number[]; cents?: number; seed?: number; latency?: number; uneven?: boolean } = {}) {
  const bpm = o.bpm ?? 90,
    beat = 60 / bpm,
    latency = o.latency ?? 0.045,
    first = 1 + 4 * beat; // a bar of count-in
  const take = new Take(first + (upDown.length / 2) * beat + 2, SR, o.seed ?? 7);
  const r = rng(99);
  const clicks: number[] = [];
  for (let b = -4; b < upDown.length / 2 + 1; b++) {
    clicks.push(first + b * beat);
    take.click(first + b * beat + latency);
  }
  upDown.forEach((m, i) => {
    if (o.skip?.includes(i)) return;
    let t = first + i * (beat / 2) + (o.drag ?? 0) + (r() - 0.5) * 0.012;
    if (o.late?.includes(i)) t += 0.06;
    if (o.uneven) t += (r() - 0.5) * 0.08;
    take.pluck({ t: t + latency, midi: o.wrong?.includes(i) ? m + 1 : m, dur: beat / 2 + 0.05, vel: 0.22 + (i % 2 ? 0.05 : 0), cents: o.cents ?? 0 });
  });
  take.noise();
  const opts: AnalyzeOptions = {
    grid: { first, beatDur: beat, positions: [0, 0.5], beats: 4 },
    clicks,
    latency,
    pitchClasses: C_MAJOR,
    kind: 'scale',
    continuous: true,
    rh: 'i m',
    bpm,
  };
  return { take, opts };
}

// the old code takes plain objects and Sets; ours returns the same shapes
const same = (a: unknown, b: unknown) => expect(JSON.parse(JSON.stringify(b))).toEqual(JSON.parse(JSON.stringify(a)));

describe.skipIf(!enabled)('listening parity with the original app', () => {
  const cases: [string, ReturnType<typeof scaleTake>][] = [
    ['clean scale with the click', scaleTake()],
    ['dragging, a wrong note, a skip, late notes', scaleTake({ drag: 0.035, wrong: [5], skip: [9], late: [12, 20], seed: 3 })],
    ['guitar 45 cents sharp', scaleTake({ cents: 45, seed: 4 })],
    ['uneven and fast', scaleTake({ bpm: 132, uneven: true, seed: 5 })],
  ];
  for (const [name, { take, opts }] of cases)
    it(`rates an exercise the same way: ${name}`, () => {
      const a = old.L.analyze(take.x, SR, opts),
        b = analyze(take.x, SR, opts);
      expect(b.ok).toBe(true);
      same(a, b);
    });

  it('rates a take without the click the same way', () => {
    const { take, opts } = scaleTake({ uneven: true, seed: 8 });
    const free = { ...opts, grid: null, clicks: [] };
    same(old.L.analyze(take.x, SR, free), analyze(take.x, SR, free));
  });

  it('finds the same mistakes it was given', () => {
    const { take, opts } = scaleTake({ drag: 0.035, wrong: [5], skip: [9], late: [12, 20], seed: 3 });
    const b = analyze(take.x, SR, opts);
    if (!b.ok) throw new Error('not rated');
    const titles = b.pointers.map((p) => p.title).join(' | ');
    expect(titles).toMatch(/Dragging/);
    expect(titles).toMatch(/outside the key: F#3|outside the key: Ab3|outside the key/);
    expect(b.metrics.missing).toBeGreaterThanOrEqual(1);
  });

  it('says nothing was heard in silence', () => {
    const t = new Take(3, SR).noise(0.0005);
    same(old.L.analyze(t.x, SR, {}), analyze(t.x, SR, {}));
    expect(analyze(t.x, SR, {}).ok).toBe(false);
  });

  it('measures the speaker-to-microphone delay the same way', () => {
    const t = new Take(4, SR, 11);
    const times: number[] = [];
    for (let i = 0; i < 8; i++) {
      times.push(10 + 0.5 + i * 0.4);
      t.click(0.5 + i * 0.4 + 0.137, 0.05);
    }
    t.noise(0.002);
    const a = old.L.measureLatency(t.x, SR, 10, times),
      b = measureLatency(t.x, SR, 10, times);
    same(a, b);
    expect(b.ok && Math.abs(b.latency - 0.137) < 0.003).toBe(true);
  });

  // ---------- pieces ----------
  const LIB = enabled ? join(DIR!, 'music-library') : '';
  const partOf = async (name: string): Promise<Part> => {
    const xml = await loadMusicXml(new Uint8Array(readFileSync(join(LIB, name, 'score.mxl'))).buffer);
    return guitarParts(parseMusicXml(xml)).parts[0];
  };
  /** the piece as the app shows it: repaired, its readings combined, the user's pitch fixes and added notes */
  const asInTheApp = async (name: string): Promise<Part> => {
    const pc = JSON.parse(readFileSync(join(LIB, name, 'piece.json'), 'utf8'));
    const read = (f: string) => loadMusicXml(new Uint8Array(readFileSync(join(LIB, name, f))).buffer);
    const alternates = [];
    for (const f of Array.isArray(pc.alternates) ? pc.alternates : []) if (existsSync(join(LIB, name, f))) alternates.push(await read(f));
    const part = guitarParts(parseMusicXml(await read(pc.score), { repair: !!pc.fromOMR, alternates: alternates.length ? alternates : undefined })).parts[0];
    const ses = new PartSession(part);
    if (Array.isArray(pc.choices) && pc.choices[0]) ses.restore(pc.choices[0]);
    return ses.part;
  };
  /** play bars a..b of a part: with the click at a tempo, or free with a slowing rubato; with planted mistakes */
  function performance(part: Part, a: number, b: number, o: { mode: 'metronome' | 'free'; bpm: number; wrongBar?: number; missBar?: number; lateBar?: number; seed?: number }) {
    const ms = part.measures;
    const ev = expectedEvents(part, ms[a].start, ms[b].start + ms[b].length);
    const spq = 60 / o.bpm,
      lead = 1.2,
      latency = 0.03;
    const q0 = ev[0].q;
    // free: the tempo eases off by 15% over the take (rubato)
    const timeOf = (q: number) => (o.mode === 'metronome' ? lead + (q - q0) * spq : lead + (q - q0) * spq * (1 + (0.15 * (q - q0)) / (ev[ev.length - 1].q - q0 + 1)));
    const dur = timeOf(ev[ev.length - 1].q) + 3;
    const take = new Take(dur, SR, o.seed ?? 2);
    const r = rng(5);
    const clicks: number[] = [];
    if (o.mode === 'metronome')
      for (let q = Math.ceil(q0) - 4; lead + (q - q0) * spq < dur - 1; q++) {
        const t = lead + (q - q0) * spq;
        if (t > 0) {
          clicks.push(t);
          take.click(t + latency, 0.05);
        }
      }
    for (const e of ev) {
      if (o.missBar != null && e.barIdx === o.missBar) continue;
      let t = timeOf(e.q) + (r() - 0.5) * 0.014;
      if (o.lateBar != null && e.barIdx === o.lateBar) t += 0.09;
      e.midis.forEach((m, k) =>
        take.pluck({ t: t + latency + k * 0.004, midi: o.wrongBar != null && e.barIdx === o.wrongBar ? m + 2 : m, dur: 0.6, vel: k === e.midis.length - 1 ? 0.22 : 0.12 }),
      );
    }
    take.noise(0.001);
    const opts: RateOptions = {
      mode: o.mode,
      latency,
      bars: ms.slice(a, b + 1),
      bpm: o.bpm,
      markedBpm: null,
      ...(o.mode === 'metronome' ? { spq, start: lead, clicks } : {}),
    };
    return { take: { samples: take.x, sr: SR }, ev, opts };
  }

  for (const piece of ['Canario', 'Etude in E-minor'])
    for (const mode of ['metronome', 'free'] as const)
      it(`rates ${piece} the same way (${mode}, planted mistakes)`, async () => {
        if (!existsSync(join(LIB, piece, 'score.mxl'))) return;
        const part = await partOf(piece);
        const last = Math.min(11, part.measures.length - 1);
        const { take, ev, opts } = performance(part, 0, last, { mode, bpm: 70, wrongBar: 3, missBar: 6, lateBar: mode === 'metronome' ? 8 : undefined });
        // the old app builds the score's note groups the same way
        same(old.R.expected(part, part.measures[0].start, part.measures[last].start + part.measures[last].length), ev);
        const a = old.R.rate(take, ev, opts),
          b = ratePiece(take, ev, opts);
        expect(b.ok).toBe(true);
        same(a, b);
        if (!b.ok) return;
        const level = (i: number) => b.bars.find((x) => x.idx === i)!.level;
        expect(level(6)).toBe('poor'); // nothing played
        expect(level(3)).not.toBe('good'); // wrong notes
      });

  // the takes saved in the original app (real guitar, real room)
  const REC = enabled ? join(DIR!, 'recordings') : '';
  const saved = enabled && existsSync(REC) ? readdirSync(REC).filter((f) => f.endsWith('.json')) : [];
  for (const f of saved)
    it(`rates the saved take ${f} the same way`, async () => {
      const meta = JSON.parse(readFileSync(join(REC, f), 'utf8'));
      const wav = decodeWav(new Uint8Array(readFileSync(join(REC, f.replace('.json', '.wav')))).buffer);
      expect(wav).not.toBeNull();
      const { samples, sr } = wav!;
      same(old.L.analyze(samples, sr, {}), analyze(samples, sr, {}));
      if (!existsSync(join(LIB, meta.pieceId, 'piece.json'))) return;
      const part = await asInTheApp(meta.pieceId);
      const ms = part.measures;
      const a = ms.findIndex((m) => m.number === String(meta.barFrom)),
        b = ms.findIndex((m) => m.number === String(meta.barTo));
      if (a < 0 || b < a) return;
      const ev = expectedEvents(part, ms[a].start, ms[b].start + ms[b].length);
      const opts: RateOptions = { mode: 'free', latency: 0, bars: ms.slice(a, b + 1), bpm: null, markedBpm: null };
      const ra = old.R.rate({ samples, sr }, ev, opts),
        rb = ratePiece({ samples, sr }, ev, opts);
      same(ra, rb);
      if (rb.ok) console.log(`${meta.title}: ${rb.scores.overall} now (${meta.scores.overall} when saved)`);
    });
});
