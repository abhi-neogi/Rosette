// Guitar voice: plays notes with recorded nylon-string samples (public/sounds/nylon/<midi>.mp3, CC BY 3.0),
// shaped like a guitar: softer playing is darker, bass strings and high frets are warmer, slurred notes
// start without a pluck, a small room around it. Falls back to a plucked-string synth if the samples
// can't be loaded.

const LOW = 36,
  HIGH = 96,
  BASE = '/sounds/nylon/';

export interface VoiceNote {
  /** start and end in AudioContext seconds */
  t: number;
  end: number;
  midi: number;
  /** 0..1 */
  vel?: number;
  /** 0 = high e */
  string?: number | null;
  fret?: number | null;
  legato?: boolean;
  pan?: number;
  release?: number;
  /** use the synth even if samples are loaded */
  simple?: boolean;
}

export interface GuitarVoice {
  load(midis: Iterable<number>): Promise<boolean>;
  note(o: VoiceNote): AudioScheduledSourceNode & { endsAt: number };
  setRoom(level: number): void;
  readonly usingSamples: boolean;
}

const voices = new WeakMap<BaseAudioContext, GuitarVoice>();

/** One voice per AudioContext. */
export function guitarVoice(actx: BaseAudioContext): GuitarVoice {
  let v = voices.get(actx);
  if (!v) voices.set(actx, (v = createVoice(actx)));
  return v;
}

function createVoice(actx: BaseAudioContext): GuitarVoice {
  const buffers = new Map<number, AudioBuffer>(); // midi -> recorded sample
  const synth = new Map<number, AudioBuffer>(); // midi -> fallback
  let failed = false;

  // output chain: guitar body EQ -> room reverb -> gentle compressor
  const input = actx.createGain();
  const peaking = (f: number, q: number, g: number) => {
    const b = actx.createBiquadFilter();
    b.type = 'peaking';
    b.frequency.value = f;
    b.Q.value = q;
    b.gain.value = g;
    return b;
  };
  const air = actx.createBiquadFilter();
  air.type = 'highshelf';
  air.frequency.value = 6000;
  air.gain.value = -2;
  input.connect(peaking(110, 1.1, 2.5)).connect(peaking(240, 1.4, 1.5)).connect(peaking(600, 1, -1.5)).connect(air);
  const dry = actx.createGain(),
    wet = actx.createGain(),
    comp = actx.createDynamicsCompressor();
  dry.gain.value = 0.9;
  wet.gain.value = 0.2;
  comp.threshold.value = -16;
  comp.knee.value = 10;
  comp.ratio.value = 3;
  comp.attack.value = 0.004;
  comp.release.value = 0.25;
  const verb = actx.createConvolver();
  verb.buffer = roomImpulse(actx, 1.7);
  air.connect(dry).connect(comp);
  air.connect(verb).connect(wet).connect(comp);
  comp.connect(actx.destination);

  async function loadOne(m: number) {
    if (buffers.has(m) || failed) return;
    try {
      const r = await fetch(BASE + m + '.mp3');
      if (!r.ok) throw new Error(String(r.status));
      buffers.set(m, await actx.decodeAudioData(await r.arrayBuffer()));
    } catch {
      failed = true;
    }
  }

  function synthBuffer(midi: number): AudioBuffer {
    const have = synth.get(midi);
    if (have) return have;
    // Karplus-Strong: a burst of noise in a short delay line, averaged as it circulates, sounds like a plucked string
    const sr = actx.sampleRate,
      f = 440 * Math.pow(2, (midi - 69) / 12),
      N = Math.max(2, Math.round(sr / f));
    const len = Math.floor(sr * 2.6),
      buf = actx.createBuffer(1, len, sr),
      d = buf.getChannelData(0);
    const ring = new Float32Array(N);
    let lp = 0;
    for (let i = 0; i < N; i++) {
      lp = lp * 0.5 + (Math.random() * 2 - 1) * 0.5;
      ring[i] = lp;
    }
    const decay = 0.9965 - Math.max(0, midi - 60) * 0.00012;
    let idx = 0;
    for (let i = 0; i < len; i++) {
      const v = ring[idx],
        nx = ring[(idx + 1) % N];
      ring[idx] = (v + nx) * 0.5 * decay;
      d[i] = v * 0.6;
      idx = (idx + 1) % N;
    }
    synth.set(midi, buf);
    return buf;
  }

  function note(o: VoiceNote) {
    const { t, end, midi } = o;
    const vel = Math.max(0.05, Math.min(1, o.vel == null ? 0.7 : o.vel));
    const src = actx.createBufferSource() as AudioBufferSourceNode & { endsAt: number };
    const m = Math.max(LOW, Math.min(HIGH, Math.round(midi)));
    const sample = !o.simple && buffers.get(m);
    if (sample) {
      src.buffer = sample;
      src.playbackRate.value = Math.pow(2, (midi - m) / 12); // each sample also covers its neighbours by retuning
    } else src.buffer = synthBuffer(Math.round(midi));

    // tone: brighter when played harder; wound bass strings and high frets are warmer
    const tone = actx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.Q.value = 0.6;
    let cut = 1400 + 6500 * vel * vel;
    if (o.string != null && o.string >= 3) cut *= 0.78;
    if (o.fret) cut *= 1 - Math.min(o.fret, 14) * 0.022;
    if (o.legato) cut *= 0.75;
    tone.frequency.setValueAtTime(Math.max(500, cut), t);
    tone.frequency.exponentialRampToValueAtTime(Math.max(400, cut * 0.45), t + 1.2); // the pluck's brightness fades

    const g = actx.createGain();
    const peak = (sample ? 0.85 : 0.6) * Math.pow(vel, 1.35);
    if (o.legato) {
      // hammer-on / pull-off: no pluck, the note just appears a little softer
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak * 0.62, t + 0.018);
    } else g.gain.setValueAtTime(peak, t);
    // the string is damped (by a finger or the next note on it) at `end`
    const rel = o.release || 0.09;
    const endAt = Math.max(t + 0.03, end);
    g.gain.setValueAtTime(o.legato ? peak * 0.62 : peak, Math.max(t + 0.02, endAt - 0.005));
    g.gain.setTargetAtTime(0.0001, endAt, rel / 3);

    let out: AudioNode = g;
    if (o.pan) {
      const p = actx.createStereoPanner();
      p.pan.value = o.pan;
      g.connect(p);
      out = p;
    }
    src.connect(tone).connect(g);
    out.connect(input);
    src.start(t);
    src.stop(endAt + rel * 2.5);
    src.endsAt = endAt + rel * 2.5;
    return src;
  }

  return {
    async load(midis) {
      const want = new Set<number>();
      for (const m of midis) want.add(Math.max(LOW, Math.min(HIGH, Math.round(m))));
      await Promise.all([...want].map(loadOne)); // only what this piece needs
      return !failed;
    },
    note,
    setRoom: (level) => (wet.gain.value = level),
    get usingSamples() {
      return !failed && buffers.size > 0;
    },
  };
}

// a short, soft room: decaying noise, a little different in each ear
function roomImpulse(actx: BaseAudioContext, secs: number): AudioBuffer {
  const sr = actx.sampleRate,
    len = Math.floor(sr * secs),
    buf = actx.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const x = i / len;
      lp = lp * 0.55 + (Math.random() * 2 - 1) * 0.45; // darker tail
      d[i] = lp * Math.pow(1 - x, 2.6) * (i < sr * 0.012 ? i / (sr * 0.012) : 1);
    }
  }
  return buf;
}
