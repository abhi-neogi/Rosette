// Building small MusicXML scores for tests.

export interface NoteSpec {
  pitch?: string; // "E4", "F#3", "Bb2"; omit for a rest
  dur: number; // in divisions
  type?: string; // "quarter", "eighth"...
  chord?: boolean;
  voice?: string;
  beam?: 'begin' | 'continue' | 'end';
  tie?: 'start' | 'stop';
  triplet?: boolean;
  extra?: string; // raw XML inside <note>
}

export function note(n: NoteSpec): string {
  let pitch = '<rest/>';
  if (n.pitch) {
    const m = /^([A-G])([#b]?)(-?\d)$/.exec(n.pitch)!;
    const alter = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
    pitch = `<pitch><step>${m[1]}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${m[3]}</octave></pitch>`;
  }
  return (
    `<note>${n.chord ? '<chord/>' : ''}${pitch}<duration>${n.dur}</duration>` +
    (n.tie ? `<tie type="${n.tie}"/>` : '') +
    `<voice>${n.voice || '1'}</voice><type>${n.type || 'quarter'}</type>` +
    (n.triplet ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : '') +
    (n.beam ? `<beam number="1">${n.beam}</beam>` : '') +
    (n.tie ? `<notations><tied type="${n.tie}"/></notations>` : '') +
    (n.extra || '') +
    `</note>`
  );
}

export interface ScoreSpec {
  divisions?: number;
  beats?: number;
  beatType?: number;
  /** treble clef with an "8" below (sounds as written) instead of plain treble */
  clef8vb?: boolean;
  partName?: string;
  title?: string;
  /** per bar: inner XML (notes, backups, directions); bar i can also carry an <attributes> */
  bars: string[];
}

export function score(s: ScoreSpec): string {
  const attrs =
    `<attributes><divisions>${s.divisions ?? 1}</divisions><key><fifths>0</fifths></key>` +
    `<time><beats>${s.beats ?? 4}</beats><beat-type>${s.beatType ?? 4}</beat-type></time>` +
    `<clef><sign>G</sign><line>2</line>${s.clef8vb ? '<clef-octave-change>-1</clef-octave-change>' : ''}</clef></attributes>`;
  const bars = s.bars.map((b, i) => `<measure number="${i + 1}">${i === 0 ? attrs : ''}${b}</measure>`).join('');
  return (
    `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1">` +
    (s.title ? `<work><work-title>${s.title}</work-title></work>` : '') +
    `<part-list><score-part id="P1"><part-name>${s.partName ?? 'Guitar'}</part-name></score-part></part-list>` +
    `<part id="P1">${bars}</part></score-partwise>`
  );
}

/** A minimal .mxl (zip) holding one file, deflated, to test the zip reader. */
export async function zipOf(name: string, text: string): Promise<ArrayBuffer> {
  const enc = new TextEncoder();
  const raw = enc.encode(text);
  const deflated = new Uint8Array(
    await new Response(new Response(raw).body!.pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer(),
  );
  const nameB = enc.encode(name);
  const local = new Uint8Array(30 + nameB.length + deflated.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(8, 8, true); // deflate
  lv.setUint32(18, deflated.length, true);
  lv.setUint32(22, raw.length, true);
  lv.setUint16(26, nameB.length, true);
  local.set(nameB, 30);
  local.set(deflated, 30 + nameB.length);
  const central = new Uint8Array(46 + nameB.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(10, 8, true);
  cv.setUint32(20, deflated.length, true);
  cv.setUint32(24, raw.length, true);
  cv.setUint16(28, nameB.length, true);
  cv.setUint32(42, 0, true); // local header offset
  central.set(nameB, 46);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, local.length, true);
  const out = new Uint8Array(local.length + central.length + end.length);
  out.set(local, 0);
  out.set(central, local.length);
  out.set(end, local.length + central.length);
  return out.buffer;
}

export const q = (pitch: string, extra: Partial<NoteSpec> = {}) => note({ pitch, dur: 1, ...extra });
