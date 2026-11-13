// A plucked string, synthesised (Karplus–Strong: a burst of noise through a short, slowly damped delay line).
// Light enough for the landing page and the guide, where loading the sampled guitar would be overkill.

let ac: AudioContext | null = null;

/** Must follow a tap or click (browsers only allow sound after one). */
export function pluck(freq: number, gain = 1) {
  try {
    ac ??= new AudioContext();
  } catch {
    return;
  }
  if (ac.state === 'suspended') void ac.resume();
  const sr = ac.sampleRate,
    n = Math.floor(sr * 2.3),
    buf = ac.createBuffer(1, n, sr),
    d = buf.getChannelData(0);
  const p = Math.max(2, Math.round(sr / freq)),
    ring = new Float32Array(p);
  for (let i = 0; i < p; i++) ring[i] = Math.random() * 2 - 1;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const j = i % p,
      v = 0.996 * 0.5 * (ring[j] + ring[(j + 1) % p]);
    ring[j] = v;
    prev = prev * 0.22 + v * 0.78; // a gentle low-pass: nylon, not steel
    d[i] = prev;
  }
  const src = ac.createBufferSource(),
    g = ac.createGain();
  g.gain.value = 0.26 * gain;
  src.buffer = buf;
  src.connect(g).connect(ac.destination);
  src.start();
}

export const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
/** Sounding pitch of strings 1–6 (E4 B3 G3 D3 A2 E2). */
export const OPEN_STRINGS = [64, 59, 55, 50, 45, 40];
