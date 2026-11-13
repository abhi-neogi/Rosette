// The greats of the classical guitar, for the landing page. `q` is the composer's name on IMSLP (Find music).

export interface Great {
  name: string;
  short: string;
  born: number;
  died: number;
  from: string;
  line: string;
  works: string[];
  q: string;
  seed: number;
  /** a link to the practice room instead of Find music */
  practice?: boolean;
}

export const GREATS: Great[] = [
  { name: 'Fernando Sor', short: 'Sor', born: 1778, died: 1839, from: 'Barcelona · Paris · London',
    line: 'Brought the guitar into the classical era. His studies are still where most players learn to sing on the instrument.',
    works: ['Variations on a Theme of Mozart, Op. 9', 'Études, Op. 6 & 35', 'Méthode pour la guitare'], q: 'Sor, Fernando', seed: 3 },
  { name: 'Mauro Giuliani', short: 'Giuliani', born: 1781, died: 1829, from: 'Bisceglie · Vienna',
    line: 'Virtuoso star of Beethoven’s Vienna. Brilliant concertos, and the 120 right-hand studies that still train arpeggio technique.',
    works: ['120 Studies, Op. 1', 'Concerto No. 1, Op. 30', 'Rossiniane'], q: 'Giuliani, Mauro', seed: 5 },
  { name: 'Francisco Tárrega', short: 'Tárrega', born: 1852, died: 1909, from: 'Vila-real · Barcelona',
    line: 'The father of modern classical guitar technique. Romantic miniatures that every guitarist plays sooner or later.',
    works: ['Recuerdos de la Alhambra', 'Lágrima', 'Adelita', 'Capricho árabe'], q: 'Tárrega, Francisco', seed: 8 },
  { name: 'Agustín Barrios', short: 'Barrios', born: 1885, died: 1944, from: 'Paraguay · Latin America',
    line: 'Paraguayan poet of the guitar and one of the first guitarists to record. Music of great lyric and technical sweep.',
    works: ['La Catedral', 'Un sueño en la floresta', 'Julia Florida'], q: 'Barrios Mangoré, Agustín', seed: 11 },
  { name: 'Heitor Villa-Lobos', short: 'Villa-Lobos', born: 1887, died: 1959, from: 'Rio de Janeiro · Paris',
    line: 'Brazil’s great composer gave the guitar its modern études, mixing Bach, chôro street music and bold new harmony.',
    works: ['12 Études', '5 Preludes', 'Chôros No. 1'], q: 'Villa-Lobos, Heitor', seed: 6 },
  { name: 'Andrés Segovia', short: 'Segovia', born: 1893, died: 1987, from: 'Linares · the world',
    line: 'Took the guitar from the parlour to the great concert halls, and drew new music from Ponce, Torroba and Castelnuovo-Tedesco.',
    works: ['Bach transcriptions', 'Diatonic major & minor scales'], q: 'Segovia, Andrés', seed: 9, practice: true },
  { name: 'Ida Presti', short: 'Presti', born: 1924, died: 1967, from: 'Suresnes · Paris',
    line: 'A child prodigy, then half of the Presti–Lagoya duo. Celebrated for a tone and agility few players have matched.',
    works: ['Presti–Lagoya duo', 'Études & duo works'], q: 'Presti, Ida', seed: 4 },
  { name: 'Julian Bream', short: 'Bream', born: 1933, died: 2020, from: 'London',
    line: 'Revived the lute and asked Britten, Walton and others for new guitar music, widening the repertoire for a generation.',
    works: ['Britten: Nocturnal (premiere)', 'Lute revival'], q: 'Bream, Julian', seed: 7 },
]; // prettier-ignore
