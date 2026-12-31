// Five more pieces, picked for fun: a singalong, a romance, a creep that
// turns into a stampede, a rag and a march. Same format as songs.js: up to
// three voices (R tune, L backing, F fill the app plays for you) plus the
// words each hand types, one letter per note struck.
//
// Four are converted from public-domain editions at the Mutopia Project.
// Jingle Bells is not in that library, so its tune is written out as it is
// always sung, with a plain bass under it.

// ── Jingle Bells ─────────────────────────────────────────────────────────
const JINGLE_CHORUS = 'E5 E5 E5:2 | E5 E5 E5:2 | E5 G5 C5:1.5 D5:.5 | E5:4 | F5 F5 F5:1.5 F5:.5 | F5 E5 E5 E5:.5 E5:.5 |';
const jingle = {
  id: 'jingle-bells',
  title: 'Jingle Bells',
  composer: 'J. L. Pierpont',
  year: '1857',
  level: 1,
  bpm: 116,
  barBeats: 4,
  about: 'The verse, then the chorus everybody knows. One steady note at a time, and the left hand only moves twice a bar.',
  tip: 'The chorus is "yum yum yummy": one "yum" for each "jingle bells", then the word grows.',
  lyrics: {
    right: `
      hippo my hippo
      jolly hippo
      puppy puppy
      i jump upon pony oh
      yum yum yummy
      plum lolly join in
      yum yum yummy
      plum lolly oh joy`,
    left: `
      tree star tree star
      dear deer race fast
      west east west east
      dear deer were best`,
  },
  source: { label: 'James Lord Pierpont, "One Horse Open Sleigh" (1857), public domain', url: '' },
  arranged: 'One verse and the chorus, in C major. The tune is written out as it is sung today; the left hand is one bass note every two beats.',
  voices: [
    { role: 'R', unit: 1, src: `
      G4 E5 D5 C5 | G4:3 G4:.5 G4:.5 | G4 E5 D5 C5 | A4:4 |
      A4 F5 E5 D5 | B4:4 | G5 G5 F5 D5 | E5:4 |
      G4 E5 D5 C5 | G4:4 | G4 E5 D5 C5 | A4:3 A4 |
      A4 F5 E5 D5 | G5 G5 G5 G5 | A5 G5 F5 D5 | C5:2 G5:2 |
      ${JINGLE_CHORUS} E5 D5 D5 E5 | D5:2 G5:2 |
      ${JINGLE_CHORUS} G5 G5 F5 D5 | C5:4 |` },
    { role: 'L', unit: 2, src: `
      C3 G3 | C3 G3 | C3 G3 | F3 A3 |
      F3 D3 | G2 B2 | G2 D3 | C3 G3 |
      C3 G3 | C3 G3 | C3 G3 | F3 A3 |
      F3 D3 | C3 E3 | G2 B2 | C3 G2 |
      C3 G3 | C3 G3 | C3 G3 | C3 E3 |
      F3 A3 | C3 G3 | D3 F#3 | G2 D3 |
      C3 G3 | C3 G3 | C3 G3 | C3 E3 |
      F3 A3 | C3 G3 | G2 B2 | C3 C3 |` },
  ],
};

// ── Nocturne, Op. 9 No. 2 ────────────────────────────────────────────────
// 12/8 time: four slow beats to the bar, each one a bass note and two soft
// chords. The left hand plays the four bass notes; the fill adds the chords
// and the deep octave under them.
const NOC_A_R = `
  D5:1 G4 G5:1 D5 F5:1.5 Eb5:1 D5 |
  C5:1.5 D5:1 A4 Bb4:1.5 G4:1.5 |
  F4 A5 G5 @.25 F5 Eb5 D5 Eb5 G4 A4 @.5`;
const NOC_A_L = 'Bb2 Bb3 Bb2 A2 | G2 G3 C3 C3 | F3 F#3 G3 E3 | F3 F3 Bb2 Bb3 |';
const NOC_HOME = 'D3+Bb3 F3+Bb3+D4';
const NOC_A_F = `
  Bb1:.5~1.5 ${NOC_HOME} r Eb3+A3 F#3+A3+Eb4 Bb1:.5~1.5 ${NOC_HOME} A1:.5~1.5 ${NOC_HOME} |
  G1:.5~1.5 D3+B3 F3+B3+D4 r D3+B3 G3+B3+F4 C2:.5~1.5 C3+G#3 F3+G#3+B3 C2:.5~1.5 C3+G3 Eb3+G3+C4 |
  F2:.5~1.5 C3+A3 F3+A3+Eb4 F#2:.5~1.5 D3+C4 A3+C4+D4 G2:.5~1.5 D3+Bb3 G3+Bb3+D4 E2:.5~1.5 C#3+Bb3 G3+Bb3+C#4 |
  F2:.5~1.5 C3+Bb3 F3+Bb3+Eb4 F1:.5~1.5 C3+A3 F3+Eb4 Bb1:.5~1.5 ${NOC_HOME} r ${NOC_HOME} |`;
