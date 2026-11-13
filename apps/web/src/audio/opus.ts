// Compressing a take in the browser before it's uploaded: Opus at 96 kbps with WebCodecs (built into current
// browsers), wrapped in WebM (packages/core). About 7 times smaller than WAV, so saving is quicker, on a phone too.
// Browsers without an Opus encoder get null and send WAV instead; the server compresses that the same way.

import { muxOpusWebm, type OpusPacket } from '@rosette/core';

export const OPUS_BITRATE = 96_000;
const RATE = 48_000; // Opus works at 48 kHz

/** Resample with an OfflineAudioContext (the browser's own resampler). */
async function to48k(samples: Float32Array, sr: number): Promise<Float32Array> {
  if (sr === RATE) return samples;
  const ctx = new OfflineAudioContext(1, Math.ceil((samples.length * RATE) / sr), RATE);
  const buf = ctx.createBuffer(1, samples.length, sr);
  buf.getChannelData(0).set(samples);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
  return (await ctx.startRendering()).getChannelData(0);
}

/** A take -> Opus in WebM, or null if this browser can't encode Opus. */
export async function encodeOpus(samples: Float32Array, sr: number, bitrate = OPUS_BITRATE): Promise<Blob | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined' || !samples.length) return null;
  const config: AudioEncoderConfig = { codec: 'opus', sampleRate: RATE, numberOfChannels: 1, bitrate };
  try {
    if (!(await AudioEncoder.isConfigSupported(config)).supported) return null;
  } catch {
    return null;
  }
  const pcm = await to48k(samples, sr);
  const packets: OpusPacket[] = [];
  let head: Uint8Array | null = null;
  let failed: unknown = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ data, timestampUs: chunk.timestamp });
      const d = meta?.decoderConfig?.description;
      if (d && !head) head = new Uint8Array(d instanceof ArrayBuffer ? d : (d as ArrayBufferView).buffer);
    },
    error: (e) => (failed = e),
  });
  try {
    encoder.configure(config);
    const step = 4800; // 100 ms at a time
    for (let i = 0; i < pcm.length; i += step) {
      const part = pcm.slice(i, i + step);
      const data = new AudioData({
        format: 'f32-planar',
        sampleRate: RATE,
        numberOfFrames: part.length,
        numberOfChannels: 1,
        timestamp: Math.round((i / RATE) * 1e6),
        data: part,
      });
      encoder.encode(data);
      data.close();
    }
    await encoder.flush();
  } catch (e) {
    failed = e;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (failed || !packets.length) return null;
  // the encoder's look-ahead, from its Opus header when it gives one (312 samples is libopus's usual)
  const h = head as Uint8Array | null;
  const preSkip =
    h && h.length >= 12 && new TextDecoder().decode(h.slice(0, 8)) === 'OpusHead' ? h[10] + h[11] * 256 : 312;
  const file = muxOpusWebm(packets, { sampleRate: sr, channels: 1, preSkip }, (pcm.length / RATE) * 1000);
  return new Blob([file as BlobPart], { type: 'audio/webm' });
}
