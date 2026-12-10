// Reading MusicXML into parts, bars and notes. Tied notes become one note; times are in quarter notes.

import { kid, kids, num, positive, txt } from './dom';
import { mergeReadings } from './merge';
import { fixImpliedTriplets, fixTimeSignatures, setOpeningTime } from './repairs';
import type { Articulation, Expression, Measure, Note, OctaveMode, Part, Score, Segment } from './types';

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const UNIT: Record<string, number> = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25 };

export interface ParseOptions {
  /** The score came from recognition: repair time signatures, implied triplets and short voices. */
  repair?: boolean;
  /** Set false to skip the triplet and time-signature repairs (for comparison). */
  triplets?: boolean;
  /** Other readings of the same PDF; the best version of each bar is used. */
  alternates?: string[];
  /** The time signature the piece starts in, when the file has it wrong (set by the reader, from the printed
   * score): it replaces the opening one before anything else is read or repaired. */
  time?: { beats: number; beatType: number } | null;
}

export function parseMusicXml(xml: string, opts: ParseOptions = {}): Score {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('This file is not valid MusicXML');
  if (opts.time)
    for (const m of Array.from(doc.querySelectorAll('score-partwise > part > measure:first-of-type')))
      setOpeningTime(doc, m, opts.time.beats, opts.time.beatType);
  const timesFixed = opts.repair && opts.triplets !== false ? fixTimeSignatures(doc) : 0;
  const tripletsFixed = opts.repair && opts.triplets !== false ? fixImpliedTriplets(doc) : 0;
  const barsFromOthers = opts.repair && opts.alternates ? mergeReadings(doc, opts.alternates) : 0;
  const score = doc.documentElement;
  if (score.tagName === 'score-timewise') throw new Error('Timewise MusicXML is not supported; please export as partwise');
  const title = (doc.querySelector('work > work-title') || doc.querySelector('movement-title'))?.textContent || '';
  const creditTitle = Array.from(doc.querySelectorAll('credit')).find(
    (c) => c.querySelector('credit-type')?.textContent === 'title',
  );
  const composer = doc.querySelector('identification > creator[type="composer"]')?.textContent || '';

  const info: Record<string, { name: string; prog: number | null; sound: string }> = {};
  for (const sp of Array.from(doc.querySelectorAll('part-list > score-part'))) {
    const id = sp.getAttribute('id') || '';
    const prog = num(kid(sp, 'midi-instrument'), 'midi-program', null);
    const sound = sp.querySelector('instrument-sound')?.textContent || '';
    info[id] = { name: txt(sp, 'part-name', '') || txt(sp, 'part-abbreviation', '') || id, prog, sound };
  }

  const parts: Part[] = [];
  let partIdx = 0;
  // the first tempo marking in the score, in quarter notes per minute
  let tempo: { bpm: number; text: string } | null = null;
  function readTempo(el: Element) {
    if (tempo) return;
    const met = el.querySelector('metronome');
    const pm = met ? parseFloat(txt(met, 'per-minute', '')) : NaN;
    const unit = met ? UNIT[txt(met, 'beat-unit', 'quarter')] : undefined;
    const words = [...el.querySelectorAll('words')]
      .map((w) => (w.textContent || '').trim())
      .filter(Boolean)
      .join(' ');
    if (pm > 0 && unit) tempo = { bpm: Math.round(pm * unit * (kid(met, 'beat-unit-dot') ? 1.5 : 1)), text: words };
    else {
      const snd = el.tagName === 'sound' ? el : el.querySelector('sound[tempo]');
      const t = snd ? parseFloat(snd.getAttribute('tempo') || '') : NaN;
      if (t > 0) tempo = { bpm: Math.round(t), text: words };
    }
  }

  for (const p of kids(score, 'part')) {
    partIdx++;
    const id = p.getAttribute('id') || '';
    const meta = info[id] || { name: id, prog: null, sound: '' };
    const measures: Measure[] = [];
    const notes: Note[] = [];
    let divisions = 1,
      beats = 4,
      beatType = 4,
      fifths = 0;
    const clefOctave: Record<string, number> = {},
      tabStaff: Record<string, boolean> = {};
    let transposeOct = 0,
      transposeChrom = 0,
      hasTranspose = false;
    let mStart = 0,
      nid = 0;
    const usedIds = new Set<string>();
    const openTies = new Map<string, Note>();
    // expression for playback: dynamics, hairpins and words ("rit.", "a tempo", "cresc.") at score times
    const expr: Expression = { dyn: [], wedges: [], words: [] };
    const openSlurs = new Set<string>();
    for (const m of kids(p, 'measure')) {
      let cur = 0,
        maxCur = 0,
        lastOnset = 0;
      const mIndex = measures.length;
      const mNum = m.getAttribute('number') || String(mIndex + 1);
      const implicit = m.getAttribute('implicit') === 'yes';
      let repeat: string | null = null,
        ending: string | null = null;
      const words: string[] = [];
      type Track = { onset?: number; items?: { note: Note; seg: Segment }[]; rest?: boolean };
      const vLast: Record<string, Track> = {}; // voice -> the notes it's sounding now
      const vEnd: Record<string, number> = {}; // voice -> furthest point it reaches (divisions)
      for (const el of Array.from(m.children)) {
        const tag = el.tagName;
        if (tag === 'attributes') {
          divisions = positive(el, 'divisions', divisions);
          const key = kid(el, 'key');
          if (key) fifths = num(key, 'fifths', fifths);
          const time = kid(el, 'time');
          if (time) {
            beats = positive(time, 'beats', beats);
            beatType = positive(time, 'beat-type', beatType);
          }
          for (const c of kids(el, 'clef')) {
            const st = c.getAttribute('number') || '1';
            clefOctave[st] = num(c, 'clef-octave-change', 0);
            tabStaff[st] = txt(c, 'sign', '') === 'TAB';
          }
          const tr = kid(el, 'transpose');
          if (tr) {
            hasTranspose = true;
            transposeOct = num(tr, 'octave-change', 0);
            transposeChrom = num(tr, 'chromatic', 0);
          }
        } else if (tag === 'backup') {
          cur -= num(el, 'duration', 0);
        } else if (tag === 'forward') {
          cur += num(el, 'duration', 0);
          maxCur = Math.max(maxCur, cur);
        } else if (tag === 'barline') {
          const r = kid(el, 'repeat');
          if (r) repeat = (repeat ? repeat + ',' : '') + r.getAttribute('direction');
          const e = kid(el, 'ending');
          if (e && e.getAttribute('type') === 'start') ending = e.getAttribute('number');
        } else if (tag === 'direction') {
          for (const w of Array.from(el.querySelectorAll('words')))
            if ((w.textContent || '').trim()) words.push((w.textContent || '').trim());
          readTempo(el);
          const at = mStart + (cur + num(el, 'offset', 0)) / divisions;
          for (const d of Array.from(el.querySelectorAll('direction-type > dynamics > *')))
            expr.dyn.push({ t: at, mark: d.tagName === 'other-dynamics' ? (d.textContent || '').trim() : d.tagName });
          for (const w of Array.from(el.querySelectorAll('direction-type > wedge')))
            expr.wedges.push({ t: at, type: w.getAttribute('type') });
          for (const w of Array.from(el.querySelectorAll('direction-type > words')))
            if ((w.textContent || '').trim()) expr.words.push({ t: at, text: (w.textContent || '').trim() });
          const sd = el.querySelector('sound[dynamics]');
          if (sd && !el.querySelector('direction-type > dynamics'))
            expr.dyn.push({ t: at, pct: parseFloat(sd.getAttribute('dynamics') || '') });
        } else if (tag === 'sound') {
          readTempo(el);
        } else if (tag === 'note') {
          const isChord = !!kid(el, 'chord');
          const grace = !!kid(el, 'grace');
          const isCue = !!kid(el, 'cue');
          const dur = grace ? 0 : num(el, 'duration', 0);
          const onset = isChord ? lastOnset : cur;
          if (!isChord) {
            lastOnset = cur;
            cur += dur;
            maxCur = Math.max(maxCur, cur);
          }
          const pitch = kid(el, 'pitch');
          const staff = txt(el, 'staff', '1');
          const vkey = staff + '/' + txt(el, 'voice', '1');
          if (!grace && !isCue) {
            vEnd[vkey] = Math.max(vEnd[vkey] || 0, onset + dur);
            if (!pitch) vLast[vkey] = { rest: true };
            else if (!isChord || !vLast[vkey] || vLast[vkey].onset !== onset) vLast[vkey] = { onset, items: [] };
          }
          if (!pitch || isCue || tabStaff[staff]) continue;
          // slurs: a note inside a slur (not its first note) is played legato, without a new pluck
          const nts = el.querySelector('notations');
          const slurredIn = openSlurs.size > 0 || !!nts?.querySelector('technical > hammer-on, technical > pull-off');
          if (nts)
            for (const sl of Array.from(nts.querySelectorAll('slur'))) {
              const k = sl.getAttribute('number') || '1';
              if (sl.getAttribute('type') === 'stop') openSlurs.delete(k);
              else if (sl.getAttribute('type') === 'start') openSlurs.add(k);
            }
          let art: Articulation | null = null;
          if (nts) {
            const has = (q: string) => !!nts.querySelector(q);
            art = {
              accent: has('articulations > accent'),
              strong: has('articulations > strong-accent'),
              stacc: has('articulations > staccato, articulations > staccatissimo, articulations > spiccato'),
              ten: has('articulations > tenuto'),
              fermata: has('fermata'),
              arp: has('arpeggiate'),
            };
            for (const d of Array.from(nts.querySelectorAll('dynamics > *')))
              expr.dyn.push({ t: mStart + onset / divisions, mark: d.tagName });
            if (!Object.values(art).some(Boolean)) art = null;
          }
          const track = (note: Note, seg: Segment) => {
            if (!grace && vLast[vkey] && vLast[vkey].items) vLast[vkey].items!.push({ note, seg });
          };
          const written =
            12 * (num(pitch, 'octave', 4) + 1) + STEP[txt(pitch, 'step', 'C')] + Math.round(num(pitch, 'alter', 0));
          const voice = txt(el, 'voice', '1');
          const ties = kids(el, 'tie').map((t) => t.getAttribute('type'));
          for (const t of Array.from(el.querySelectorAll('notations > tied'))) ties.push(t.getAttribute('type'));
          const start = mStart + onset / divisions;
          const end = start + dur / divisions;
          const tkey = staff + ':' + written;
          const tech = el.querySelector('notations > technical');
          const given = tech && kid(tech, 'string') ? { s: num(tech, 'string', 1) - 1, f: num(tech, 'fret', 0) } : null;
          if (ties.includes('stop') && openTies.has(tkey)) {
            const n0 = openTies.get(tkey)!;
            if (Math.abs(n0.end - start) < 1e-3 || start > n0.start) {
              n0.end = Math.max(n0.end, end);
              const seg = { start, end, measure: mIndex };
              n0.segs.push(seg);
              track(n0, seg);
              n0.els!.push(el);
              if (!ties.includes('start')) openTies.delete(tkey);
              continue;
            }
          }
          // Stable id: part, bar, beat position, staff and pitch. Survives re-reading a corrected score.
          let nidStr =
            'p' + partIdx + 'm' + mIndex + 't' + Math.round((onset / divisions) * 480) + (grace ? 'g' : '') + 's' + staff + 'w' + written;
          if (usedIds.has(nidStr)) {
            let k = 2;
            while (usedIds.has(nidStr + 'x' + k)) k++;
            nidStr += 'x' + k;
          }
          usedIds.add(nidStr);
          const n: Note = {
            id: nidStr,
            legacyId: 'n' + partIdx + '_' + nid++,
            written,
            midi: written,
            flat: num(pitch, 'alter', 0) < 0,
            start,
            end: grace ? start + 0.05 : end,
            measure: mIndex,
            voice,
            staff,
            grace,
            given,
            segs: [{ start, end, measure: mIndex }],
          };
          if (art) n.art = art;
          if (slurredIn) n.slurred = true;
          Object.defineProperty(n, 'els', { value: [el], enumerable: false });
          notes.push(n);
          track(n, n.segs[0]);
          if (ties.includes('start')) openTies.set(tkey, n);
        }
      }
      const nominal = (beats * 4) / beatType;
      let len = maxCur / divisions;
      if (len <= 0) len = nominal;
      if (opts.repair && len < nominal - 1e-6 && mIndex > 0) len = nominal;
      let gap = 0; // longest stretch a voice was held over to the bar line with no other note starting in it
      if (opts.repair) {
        const endT = mStart + len;
        const onsets = notes
          .filter((n) => n.measure === mIndex || n.segs.some((sg) => sg.measure === mIndex))
          .map((n) => n.start)
          .filter((t) => t >= mStart - 1e-6);
        for (const v of Object.values(vLast)) {
          if (!v.items) continue;
          for (const { note, seg } of v.items) {
            if (seg.end < endT - 1e-6 && note.segs[note.segs.length - 1] === seg) {
              const from = seg.end;
              if (!onsets.some((t) => t >= from - 1e-6 && t < endT - 1e-6)) gap = Math.max(gap, endT - from);
              seg.end = endT;
              note.end = endT;
              note.repaired = true;
            }
          }
        }
      }
      // Signs that recognition went wrong here: a voice that runs past the bar line, or stops early.
      const over = Object.values(vEnd).some((e) => e / divisions > nominal + 1e-6) && !(mIndex === 0 && implicit);
      const beatQ = beatType === 8 && beats % 3 === 0 ? 1.5 : 4 / beatType;
      const suspect = over
        ? 'The notes in this bar add up to more than the time signature allows, so recognition may have merged or missed notes. Compare it with the score.'
        : gap >= beatQ - 1e-6 && mIndex > 0
          ? 'A voice in this bar stops ' +
            (gap >= 2 * beatQ - 1e-6 ? 'beats' : 'a beat') +
            ' early, so recognition probably missed some notes here. Compare it with the score.'
          : null;
      measures.push({ index: mIndex, number: mNum, start: mStart, length: len, beats, beatType, fifths, repeat, ending, words, implicit, suspect });
      mStart += len;
    }
    // grace notes: nudge before the main note
    for (const g of notes.filter((n) => n.grace)) {
      g.start -= 0.06;
      g.end = g.start + 0.05;
      g.segs[0].start = g.start;
    }

    const clefOct = Object.values(clefOctave)[0] || 0;
    parts.push({
      id,
      name: meta.name.replace(/\s+/g, ' ').trim(),
      prog: meta.prog,
      sound: meta.sound,
      measures,
      notes,
      clefOct,
      hasTranspose,
      transposeOct,
      transposeChrom,
      expr,
      guessGuitar:
        /guit|gtr|git|gt\./i.test(meta.name) || (meta.prog != null && meta.prog >= 25 && meta.prog <= 32) || /guitar/i.test(meta.sound),
      hasGiven: notes.some((n) => n.given),
    });
  }
  for (const part of parts) applyOctave(part, 'auto');
  const t = (title || creditTitle?.querySelector('credit-words')?.textContent || '').trim();
  return {
    doc,
    tempo,
    tripletsFixed: tripletsFixed + timesFixed + barsFromOthers,
    timesFixed,
    barsFromOthers,
    title: t,
    composer: composer.trim(),
    parts,
  };
}

/**
 * Guitar music is written an octave above where it sounds. Work out the offset and set each note's midi.
 * mode: 'auto' | 'written' (score in guitar notation) | 'sounding' (pitches already sound as written)
 */
export function applyOctave(part: Part, mode: OctaveMode): void {
  let off: number;
  if (mode === 'written') off = -12;
  else if (mode === 'sounding') off = 0;
  else {
    if (part.clefOct === -1) off = 0; // treble-8vb clef: pitches already sound
    else if (part.hasTranspose) off = 12 * part.transposeOct + part.transposeChrom;
    else off = -12; // plain treble clef guitar part
    if (part.hasTranspose && part.clefOct === -1) off = 0;
    const ps = part.notes.map((n) => n.written + off);
    if (ps.length) {
      const low = ps.filter((p) => p < 38).length / ps.length;
      if (low > 0.05) off += 12;
      else if (Math.min(...ps) >= 52 && Math.max(...ps) > 88) off -= 12;
    }
  }
  part.octaveMode = mode;
  part.offset = off;
  for (const n of part.notes) n.midi = n.written + off + (n.edit || 0);
}