const nocturne = {
  id: 'nocturne-op9-2',
  title: 'Nocturne, Op. 9 No. 2',
  composer: 'Chopin',
  year: '1832',
  level: 2,
  bpm: 66,
  barBeats: 6,
  pickup: 0.5,
  pulse: 1.5,
  about: 'A slow love song for the piano. The tune sweeps up, hangs in the air and floats back down over a gentle rocking bass.',
  tip: 'Take your time. The one quick moment is the little run in "my only you", so let that one tumble out.',
  lyrics: {
    right: `
      o my joy
      i join you
      my moon
      my only you
      oh you
      only you oh
      my joy
      holy moon
      my joy
      i join you
      my moon
      my only you`,
    left: `
      free as a sea breeze
      a vast sea a far star
      free as a sea breeze`,
  },
  source: { label: 'Mutopia Project \u2014 from G. Schirmer 1881, public domain', url: 'https://www.mutopiaproject.org/ftp/ChopinFF/O9/chopin_nocturne_op9_n2/' },
  arranged: 'The opening tune, the middle phrase and the tune again, without Chopin\u2019s decorations. Moved down a fourth so its highest note fits; the left hand plays the bass note of each beat and the app adds the chords.',
  voices: [
    { role: 'R', unit: 0.5, src: `
      F4 |
      D5:2 C5 D5 C5:1.5 Bb4:1 F4 | ${NOC_A_R} Bb4:1.5 r:1.5 |
      C5:1.5 D5:1 C5 C5:1.5 G4:1.5 |
      Bb4 Bb4 Bb4 Bb4 A4:.25 Bb4:.25 C5 Bb4:1.5 F4:1.5 |
      F5:1.5 E5:1 D5 C5:1.5 A4:1.5 |
      Bb4:1.5 A4 G4 A4 F4 F#4:1 G4:1 A4 |
      D5:2 C5 D5 C5:1.5 Bb4:1 F4 | ${NOC_A_R} Bb4:3~6 |` },
    { role: 'L', unit: 1.5, src: `
      r:.5 |
      ${NOC_A_L}
      F3 F3 E3 E3 | Eb3 Eb3 Bb2 Bb3 | B2 B2 C3 D3 | G2 C3 F3 D3 |
      Bb2 Bb3 Bb2 A2 | G2 G3 C3 C3 | F3 F#3 G3 E3 | F3 F3 Bb2 Bb3:1.5~4.5 |` },
    { role: 'F', unit: 0.5, src: `
      r |
      ${NOC_A_F}
      F2:.5~1.5 C3+A3 F3+A3+C4 F2:.5~1.5 C3+A3 F3+A3+C4 E2:.5~1.5 C3+G3 G3+C4 E2:.5~1.5 C3+G3 G3+C4 |
      Eb2:.5~1.5 Bb2+G3 Eb3+G3+Bb3 Eb2:.5~1.5 Bb2+F#3 Eb3+F#3+Bb3 Bb1:.5~1.5 ${NOC_HOME} r ${NOC_HOME} |
      B1:.5~1.5 B2+G#3 F3+G#3+D4 B1:.5~1.5 B2+G3 F3+G3+D4 C2:.5~1.5 C3+Bb3 G3+Bb3+C4 D2:.5~1.5 D3+A3 F3+A3+D4 |
      G1:.5~1.5 D3+Bb3 G3+Bb3+D4 C2:.5~1.5 C3+Bb3 G3+Bb3+C4 A3 E3+Bb3 Eb3 r C3+G3+Bb3 F3+C4 |
      ${NOC_A_F.trim().split('|').slice(0, 3).join('|')} |
      F2:.5~1.5 C3+Bb3 F3+Bb3+Eb4 F1:.5~1.5 C3+A3 F3+Eb4 Bb1:.5~4.5 D3+Bb3 F3+Bb3+D4:.5~4 r:1.5 |` },
  ],
};

