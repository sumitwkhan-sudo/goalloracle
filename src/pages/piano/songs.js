// Public-domain pieces, arranged for the laptop keyboard. The first five
// are here; five more, picked for fun, are in moresongs.js.
//
// Each piece is written as up to three voices:
//   R  right hand (the melody)
//   L  left hand  (bass / accompaniment)
//   F  fill       (extra harmony the app always plays for you; never shown)
//
// and comes with `lyrics`: the words each hand types to play its voice, one
// letter per note struck (see words.js). The words are made up for this
// page. They follow the music's phrasing, repeat where the music repeats,
// and use only that hand's own letters.
//
// The notes were converted from public-domain editions published by the
// Mutopia Project (mutopiaproject.org), then adapted to the three octaves
// a laptop keyboard can reach (G2-A5): bass notes below G2 are moved up an
// octave, and thick chords are thinned to at most two keys per hand. Where
// an arrangement departs from the score, the song's `arranged` field says how.

import { buildSong } from './notation';
import { MORE_SONGS } from './moresongs';

export const LEVELS = ['Beginner', 'Easy', 'Medium', 'Hard', 'Expert'];

// ── 1. Ode to Joy ────────────────────────────────────────────────────────
const ode = {
  id: 'ode-to-joy',
  title: 'Ode to Joy',
  composer: 'Beethoven',
  year: '1824',
  level: 1,
  bpm: 100,
  barBeats: 4,
  about: 'The big tune from Beethoven\u2019s Ninth. Nearly every note sits right next to the one before it.',
  tip: 'One bar, one little phrase: the first bar is "oh my". Type it like a sentence and skip the spaces.',
  lyrics: {
    right: `
      oh my oh my only joy
      oh my oh my only you
      i hum i jump i join you
      oh my oh my only you`,
    left: `
      dear dear
      dear dear
      dear sweet
      dear dear`,
  },
  source: { label: 'Mutopia Project \u2014 hymn setting, public domain', url: 'https://www.mutopiaproject.org/ftp/BeethovenLv/ode/' },
  arranged: 'Melody as in the hymn setting, moved to C major. The left hand is reduced to one bass note every two beats.',
  voices: [
    { role: 'R', unit: 1, src: `
      E5 E5 F5 G5 | G5 F5 E5 D5 | C5 C5 D5 E5 | E5:1.5 D5:.5 D5:2 |
      E5 E5 F5 G5 | G5 F5 E5 D5 | C5 C5 D5 E5 | D5:1.5 C5:.5 C5:2 |
      D5 D5 E5 C5 | D5 E5:.5 F5:.5 E5 C5 | D5 E5:.5 F5:.5 E5 D5 | C5 D5 G4:2 |
      E5 E5 F5 G5 | G5 F5 E5 D5 | C5 C5 D5 E5 | D5:1.5 C5:.5 C5:2 |` },
    { role: 'L', unit: 2, src: `
      C3 G3 | G2 B2 | C3 E3 | G2 G2 |
      C3 G3 | G2 B2 | C3 E3 | G2 C3 |
      G2 C3 | G2 C3 | G2 G#2 | A2:1 D3:1 G2 |
      C3 G3 | G2 B2 | C3 E3 | G2 C3:2~3 |` },
  ],
};

