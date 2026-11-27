// @rosette/core: the music logic, shared by the web app and (later) the phone apps. No UI, no network.

export * from './musicxml/types';
export { loadMusicXml } from './musicxml/zip';
export { parseMusicXml, applyOctave, type ParseOptions } from './musicxml/parse';
export { fixImpliedTriplets, fixTimeSignatures } from './musicxml/repairs';
export { mergeReadings } from './musicxml/merge';
export { guitarParts, barsToCheck } from './musicxml/parts';

export * from './fingering/engine';
export * from './tab/layout';
export * from './playback/expression';
export { editedXml } from './musicxml/edit';
export { asciiTab } from './tab/ascii';
export * from './editing/session';
export * from './editing/barEditor';
export * from './practice/metronome';
export * from './practice/log';
export * from './practice/catalog';
export * from './generator/theory';
export * from './generator/patterns';
export * from './generator/fingering';
export * from './generator/scaleInfo';
export * from './generator/staff';
export * from './listen/dsp';
export * from './listen/hear';
export * from './listen/grade';
export * from './listen/latency';
export * from './listen/wav';
export * from './listen/rate';
export * from './listen/learning';
export * from './practice/progress';
export * from './practice/messages';
export * from './library/videoSync';
export * from './library/bookSplit';
export * from './listen/webm';