// ── In the Hall of the Mountain King ─────────────────────────────────────
// One sneaking tune, six times: low, high, the answer low and high, then
// the tune twice more with off-beat chords joining in. The last time round
// the bass walks down the scale under it, as it does in the score.
const KING = (o) => `
  A${o} B${o} C${o + 1} D${o + 1} E${o + 1} C${o + 1} E${o + 1}:1 |
  D#${o + 1} B${o} D#${o + 1}:1 D${o + 1} Bb${o} D${o + 1}:1 |
  A${o} B${o} C${o + 1} D${o + 1} E${o + 1} C${o + 1} E${o + 1} A${o + 1} |
  G${o + 1} E${o + 1} C${o + 1} E${o + 1} G${o + 1}:2 |`;
const KING_ANSWER = (o) => `
  E${o} F#${o} G#${o} A${o} B${o} G#${o} B${o}:1 | C${o + 1} G#${o} C${o + 1}:1 B${o} G#${o} B${o}:1 |
  E${o} F#${o} G#${o} A${o} B${o} G#${o} B${o}:1 | C${o + 1} G#${o} C${o + 1}:1 B${o}:2 |`;
const KING_BASS = 'A2 E3 A2 E3 | A2 E3 A2 E3 | A2 E3 A2 E3 | C3 G3 C3 G3 |';
const KING_ANSWER_BASS = 'E3 B3 E3 B3 | C3 G#3 E3 B3 | E3 B3 E3 B3 | C3 G#3 E3 B3 |';
const kingStabs = (a, b) => `${`${`r ${a} `.repeat(4)}| `.repeat(3)}${b ? `r ${b} `.repeat(4) : 'r:4 '}|`;
const mountainKing = {
  id: 'mountain-king',
  title: 'In the Hall of the Mountain King',
  composer: 'Grieg',
  year: '1875',
  level: 3,
  bpm: 104,
  barBeats: 4,
  about: 'A tiptoe that turns into a stampede. One sneaky little tune goes round and round while the left hand stomps.',
  tip: 'Same four words every time the tune comes back. Once you have it, nudge Speed up: this piece is meant to get faster and faster.',
  lyrics: {
    right: `
      pumpkin yum yum
      lollipop jolly
      pumpkin yum yum
      lollipop jolly
      oh mummy yip yip
      oh mummy oh no
      oh mummy yip yip
      oh mummy oh no
      pumpkin yum yum
      lollipop jolly
      pumpkin yum yum
      lollipop jolly
      yum`,
    left: `
      cave bats cave rats
      cave bats cave rats
      fast feet fast feet
      fast feet fast feet
      cave bats cave rats
      cave bats cave rats
      eat`,
  },
  source: { label: 'Mutopia Project \u2014 from The University Society 1918, public domain', url: 'https://www.mutopiaproject.org/ftp/GriegE/O46/Dans_l_antre_du_roi_de_la_montagne/' },
  arranged: 'The tune and its answer as Grieg lays them out, low then high, moved down a step to A minor and lifted into reach. It stays at one speed here, so the speeding up is yours to add.',
  voices: [
    { role: 'R', unit: 0.5, src: `
      ${KING(3)} ${KING(4)}
      ${KING_ANSWER(3)} ${KING_ANSWER(4)}
      ${KING(3)} ${KING(4)}
      A5 r E5 r A4:2 |` },
    { role: 'L', unit: 1, src: `
      ${KING_BASS} ${KING_BASS}
      ${KING_ANSWER_BASS} ${KING_ANSWER_BASS}
      ${KING_BASS}
      A2 E3 A2 E3 | A2 E3 A2 E3 | A2 A3 G3 F3 | E3 D3 B2 A2 |
      A2:.5 r:.5 E3:.5 r:.5 A2+E3:2 |` },
    { role: 'F', unit: 0.5, src: `
      ${'r:4 | '.repeat(16)}
      ${kingStabs('C4+E4', 'E4+G4')}
      ${kingStabs('A3+C4+E4', '')}
      r:2 A1+C4+E4:2 |` },
  ],
};

// ── The Entertainer ──────────────────────────────────────────────────────
// 2/4 time. The left hand is the ragtime "oom-pah": a bass note, then a
// chord, twice a bar, while the tune dances off the beat above it.
const RAG_CALL = 'E4 C5:.5 E4 C5:.5 E4';
const RAG_ANSWER = 'r:1.25 C5 D5 D#5 | E5 C5 D5 E5:.5 B4 D5:.5 |';
const RAG_LICK = 'E5 C5 D5 E5:.5 C5 D5 C5 |';
const RAG_HOME = 'C3 E3+C4 G2 G3+Bb3 |';
const RAG_STEP = 'F3 A3+C4 E3 G3+C4 |';
const RAG_TURN = 'G2 G3+C4 G2 F3+B3 |';
const ragRight = (last) => `
  ${RAG_CALL} C5:.25~1.75 | ${RAG_ANSWER} C5:1.5 D4 D#4 |
  ${RAG_CALL} C5:.25~2 | r:1.5 A4 G4 | F#4 A4 C5 E5:.5 D5 C5 A4 | D5:1.5 D4 D#4 |
  ${RAG_CALL} C5:.25~1.75 | ${RAG_ANSWER} C5:1.5 C5 D5 |
  ${RAG_LICK} ${RAG_LICK} E5 C5 D5 E5:.5 B4 D5:.5 | ${last} |`;
