// The score as MusicXML text with the user's pitch fixes, deletions and added notes written in
// (for the sheet music view). Ported from the original app.

import { kid, kids, positive } from './dom';
import type { Score } from './types';

const SHARP: [string, number][] = [['C', 0], ['C', 1], ['D', 0], ['D', 1], ['E', 0], ['F', 0], ['F', 1], ['G', 0], ['G', 1], ['A', 0], ['A', 1], ['B', 0]]; // prettier-ignore
const FLAT: [string, number][] = [['C', 0], ['D', -1], ['D', 0], ['E', -1], ['E', 0], ['F', 0], ['G', -1], ['G', 0], ['A', -1], ['A', 0], ['B', -1], ['B', 0]]; // prettier-ignore
const TYPES: [number, string][] = [[4, 'whole'], [2, 'half'], [1, 'quarter'], [0.5, 'eighth'], [0.25, '16th'], [0.125, '32nd']]; // prettier-ignore

function noteType(q: number): { type: string; dot?: boolean; triplet?: boolean } | null {
  for (const [v, t] of TYPES) {
    if (Math.abs(q - v) < 1e-6) return { type: t };
    if (Math.abs(q - v * 1.5) < 1e-6) return { type: t, dot: true };
    if (Math.abs(q - (v * 2) / 3) < 1e-6) return { type: t, triplet: true };
  }
  return null;
}

// What each note element looked like in the file, so edits can be undone and redone cleanly.
interface Original {
  pitch: Element;
  acc: Element | null;
  accNext: ChildNode | null;
  po: string | null;
}
const originals = new WeakMap<Element, Original>();
const addedEls = new WeakSet<Element>();

/** Notes added in the bar editor, as <note>s placed with forward/backup at the start of their bar. */
function writeAddedNotes(score: Score): void {
  const doc = score.doc;
  for (const el of Array.from(doc.querySelectorAll('note, forward, backup'))) if (addedEls.has(el)) el.remove();
  score.parts.forEach((p) => {
    const added = p.notes.filter((n) => n.added && !n.deleted);
    if (!added.length) return;
    const partEl = Array.from(doc.querySelectorAll('score-partwise > part')).find((x) => x.getAttribute('id') === p.id);
    if (!partEl) return;
    const ms = kids(partEl, 'measure');
    let divisions = 1;
    const divs = ms.map((m) => {
      for (const a of kids(m, 'attributes')) divisions = positive(a, 'divisions', divisions);
      return divisions;
    });
    for (const n of added) {
      const m = ms[n.measure];
      if (!m) continue;
      const dv = divs[n.measure],
        at = Math.round((n.start - p.measures[n.measure].start) * dv),
        dur = Math.round((n.end - n.start) * dv);
      if (dur <= 0) continue;
      const NS = m.namespaceURI;
      const mk = (t: string, v?: string | number) => {
        const e = doc.createElementNS(NS, t);
        if (v != null) e.textContent = String(v);
        return e;
      };
      const w = n.written,
        [step, alter] = SHARP[((w % 12) + 12) % 12];
      const note = mk('note'),
        pitch = mk('pitch');
      pitch.append(mk('step', step));
      if (alter) pitch.append(mk('alter', alter));
      pitch.append(mk('octave', Math.floor(w / 12) - 1));
      note.append(pitch, mk('duration', dur), mk('voice', '9'));
      const ty = noteType(n.end - n.start);
      if (ty) {
        note.append(mk('type', ty.type));
        if (ty.dot) note.append(mk('dot'));
        if (ty.triplet) {
          const tm = mk('time-modification');
          tm.append(mk('actual-notes', 3), mk('normal-notes', 2));
          note.append(tm);
        }
      }
      note.append(mk('stem', 'down'));
      // jump to the note's place from the start of the bar, play it, and jump back
      const first = Array.from(m.children).find((c) => c.tagName !== 'attributes' && c.tagName !== 'print');
      const seq: Element[] = [];
      if (at > 0) {
        const f = mk('forward');
        f.append(mk('duration', at));
        seq.push(f);
      }
      seq.push(note);
      const b = mk('backup');
      b.append(mk('duration', at + dur));
      seq.push(b);
      for (const e of seq) {
        addedEls.add(e);
        m.insertBefore(e, first || null);
      }
    }
  });
}

/** MusicXML with the user's changes. Returns `original` untouched when nothing was changed or repaired. */
export function editedXml(score: Score, original: string): string {
  const changed = score.parts.some((p) => p.notes.some((n) => n.edit || n.deleted || n.added));
  if (!changed && !score.tripletsFixed) return original;
  const doc = score.doc;
  for (const p of score.parts)
    for (const n of p.notes)
      for (const el of n.els || []) {
        const pitch = kid(el, 'pitch');
        if (!pitch) continue;
        // put the note back the way the file had it, then apply the current change
        if (!originals.has(el)) {
          const acc = kid(el, 'accidental');
          originals.set(el, { pitch: pitch.cloneNode(true) as Element, acc, accNext: acc && acc.nextSibling, po: el.getAttribute('print-object') });
        }
        const o = originals.get(el)!;
        el.replaceChild(o.pitch.cloneNode(true), pitch);
        if (o.acc && !o.acc.parentNode) el.insertBefore(o.acc, o.accNext && o.accNext.parentNode === el ? o.accNext : null);
        if (o.po == null) el.removeAttribute('print-object');
        else el.setAttribute('print-object', o.po);
        if (n.deleted) {
          el.setAttribute('print-object', 'no');
          continue;
        }
        if (!n.edit) continue;
        const w = n.written + n.edit,
          [step, alter] = (n.flat ? FLAT : SHARP)[((w % 12) + 12) % 12];
        const np = doc.createElementNS(pitch.namespaceURI, 'pitch');
        const add = (t: string, v: string | number) => {
          const e = doc.createElementNS(pitch.namespaceURI, t);
          e.textContent = String(v);
          np.appendChild(e);
        };
        add('step', step);
        if (alter) add('alter', alter);
        add('octave', Math.floor(w / 12) - 1);
        el.replaceChild(np, kid(el, 'pitch')!);
        if (o.acc && o.acc.parentNode) o.acc.remove();
      }
  writeAddedNotes(score);
  return new XMLSerializer().serializeToString(doc);
}
