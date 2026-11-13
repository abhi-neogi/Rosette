// Listening on synthetic takes (runs everywhere; listen-parity.test.ts compares with the original app).

import { describe, expect, it } from 'vitest';

import { analyze, decodeWav, encodeWav, measureLatency, midiName, yin } from '../src';
import { Take } from './synth';

const SR = 44100;

describe('listening', () => {
  it('names notes', () => {
    expect(midiName(60)).toBe('C4');
    expect(midiName(70.4)).toBe('Bb4');
  });

  it('hears the pitch of a plucked A string', () => {
    const t = new Take(1, 22050);
    t.pluck({ t: 0, midi: 45 });
    const r = yin(t.x.subarray(2000, 6000), 22050);
    expect(Math.abs(12 * Math.log2(r.f0 / 110))).toBeLessThan(0.1);
    expect(r.clarity).toBeGreaterThan(0.9);
  });

  it('rates an even scale in time with the click well, and a sloppy one lower', () => {
    const make = (sloppy: boolean) => {
      const beat = 60 / 80,
        first = 1;
      const t = new Take(9, SR, sloppy ? 3 : 1);
      const notes = [48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67];
      notes.forEach((m, i) => t.pluck({ t: first + i * (beat / 2) + (sloppy && i % 3 === 1 ? 0.07 : 0), midi: sloppy && i === 4 ? 56 : m, dur: 0.4 }));
      t.noise();
      return analyze(t.x, SR, { grid: { first, beatDur: beat, positions: [0, 0.5], beats: 4 }, pitchClasses: new Set([0, 2, 4, 5, 7, 9, 11]), kind: 'scale', bpm: 80 });
    };
    const good = make(false),
      bad = make(true);
    if (!good.ok || !bad.ok) throw new Error('not rated');
    expect(good.metrics.count).toBe(12);
    expect(good.scores.overall).toBeGreaterThanOrEqual(90);
    expect(good.metrics.inKey).toBe(1);
    expect(bad.scores.overall).toBeLessThan(good.scores.overall);
    expect(bad.metrics.wrongNotes.map((w: { name: string }) => w.name)).toContain('Ab3');
  });

  it('finds the delay of clicks coming back through the microphone', () => {
    const t = new Take(3, SR);
    const times = [0.4, 0.8, 1.2, 1.6, 2.0, 2.4].map((x) => x + 5);
    times.forEach((x) => t.click(x - 5 + 0.21));
    t.noise(0.001);
    const r = measureLatency(t.x, SR, 5, times);
    expect(r.ok && Math.abs(r.latency - 0.21) < 0.003).toBe(true);
  });

  it('writes and reads WAV files', () => {
    const x = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 10) * 0.5);
    const back = decodeWav(encodeWav(x, 48000))!;
    expect(back.sr).toBe(48000);
    expect(back.samples.length).toBe(1000);
    expect(Math.max(...back.samples.map((v, i) => Math.abs(v - x[i])))).toBeLessThan(1e-4);
    expect(decodeWav(new ArrayBuffer(10))).toBeNull();
  });
});