// ── 2. Gymnopédie No. 1 ──────────────────────────────────────────────────
const GA = 'G2:1~3 D4+F#4:2 |';
const GB = 'D3:1~3 C#4+F#4:2 |';
const GD = 'D3:1~3 G3+B3:2 |';
const GE = 'D3:1~3 E3+A3:2 |';
const GF = 'D3:1~3 F#3+A3:2 |';
const gymnopedie = {
  id: 'gymnopedie-1',
  title: 'Gymnop\u00e9die No. 1',
  composer: 'Satie',
  year: '1888',
  level: 2,
  bpm: 66,
  barBeats: 3,
  about: 'Slow, spacious and a little sad. The melody is only a handful of notes, with lots of room between them.',
  tip: 'Nothing here is fast: about one letter a second. Let each note ring before the next one.',
  lyrics: {
    right: `
      oh moon moon
      oh moon my moon
      oh you my joy
      oh moon my joy
      oh moon my only you`,
    left: `
      wave wave wave wave
      wave wave wave wave
      vast waters
      west breeze
      secret star
      seas at rest
      waves`,
  },
  source: { label: 'Mutopia Project \u2014 from the Dover edition, public domain', url: 'https://www.mutopiaproject.org/ftp/SatieE/gymnopedie_1/' },
  arranged: 'One pass through the piece with its final ending. The left hand plays the bass note and two notes of each chord; the app adds the rest of the chord and the low octave.',
  voices: [
    { role: 'R', unit: 1, src: `
      r:3 | r:3 | r:3 | r:3 |
      r F#5 A5 | G5 F#5 C#5 | B4 C#5 D5 | A4:3 |
      F#4:3~1 | r:3 | r:3 | r:3 |
      r F#5 A5 | G5 F#5 C#5 | B4 C#5 D5 | A4:3 |
      C#5:3 | F#5:3 | E4:3~8 | r:3 | r:3 |
      A4 B4 C5 | E5 D5 B4 | D5 C5 B4 | D5:3~5 | r:2 D5 |
      E5 F5 G5 | A5 C5 D5 | E5 D5 B4 | D5:3~5 | r:2 D5 |
      G5:3 | F5:3 | B4 C5 F5 | E5 D5 C5 | E5 D5 C5 | F4:3 | C5:3 | D5:3~6 |` },
    { role: 'L', unit: 1, src: `
      ${`${GA} ${GB} `.repeat(8)}
      F#3:1~3 C#4+F#4:2 | B2:1~3 D4+F#4:2 | E3:1~3 G3+B3:2 | E3:1~3 D4+G4:2 | D3:1~3 F3+A3:2 |
      A2:1~3 C4+E4:2 | ${GD} ${GD} ${GE} ${GF}
      D3:1~3 C4+F4:2 | D3:1~3 C4+E4:2 | ${GD} ${GE} ${GF}
      E3:1~3 E4+G4:2 | E3:1~3 D4+F4:2 | E3:1~3 C4+F4:2 | E3:1~3 C4+E4:2 | E3:1~3 C4+F4:2 |
      E3:1~3 A3+D4:1 D4+G4:1 | A2+G3:3 | A2+D3:3~6 |` },
    { role: 'F', unit: 1, src: `
      ${'r B3:2 | D2:1~3 A3:2 | '.repeat(8)}
      F#2:1~3 A3:2 | B1:1~3 B3:2 | E2:1~3 r:2 | E2:1~3 B3:2 | D2:1~3 D4:2 |
      A1:1~3 A3:2 | D2:1~3 E4:2 | D2:1~3 E4:2 | D2:1~3 C3+D4:2 | D2:1~3 C3+D4:2 |
      D2:1~3 A3:2 | D2:1~3 A3:2 | D2:1~3 E4:2 | D2:1~3 C3+D4:2 | D2:1~3 C3+D4:2 |
      E2:1~3 B3:2 | E2:1~3 A3+A4:2 | E2:1~3 A3:2 | E2:1~3 A4:2 | E2:1~3 A3+A4:2 |
      E2:1~3 r:1 B3:1 | C4+E4+A4:3 | D2+D4+F4+A4:3~6 |` },
  ],
};

