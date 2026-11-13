import { describe, expect, it } from 'vitest';

import { BarEditor, DEFAULT_SETTINGS, PartSession, asciiTab, editedXml, parseMusicXml, type Part } from '../src';
import { q, score } from './helpers';

// A melody in a middle register, so most notes can be played in several places.
const bars = [
  q('E4') + q('G4') + q('A4') + q('B4'),
  q('C5') + q('B4') + q('A4') + q('G4'),
  q('E4') + q('F#4') + q('G4') + q('A4'),
  q('B4', { dur: 4, type: 'whole' }),
];
const fresh = () => {
  const s = parseMusicXml(score({ clef8vb: true, bars }));
  const ses = new PartSession(s.parts[0]);
  ses.setSettings(DEFAULT_SETTINGS);
  return { score: s, part: s.parts[0] as Part, ses };
};
const stringsOf = (ses: PartSession, mi: number) =>
  ses.part.notes.filter((n) => n.measure === mi).map((n) => ses.result.assign.get(n.id)!.s);

describe('versions', () => {
  it('finds a different whole-piece fingering and can go back', () => {
    const { ses } = fresh();
    const first = [...ses.result.assign].map(([id, v]) => id + v.s).join();
    const msg = ses.anotherVersion();
    expect(msg).toMatch(/^Version 2: \d+ notes moved/);
    expect([...ses.result.assign].map(([id, v]) => id + v.s).join()).not.toBe(first);
    ses.goVersion(0);
    expect([...ses.result.assign].map(([id, v]) => id + v.s).join()).toBe(first);
    expect(ses.versions).toHaveLength(2);
  });

  it('starts over when the settings change, and a new tuning forgets chosen strings', () => {
    const { ses, part } = fresh();
    ses.anotherVersion();
    ses.chooseString(part.notes[0].id, 1);
    ses.setSettings({ ...DEFAULT_SETTINGS, style: 'easy' });
    expect(ses.versions).toHaveLength(1);
    expect(ses.locks.size).toBe(1);
    ses.setSettings({ ...DEFAULT_SETTINGS, style: 'easy', tuning: 'dropD' });
    expect(ses.locks.size).toBe(0);
  });
});

describe('one bar', () => {
  it('↻ gives the bar another fingering and leaves the other bars alone', () => {
    const { ses } = fresh();
    const before = [0, 1, 2, 3].map((mi) => stringsOf(ses, mi));
    const msg = ses.nextBarVariant(1);
    expect(msg).toMatch(/^Bar 2: fingering 2/);
    expect(stringsOf(ses, 1)).not.toEqual(before[1]);
    expect(stringsOf(ses, 0)).toEqual(before[0]);
    expect(stringsOf(ses, 2)).toEqual(before[2]);
    expect(ses.customBars()).toEqual(new Set([1]));
  });

  it('× brings the bar back to the app’s choice', () => {
    const { ses } = fresh();
    const before = stringsOf(ses, 1);
    ses.nextBarVariant(1);
    ses.resetBar(1);
    expect(stringsOf(ses, 1)).toEqual(before);
    expect(ses.customBars().size).toBe(0);
  });

  it('re-fits the following bars when asked to', () => {
    const { ses } = fresh();
    ses.follow = 2;
    expect(ses.nextBarVariant(0)).toMatch(/bars 2–3 re-fitted/);
  });
});

describe('one note', () => {
  it('plays a note on the string the user chose', () => {
    const { ses, part } = fresh();
    const n = part.notes[0]; // E4
    expect(ses.chooseString(n.id, 2)).toMatch(/^E4 moved to string 3/);
    expect(ses.result.assign.get(n.id)).toEqual({ s: 2, f: 9 });
    ses.unlock(n.id);
    expect(ses.locks.has(n.id)).toBe(false);
  });

  it('fixes a pitch and undoes it', () => {
    const { ses, part } = fresh();
    const n = part.notes[1];
    const midi = n.midi;
    ses.editPitch(n.id, 1);
    expect(n.midi).toBe(midi + 1);
    ses.deleteNote(part.notes[2].id);
    expect(ses.result.assign.has(part.notes[2].id)).toBe(false);
    expect(ses.undo()).toBe(true);
    expect(part.notes[2].deleted).toBe(false);
    ses.undo();
    expect(n.midi).toBe(midi);
    expect(ses.undo()).toBe(false);
  });
});

