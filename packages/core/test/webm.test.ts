import { describe, expect, it } from 'vitest';

import { muxOpusWebm, opusHead, vint } from '../src';

/** A tiny EBML reader: [id, size, data offset] for the elements in a range. */
function readVint(b: Uint8Array, o: number, keepMarker: boolean) {
  let len = 1;
  while (len <= 8 && !(b[o] & (0x80 >> (len - 1)))) len++;
  let v = keepMarker ? b[o] : b[o] & (0xff >> len);
  for (let k = 1; k < len; k++) v = v * 256 + b[o + k];
  return { v, len };
}
function children(b: Uint8Array, start: number, end: number) {
  const out: { id: number; size: number; at: number }[] = [];
  for (let o = start; o < end; ) {
    const i = readVint(b, o, true),
      s = readVint(b, o + i.len, false);
    out.push({ id: i.v, size: s.v, at: o + i.len + s.len });
    o += i.len + s.len + s.v;
  }
  return out;
}

describe('WebM (Opus) writer', () => {
  it('writes sizes as variable-length integers', () => {
    expect([...vint(0)]).toEqual([0x80]);
    expect([...vint(126)]).toEqual([0xfe]);
    expect([...vint(127)]).toEqual([0x40, 0x7f]);
    expect([...vint(1000)]).toEqual([0x43, 0xe8]);
  });

  it('writes an Opus header', () => {
    const h = opusHead({ sampleRate: 44100, channels: 1, preSkip: 312 });
    expect(new TextDecoder().decode(h.slice(0, 8))).toBe('OpusHead');
    expect([h[8], h[9], h[10] + h[11] * 256]).toEqual([1, 1, 312]);
  });

  it('nests a header, a track and clusters of blocks', () => {
    // 12 s of 20 ms packets
    const packets = Array.from({ length: 600 }, (_, k) => ({ data: new Uint8Array([k & 255, 1, 2]), timestampUs: k * 20_000 }));
    const f = muxOpusWebm(packets, { sampleRate: 48000, channels: 1, preSkip: 312 }, 12_000);
    const top = children(f, 0, f.length);
    expect(top.map((e) => e.id.toString(16))).toEqual(['1a45dfa3', '18538067']);
    const seg = children(f, top[1].at, top[1].at + top[1].size);
    expect(seg.map((e) => e.id.toString(16))).toEqual(['1549a966', '1654ae6b', '1f43b675', '1f43b675', '1f43b675']); // info, tracks, 3 clusters of ≤5 s
    const track = children(f, children(f, seg[1].at, seg[1].at + seg[1].size)[0].at, seg[1].at + seg[1].size);
    const codec = track.find((e) => e.id === 0x86)!;
    expect(new TextDecoder().decode(f.slice(codec.at, codec.at + codec.size))).toBe('A_OPUS');
    const blocks = seg.slice(2).flatMap((c) => children(f, c.at, c.at + c.size).filter((e) => e.id === 0xa3));
    expect(blocks).toHaveLength(600);
    expect(f[blocks[1].at + 4]).toBe(1); // the second packet's first byte, after the 4-byte block header
  });
});
