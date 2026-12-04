// Recording from the microphone: raw samples with their audio-clock time (so a take lines up exactly with the
// clicks and the score), a live level and note for the meter, and the measured speaker-to-microphone delay.
//
// Echo cancellation, noise suppression and automatic gain are turned off: they change timing and loudness.
// An AudioWorklet copies the sample blocks off the audio thread as they arrive.

import { db, midiName, yin } from '@rosette/core';

const WORKLET = `class RecProc extends AudioWorkletProcessor{constructor(){super();this.buf=new Float32Array(4096);this.n=0;this.t0=0}
process(inputs){const ch=inputs[0]&&inputs[0][0];if(!ch)return true;if(this.n===0)this.t0=currentTime;
this.buf.set(ch,this.n);this.n+=ch.length;if(this.n>=4096-128){this.port.postMessage({t:this.t0,d:this.buf.slice(0,this.n)});this.n=0}return true}}
registerProcessor('rec-proc',RecProc);`;
const loaded = new WeakSet<BaseAudioContext>();

export interface TakeAudio {
  samples: Float32Array;
  sr: number;
  /** audio-clock time of the first sample */
  startTime: number;
}

export class Recorder {
  private stream: MediaStream | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private analyser: AnalyserNode | null = null;
  private chunks: { t: number; d: Float32Array }[] = [];
  private recording = false;
  inputLatency = 0;
  /** the microphone's name, for messages */
  label = '';
  constructor(readonly ctx: AudioContext) {}

  private opening: Promise<void> | null = null;
  /** Open the microphone. Calls while it is opening share that one opening: two at once (a double tap on Start)
   * would capture twice into the same take, every block written twice, and the take would sound twice as slow. */
  open(): Promise<void> {
    if (this.stream) return Promise.resolve();
    return (this.opening ??= this.openNow().finally(() => (this.opening = null)));
  }
  private async openNow() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    if (!loaded.has(this.ctx)) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      await this.ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      loaded.add(this.ctx);
    }
    this.src = this.ctx.createMediaStreamSource(this.stream);
    const node = new AudioWorkletNode(this.ctx, 'rec-proc');
    node.port.onmessage = (e) => {
      if (this.recording && this.node === node) this.chunks.push(e.data); // only the capture that's open now
    };
    this.node = node;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 4096;
    // the worklet only runs when connected to the output: through a silent gain
    const sink = this.ctx.createGain();
    sink.gain.value = 0;
    this.src.connect(this.node);
    this.src.connect(this.analyser);
    this.node.connect(sink).connect(this.ctx.destination);
    const tr = this.stream.getAudioTracks()[0];
    this.inputLatency = (tr.getSettings?.() as { latency?: number }).latency || 0;
    this.label = tr.label || '';
  }
  start() {
    this.chunks = [];
    this.recording = true;
  }
  stop(): TakeAudio {
    this.recording = false;
    const len = this.chunks.reduce((s, c) => s + c.d.length, 0);
    const samples = new Float32Array(len);
    let o = 0;
    for (const c of this.chunks) {
      samples.set(c.d, o);
      o += c.d.length;
    }
    return { samples, sr: this.ctx.sampleRate, startTime: this.chunks.length ? this.chunks[0].t : 0 };
  }
  /** Let go of the microphone (between takes, so the browser's recording light goes off). */
  close() {
    this.stream?.getTracks().forEach((t) => t.stop());
    try {
      this.src?.disconnect();
      this.node?.disconnect();
    } catch {
      /* already disconnected */
    }
    if (this.node) this.node.port.onmessage = null;
    this.stream = null;
    this.src = null;
    this.node = null;
  }
  /** For the meter: level in dB and the note heard, if clear. */
  live(): { level: number; note: { name: string; cents: number } | null } | null {
    const a = this.analyser;
    if (!a) return null;
    const b = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(b);
    let e = 0;
    for (let i = 0; i < b.length; i++) e += b[i] * b[i];
    const level = db(Math.sqrt(e / b.length));
    let note = null;
    if (level > -50) {
      const half = new Float32Array(b.length / 2);
      for (let i = 0; i < half.length; i++) half[i] = (b[2 * i] + b[2 * i + 1]) / 2;
      const r = yin(half, this.ctx.sampleRate / 2);
      if (r.clarity > 0.8 && r.f0 > 0) {
        const m = 69 + 12 * Math.log2(r.f0 / 440);
        note = { name: midiName(m), cents: Math.round((m - Math.round(m)) * 100) };
      }
    }
    return { level, note };
  }
}

// ---------- the speaker-to-microphone delay ----------
const LATENCY = 'rosette:latency';
export function getLatency(ctx: AudioContext | null, rec?: Recorder | null): { s: number; calibrated: boolean } {
  try {
    const v = parseFloat(localStorage.getItem(LATENCY) ?? '');
    if (!isNaN(v)) return { s: v, calibrated: true };
  } catch {
    /* not stored */
  }
  // an estimate from what the browser reports
  const s = (ctx ? (ctx.outputLatency || 0) + (ctx.baseLatency || 0) : 0.02) + (rec?.inputLatency || 0.01);
  return { s, calibrated: false };
}
export function setLatency(s: number) {
  try {
    localStorage.setItem(LATENCY, String(s));
  } catch {
    /* kept for this visit only */
  }
}

/** Is recording possible here? (needs a secure page: https or localhost) */
export const canRecord = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== 'undefined';