describe('saving choices', () => {
  it('restores the exact fingering, chosen strings, pitch fixes and added notes', () => {
    const a = fresh();
    a.ses.nextBarVariant(1);
    a.ses.chooseString(a.part.notes[0].id, 2);
    a.ses.editPitch(a.part.notes[5].id, -1);
    new BarEditor(a.ses, 3, () => DEFAULT_SETTINGS).add(0, 2, 0, 'step'); // open high e on beat 2 of the last bar
    const saved = JSON.parse(JSON.stringify(a.ses.toSaved()));

    const b = fresh();
    b.ses = new PartSession(b.part);
    b.ses.restore(saved);
    b.ses.setSettings(DEFAULT_SETTINGS);
    expect(b.part.notes.length).toBe(a.part.notes.length);
    expect(b.part.notes[5].midi).toBe(a.part.notes[5].midi);
    for (const n of a.part.notes) expect(b.ses.result.assign.get(n.id), n.id).toEqual(a.ses.result.assign.get(n.id));
  });

  it('ignores choices for notes that no longer exist', () => {
    const { part } = fresh();
    const ses = new PartSession(part);
    ses.restore({ locks: [['gone', { s: 1, src: 'note' }]], pins: [['gone', 2]], edits: [['gone', 1, false]], added: [], assign: null });
    ses.setSettings(DEFAULT_SETTINGS);
    expect(ses.locks.size).toBe(0);
  });
});

describe('bar editor', () => {
  it('adds, removes and copies notes on a grid, with undo', () => {
    const { ses } = fresh();
    const ed = new BarEditor(ses, 3, () => DEFAULT_SETTINGS); // bar 4: a whole note
    expect(ed.grid).toBe(2);
    expect(ed.slots()).toHaveLength(8);
    expect(ed.beatAt(2)).toBe(2);
    ed.add(1, 2, 3, 'beat'); // D4 on the B string at beat 2
    const cells = ed.cells();
    expect(cells[1][2].fret).toBe(3);
    expect(cells[1][2].note!.added).toBe(true);
    expect(ed.addedCount()).toBe(1);
    expect(ed.copyBeat(1, 3)).toBe(1);
    expect(ed.addedCount()).toBe(2);
    ed.undo();
    expect(ed.addedCount()).toBe(1);
    const whole = ses.part.notes.find((n) => n.measure === 3 && !n.added)!;
    ed.remove(whole.id);
    expect(whole.deleted).toBe(true);
    ed.undo();
    expect(whole.deleted).toBe(false);
  });
});

describe('exports', () => {
  it('writes pitch fixes, deletions and added notes into the MusicXML', () => {
    const { score: s, ses, part } = fresh();
    const original = score({ clef8vb: true, bars });
    expect(editedXml(s, original)).toBe(original); // nothing changed: the file as it was
    ses.editPitch(part.notes[0].id, 1); // E4 -> F4
    ses.deleteNote(part.notes[1].id);
    new BarEditor(ses, 3, () => DEFAULT_SETTINGS).add(0, 4, 0, 'step');
    const xml = editedXml(s, original);
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const notes = Array.from(doc.querySelectorAll('note'));
    expect(notes[0].querySelector('step')!.textContent).toBe('F');
    expect(notes[1].getAttribute('print-object')).toBe('no');
    expect(doc.querySelectorAll('note voice').length).toBe(14);
    expect(Array.from(doc.querySelectorAll('voice')).some((v) => v.textContent === '9')).toBe(true);
    // re-reading the edited file gives the same pitches
    expect(parseMusicXml(xml).parts[0].notes[0].midi).toBe(part.notes[0].midi);
  });

  it('writes text tab with one line per string', () => {
    const { ses, part } = fresh();
    const txt = asciiTab(part, ses.result, 'standard', 'Test');
    const lines = txt.split('\n');
    expect(lines[0]).toBe('Test');
    expect(lines.slice(2, 8).map((l) => l.slice(0, 3))).toEqual(['e |', 'B |', 'G |', 'D |', 'A |', 'E |']);
    expect(lines[2].split('|').length - 2).toBe(4); // four bars
  });
});