const ragLeft = (last) => `
  ${RAG_HOME} ${RAG_STEP} ${RAG_TURN} C3 G3+C4 E3+C4 G3+B3 |
  ${RAG_HOME} F3 A3+C4 E3 Eb3 | D3 F#3+C4 D3 A3+C4 | G3+B3 G2 A2 B2 |
  ${RAG_HOME} ${RAG_STEP} ${RAG_TURN} C3 G3+C4 C4+E4:1 |
  C3 C4+E4 Bb2 C4+E4 | A2 C4+F4 G#2 C4+F4 | G2 C4+E4 G2 G3+B3 | ${last} |`;
const entertainer = {
  id: 'the-entertainer',
  title: 'The Entertainer',
  composer: 'Scott Joplin',
  year: '1902',
  level: 4,
  bpm: 80,
  barBeats: 2,
  about: 'The ragtime tune from every old piano and every ice-cream van. Bouncy, cheeky, and trickier than it sounds.',
  tip: 'The famous bit is "lollipop". In the left hand, every "tada" is bass, chord, bass, chord, and the chord is always the A.',
  lyrics: {
    right: `
      hip hop hip hop
      lollipop
      hop upon him
      lollipop
      my pink pony
      lollipop
      hop upon him
      oh pumpkin pumpkin pumpkin
      lollipop
      hop upon him
      lollipop
      my pink pony
      lollipop
      hop upon him
      oh pumpkin pumpkin pumpkin`,
    left: `
      bravest act
      tada tada star cast
      tada tada stage set
      tada tada star act
      best cast best crew
      tada tada star cast
      tada tada stage set
      tada tada star act
      best cast best act`,
  },
  source: { label: 'Mutopia Project \u2014 from the original 1902 edition, public domain', url: 'https://www.mutopiaproject.org/ftp/JoplinS/entertainer/' },
  arranged: 'The introduction and the famous first strain, played twice as written. The high answering phrases are brought down an octave, and the left-hand chords are thinned to two notes.',
  voices: [
    { role: 'R', unit: 0.25, src: `
      D5 E5 C5 A4:.5 B4 G4:.5 | D4 E4 C4 A3:.5 B3 G3:.5 | r:2 | r:1.5 D4 D#4 |
      ${ragRight('C5:1.5 D4 D#4')}
      ${ragRight('C5:2~3')}` },
    { role: 'L', unit: 0.5, src: `
      r:2 | r:2 | @.25 D3 E3 C3 A2:.5 B2 A2 G#2 | @.5 G2 r G2 G3+B3 |
      ${ragLeft('C3+C4 G2 A2 B2')}
      ${ragLeft('C3+C4 G2 C3:1~2')}` },
  ],
};

// ── Turkish March ────────────────────────────────────────────────────────
// 2/4 time, starting with a four-note run-up. Every quick little twirl is
// four notes that land on a fifth, so each one is a five-letter word.
const TURK_OPEN = `
  F4:.5 r:.5 G4 F4 E4 F4 | A4:.5 r:.5 Bb4 A4 G#4 A4 |
  E5 D5 C#5 D5 E5 D5 C#5 D5 |`;
const TURK_A = `
  ${TURK_OPEN} F5:1 D5:.5 F5:.5 |
  E5:.5 D5:.5 C5:.5 D5:.5 | E5:.5 D5:.5 C5:.5 D5:.5 | E5:.5 D5:.5 C5:.5 B4:.5 |`;
const TURK_OPEN_L = 'D3 F3+A3 F3+A3 F3+A3 | D3 F3+A3 F3+A3 F3+A3 | D3 F3+A3 D3 F3+A3 |';
const TURK_A_L = `
  ${TURK_OPEN_L} D3 F3+A3 F3+A3 F3+A3 |
  A2 E3+A3 E3+A3 E3+A3 | A2 E3+A3 E3+A3 E3+A3 | A2 E3+A3 E3 E3 |`;