// ── 3. Prelude in C (Well-Tempered Clavier, Book I) ──────────────────────
// Every bar is one five-note chord played as the same rolling figure twice:
// two left-hand notes that are held, then three right-hand notes, twice.
const PRELUDE_BARS = [
  'C4 E4 G4 C5 E5', 'C4 D4 A4 D5 F5', 'B3 D4 G4 D5 F5', 'C4 E4 G4 C5 E5',
  'C4 E4 A4 E5 A5', 'C4 D4 F#4 A4 D5', 'B3 D4 G4 D5 G5', 'B3 C4 E4 G4 C5',
  'A3 C4 E4 G4 C5', 'D3 A3 D4 F#4 C5', 'G3 B3 D4 G4 B4', 'G3 Bb3 E4 G4 C#5',
  'F3 A3 D4 A4 D5', 'F3 Ab3 D4 F4 B4', 'E3 G3 C4 G4 C5', 'E3 F3 A3 C4 F4',
  'D3 F3 A3 C4 F4', 'G2 D3 G3 B3 F4', 'C3 E3 G3 C4 E4',
];
const preludeL = PRELUDE_BARS.map((b) => {
  const [a, c] = b.split(' ');
  const half = `${a}:.25~2 ${c}:.25~1.75 r:1.5`;
  return `${half} ${half} |`;
}).join(' ');
const preludeR = PRELUDE_BARS.map((b) => {
  const [, , x, y, z] = b.split(' ');
  const half = `r:.5 ${x} ${y} ${z} ${x} ${y} ${z}`;
  return `${half} ${half} |`;
}).join(' ');
// One word per bar. The right hand types its word four times; the left hand
// types its word once, in two halves, a half before each pair.
const PRELUDE_RIGHT = 'hip hop pop mop lip yip nip pip pin inn ink imp oil ill nil ion you him mom'.split(' ');
const PRELUDE_LEFT = 'fast vast cast east save gave wave cave bear wear gear fear gate date rate fate rest west best'.split(' ');
const prelude = {
  id: 'prelude-in-c',
  title: 'Prelude in C',
  composer: 'J. S. Bach',
  year: '1722',
  level: 3,
  bpm: 60,
  barBeats: 4,
  about: 'One rolling pattern, over and over, with the notes changing underneath. Never two keys at once.',
  tip: 'Every bar is one short word. The right hand types its word four times; the left hand types its word in two halves.',
  lyrics: {
    right: [...PRELUDE_RIGHT.map((w) => `${w} ${w} ${w} ${w}`), 'joy'].join('\n'),
    left: [PRELUDE_LEFT.slice(0, 4), PRELUDE_LEFT.slice(4, 8), PRELUDE_LEFT.slice(8, 12), PRELUDE_LEFT.slice(12, 16), [...PRELUDE_LEFT.slice(16), 'be']]
      .map((row) => row.join(' ')).join('\n'),
  },
  source: { label: 'Mutopia Project \u2014 BWV 846, public domain', url: 'https://www.mutopiaproject.org/ftp/BachJS/BWV846/wtk1-prelude1/' },
  arranged: 'The first 19 bars exactly as written, closing on a rolled C chord where the original carries on.',
  voices: [
    { role: 'L', unit: 0.25, src: `${preludeL} C3:.25~4 G3:.25~3.75 r:3.5 |` },
    { role: 'R', unit: 0.25, src: `${preludeR} r:.5 E4:.25~3.5 G4:.25~3.25 C5:.25~3 r:2.75 |` },
  ],
};

// ── 4. Für Elise ─────────────────────────────────────────────────────────
// 3/8 time: a bar is one and a half beats. Starts with a two-note pickup.
const ELISE_THEME_R = `
  E5 D#5 E5 B4 D5 C5 | A4:.5 r C4 E4 A4 | B4:.5 r E4 G#4 B4 | C5:.5 r E4 E5 D#5 |
  E5 D#5 E5 B4 D5 C5 | A4:.5 r C4 E4 A4 | B4:.5 r E4 C5 B4 |`;
const ELISE_THEME_L = `
  r:1.5 | A2 E3 A3 r:.75 | E3 G#3 B3 r:.75 | A2 E3 A3 r:.75 |
  r:1.5 | A2 E3 A3 r:.75 | E3 G#3 B3 r:.75 |`;
const elise = {
  id: 'fur-elise',
  title: 'F\u00fcr Elise',
  composer: 'Beethoven',
  year: '1810',
  level: 4,
  bpm: 60,
  barBeats: 1.5,
  pickup: 0.5,
  pulse: 0.5,
  about: 'The one everybody knows. The hands take turns, so you are almost never pressing two keys at once.',
  tip: 'The famous wobble is the word "only", and it always falls onto "you".',
  lyrics: {
    right: `
      only you oh pink moon
      o only you oh pink noon
      only you oh pink moon
      o only you oh pink noon
      join lily lily lily
      oh joy only only
      only you oh pink moon
      o only you oh pink noon`,
    left: `
      sea far sea sea far sea
      sea far sea sea far sea
      eve saw sea far
      sea far sea sea far sea`,
  },
  source: { label: 'Mutopia Project \u2014 from Breitkopf & H\u00e4rtel 1888, public domain', url: 'https://www.mutopiaproject.org/ftp/BeethovenLv/WoO59/fur_Elise_WoO59/' },
  arranged: 'The whole opening section, first part repeated as written. The lowest E in the left hand is out of reach, so that figure starts an octave up, and the single high E in the link passage is played an octave lower.',
  voices: [
    { role: 'R', unit: 0.25, src: `
      E5 D#5 | ${ELISE_THEME_R} A4:.5 r r E5 D#5 |
      ${ELISE_THEME_R} A4:.5 r B4 C5 D5 |
      E5:.75 G4 F5 E5 | D5:.75 F4 E5 D5 | C5:.75 E4 D5 C5 | B4:.5 r E4 E5 E4 |
      E5 E4 E5 D#5 E5 D#5 | E5 D#5 E5 D#5 E5 D#5 |
      ${ELISE_THEME_R} A4:1.5~2.5 |` },
    { role: 'L', unit: 0.25, hold: 1, src: `
      r:.5 | ${ELISE_THEME_L} A2 E3 A3 r:.75 |
      ${ELISE_THEME_L} A2 E3 A3 r:.75 |
      C3 G3 C4 r:.75 | G2 G3 B3 r:.75 | A2 E3 A3 r:.75 | E3 B3 E4 r:.75 |
      r:1.5 | r:1.5 |
      ${ELISE_THEME_L} A2 E3 A3:.25~2.5 r:.75 |` },
  ],
};

