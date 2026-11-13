// Writing Opus audio into a WebM file (Matroska): the browser encodes the take with WebCodecs, which gives bare Opus
// packets, and this wraps them in the container every browser plays. One mono or stereo Opus track, clusters every
// few seconds, no cues (the server re-packages the file anyway, which checks it and adds what players need to seek).
//
// Matroska is EBML: each element is an ID, its size (a variable-length integer) and its data, nested.

export interface OpusPacket {
  data: Uint8Array;
  /** start time in microseconds (as WebCodecs gives it) */
  timestampUs: number;
}
export interface OpusTrack {
  sampleRate: number;
  channels: number;
  /** samples at 48 kHz the decoder drops at the start (the encoder's look-ahead) */
  preSkip: number;
}

const enc = new TextEncoder();
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
/** An element ID, written as its own bytes (IDs already carry their length marker). */
const id = (n: number) => {
  const b: number[] = [];
  for (let x = n; x > 0; x = Math.floor(x / 256)) b.unshift(x & 255);
  return Uint8Array.from(b);
};
/** A size as a variable-length integer (the shortest form). */
export function vint(n: number): Uint8Array {
  for (let len = 1; len <= 8; len++) {
    if (n < 2 ** (7 * len) - 1) {
      const b = new Uint8Array(len);
      let x = n;
      for (let i = len - 1; i >= 0; i--) {
        b[i] = x & 255;
        x = Math.floor(x / 256);
      }
      b[0] |= 1 << (8 - len);
      return b;
    }
  }
  throw new RangeError('too large');
}
const el = (i: number, ...data: Uint8Array[]) => {
  const body = concat(data);
  return concat([id(i), vint(body.length), body]);
};
const uint = (i: number, v: number) => {
  const b: number[] = [];
  for (let x = v; x > 0 || !b.length; x = Math.floor(x / 256)) b.unshift(x & 255);
  return el(i, Uint8Array.from(b));
};
const float = (i: number, v: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v);
  return el(i, b);
};
const str = (i: number, s: string) => el(i, enc.encode(s));

/** The Opus identification header ("OpusHead", RFC 7845), Matroska's CodecPrivate for Opus. */
export function opusHead(t: OpusTrack): Uint8Array {
  const b = new Uint8Array(19),
    v = new DataView(b.buffer);
  b.set(enc.encode('OpusHead'));
  v.setUint8(8, 1); // version
  v.setUint8(9, t.channels);
  v.setUint16(10, t.preSkip, true);
  v.setUint32(12, t.sampleRate, true); // the original rate, for information
  v.setInt16(16, 0, true); // output gain
  v.setUint8(18, 0); // channel mapping family 0: mono or stereo
  return b;
}

const CLUSTER_MS = 5000;

/** Opus packets -> a WebM file. Packets in time order. */
export function muxOpusWebm(packets: OpusPacket[], t: OpusTrack, durationMs: number): Uint8Array {
  const header = el(
    0x1a45dfa3,
    uint(0x4286, 1), // EBMLVersion
    uint(0x42f7, 1), // EBMLReadVersion
    uint(0x42f2, 4), // EBMLMaxIDLength
    uint(0x42f3, 8), // EBMLMaxSizeLength
    str(0x4282, 'webm'), // DocType
    uint(0x4287, 4), // DocTypeVersion
    uint(0x4285, 2), // DocTypeReadVersion
  );
  const info = el(
    0x1549a966,
    uint(0x2ad7b1, 1_000_000), // TimecodeScale: milliseconds
    float(0x4489, durationMs), // Duration
    str(0x4d80, 'Rosette'), // MuxingApp
    str(0x5741, 'Rosette'), // WritingApp
  );
  const tracks = el(
    0x1654ae6b,
    el(
      0xae, // TrackEntry
      uint(0xd7, 1), // TrackNumber
      uint(0x73c5, 1), // TrackUID
      uint(0x83, 2), // TrackType: audio
      str(0x86, 'A_OPUS'), // CodecID
      el(0x63a2, opusHead(t)), // CodecPrivate
      uint(0x56aa, Math.round((t.preSkip / 48000) * 1e9)), // CodecDelay (ns)
      uint(0x56bb, 80_000_000), // SeekPreRoll: 80 ms, as the Opus mapping asks
      el(0xe1, float(0xb5, 48000), uint(0x9f, t.channels)), // Audio: SamplingFrequency, Channels
    ),
  );
  const clusters: Uint8Array[] = [];
  let i = 0;
  while (i < packets.length) {
    const start = Math.floor(packets[i].timestampUs / 1000);
    const blocks: Uint8Array[] = [];
    while (i < packets.length && Math.floor(packets[i].timestampUs / 1000) - start < CLUSTER_MS) {
      const rel = Math.floor(packets[i].timestampUs / 1000) - start;
      const head = new Uint8Array(4);
      head[0] = 0x81; // track 1, as a variable-length integer
      new DataView(head.buffer).setInt16(1, rel);
      head[3] = 0x80; // keyframe (every Opus packet can start decoding)
      blocks.push(el(0xa3, head, packets[i].data)); // SimpleBlock
      i++;
    }
    clusters.push(el(0x1f43b675, uint(0xe7, start), ...blocks)); // Cluster: Timecode, blocks
  }
  return concat([header, el(0x18538067, info, tracks, ...clusters)]);
}
