// WAV files for takes: 16-bit mono PCM, the format the original app saved.

import { clamp } from './dsp';

/** Encode mono samples (−1..1) as a 16-bit WAV file. */
export function encodeWav(samples: Float32Array, sr: number): ArrayBuffer {
  const n = samples.length,
    buf = new ArrayBuffer(44 + n * 2),
    v = new DataView(buf);
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  w(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, clamp(samples[i], -1, 1) * 0x7fff, true);
  return buf;
}

/** Read a 16-bit PCM WAV (mono, or the first channel). Returns null for other formats. */
export function decodeWav(data: ArrayBuffer): { samples: Float32Array; sr: number } | null {
  const v = new DataView(data);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (data.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let o = 12,
    channels = 1,
    sr = 0,
    bits = 0;
  while (o + 8 <= data.byteLength) {
    const id = tag(o),
      size = v.getUint32(o + 4, true);
    if (id === 'fmt ') {
      if (v.getUint16(o + 8, true) !== 1) return null; // PCM only
      channels = v.getUint16(o + 10, true);
      sr = v.getUint32(o + 12, true);
      bits = v.getUint16(o + 22, true);
    } else if (id === 'data') {
      if (bits !== 16 || !sr) return null;
      const frames = Math.floor(Math.min(size, data.byteLength - o - 8) / (2 * channels));
      const samples = new Float32Array(frames);
      for (let i = 0; i < frames; i++) samples[i] = v.getInt16(o + 8 + i * 2 * channels, true) / 0x8000;
      return { samples, sr };
    }
    o += 8 + size + (size & 1);
  }
  return null;
}