// ── 5. Canon in D ────────────────────────────────────────────────────────
// Eight bass notes repeat for the whole piece while the tune above gets
// busier each time round. Played in C, which keeps it clear of black notes.
// The fill voice is the "second violin": it plays the line you played one
// round earlier, which is what makes it a canon.
const CANON_BASS = 'C3 G2 A2 E3 | F3 C3 F3 G3 |';
const CANON_ONE = 'E5 D5 C5 B4 | A4 G4 A4 B4 |';
const CANON_TWO = 'C5 B4 A4 G4 | F4 E4 F4 D4 |';
const canon = {
  id: 'canon-in-d',
  title: 'Canon in D',
  composer: 'Pachelbel',
  year: 'c. 1680',
  level: 5,
  bpm: 50,
  barBeats: 4,
  about: 'Starts with one slow note at a time and builds, round by round, to the famous fast run.',
  tip: 'It starts one slow letter at a time. The fast run is short everyday words, so let them roll off your fingers.',
  lyrics: {
    right: `
      holy hymn
      pink lily
      i join you oh my only
      hip hop pink lily
      you pop upon hill
      hip hop lily pool
      you pop pink moon
      holy union`,
    left: `
      we are wed
      we are wed
      we are wed
      we are wed
      we are wed
      ever after`,
  },
  source: { label: 'Pachelbel\u2019s original violin and bass lines, public domain', url: 'https://www.mutopiaproject.org/ftp/PachelbelJ/CanonInD/' },
  arranged: 'Six rounds of the bass: alone, two slow rounds, the eighth-note round (an octave higher than written), the famous run, and a quiet return. Moved down a step to C major, with the bass folded into reach.',
  voices: [
    { role: 'R', unit: 1, src: `
      r:4 | r:4 |
      ${CANON_ONE}
      ${CANON_TWO}
      @.5 C5 E5 G5 F5 E5 C5 E5 D5 | C5 A4 C5 G5 F5 A5 G5 F5 |
      @.125 G5:.25 E5 F5 G5:.25 E5 F5 G5 G4 A4 B4 C5 D5 E5 F5
            E5:.25 C5 D5 E5:.25 E4 F4 G4 A4 G4 F4 G4 E4 F4 G4 |
            F4:.25 A4 G4 F4:.25 E4 D4 E4 D4 C4 D4 E4 F4 G4 A4
            F4:.25 A4 G4 A4:.25 B4 C5 G4 A4 B4 C5 D5 E5 F5 G5 |
      @1 ${CANON_ONE}
      C5:4~6 |` },
    { role: 'L', unit: 1, src: `${`${CANON_BASS} `.repeat(6)} C3:4~6 |` },
    { role: 'F', unit: 1, src: `
      r:4 | r:4 | r:4 | r:4 |
      ${CANON_ONE} ${CANON_TWO} ${CANON_ONE} ${CANON_TWO}
      E4+G4:4~6 |` },
  ],
};

// Easiest first. Songs of the same level keep the order they are listed in.
export const SONGS = [ode, gymnopedie, prelude, elise, canon, ...MORE_SONGS]
  .map(buildSong)
  .sort((a, b) => a.level - b.level);
export const SONG_BY_ID = Object.fromEntries(SONGS.map((s) => [s.id, s]));