const TURK_MARCH = `
  F#5:1 D5:.5 E5:.5 | F#5:.5 E5:.5 D5:.5 C#5:.5 | B4:.5 C#5:.5 D5:.5 E5:.5 | C#5:.5 A4:.5 D5:.5 E5:.5 |
  F#5:1 D5:.5 E5:.5 | F#5:.5 E5:.5 D5:.5 C#5:.5 | B4:.5 E5:.5 C#5:.5 A4:.5 |`;
const turkish = {
  id: 'turkish-march',
  title: 'Turkish March',
  composer: 'Mozart',
  year: '1783',
  level: 5,
  bpm: 100,
  barBeats: 2,
  pickup: 1,
  about: 'Mozart showing off: quick, sparkling twirls, then a big stomping march with drums and cymbals.',
  tip: 'Each twirl is one five-letter word: four quick letters and a landing. "jolly", "holly", "lolly", "puppy".',
  lyrics: {
    right: `
      jolly holly
      only pink lolly
      oh pony pony puppy
      jolly holly
      only pink lolly
      oh pony pony puppy
      oh my puppy
      oh my puppy
      oh my hippo
      oh my hippo
      jolly holly
      only pink lolly
      my pink pony hop
      hip hip hop jump up
      hip hip hop jolly`,
    left: `
      fast fast feet fast
      beat beat brass
      fast fast feet fast
      beat beat brass
      fez fez tea tea
      fast fast feet
      vast bazaar streets
      rat a tat tat bazaar
      rat a tat tat fez`,
  },
  source: { label: 'Mutopia Project \u2014 Sonata K. 331, third movement, public domain', url: 'https://www.mutopiaproject.org/ftp/MozartWA/KV331/KV331_3_RondoAllaTurca/' },
  arranged: 'The opening section with its repeat, the middle, the return and the first big march. Moved down a fifth, with the tune\u2019s grace notes and trill left out and the left-hand chords thinned to two notes.',
  voices: [
    { role: 'R', unit: 0.25, src: `
      E4 D4 C#4 D4 |
      ${TURK_A} A4:1 E4 D4 C#4 D4 |
      ${TURK_A} A4:1 A4:.5 Bb4:.5 |
      C5:.5 C5:.5 D5 C5 Bb4 A4 | G4:1 A4:.5 Bb4:.5 | C5:.5 C5:.5 D5 C5 Bb4 A4 | G4:1 F4:.5 G4:.5 |
      A4:.5 A4:.5 Bb4 A4 G4 F4 | E4:1 F4:.5 G4:.5 | A4:.5 A4:.5 Bb4 A4 G4 F4 | E4:1 E4 D4 C#4 D4 |
      ${TURK_OPEN} F5:1 D5:.5 E5:.5 |
      F5:.5 E5:.5 D5:.5 C#5:.5 | D5:.5 A4:.5 Bb4:.5 G4:.5 | F4:1 E4:1 | D4:1 D5:.5 E5:.5 |
      ${TURK_MARCH} D5:2~3 |` },
    { role: 'L', unit: 0.5, src: `
      r:1 |
      ${TURK_A_L} A2:1 r:1 |
      ${TURK_A_L} A2:1 r:1 |
      r F3 r A3 | C3:1 r:1 | r F3 r A3 | C3:1 r:1 | r D3 r F3 | A2:1 r:1 | r D3 r F3 | A2:1 r:1 |
      ${TURK_OPEN_L} Bb2 D3+G#3 D3+G#3 D3+G#3 |
      A2 D3+A3 G2 Bb2+E3 | D3 A2+D3 G2 Bb2+E3 | A2+D3 A2+D3 A2+C#3 A2+C#3 | D3:1 r:1 |
      D3 D3 D3 D3 | D3 D3 D3 D3 | G2 G2 G#2 G#2 | A2 A2 A2 A2 |
      D3 D3 D3 D3 | D3 D3 D3 D3 | G2 G2 A2 A2 | D3:2~3 |` },
    // The deep notes the left hand cannot reach, then the march doubled an
    // octave lower so it sounds like the whole band has joined in.
    { role: 'F', unit: 0.5, src: `
      r:1 | ${'r:2 | '.repeat(16)}
      F2 r A2 r | r:2 | F2 r A2 r | r:2 | D2 r F2 r | r:2 | D2 r F2 r | r:2 |
      ${'r:2 | '.repeat(7)} r:1 D4 E4 |
      F#4:1 D4 E4 | F#4 E4 D4 C#4 | B3 C#4 D4 E4 | C#4 A3 D4 E4 |
      F#4:1 D4 E4 | F#4 E4 D4 C#4 | B3 E4 C#4 A3 | D2+D4:2~3 |` },
  ],
};

export const MORE_SONGS = [jingle, nocturne, mountainKing, entertainer, turkish];
