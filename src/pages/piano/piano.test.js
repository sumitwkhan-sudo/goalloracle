import { describe, it, expect } from 'vitest';
import { KEYS, MIDI_TO_KEY, LOW, HIGH, SPLIT, LAYOUT, LEFT_LETTERS, RIGHT_LETTERS, handOfLetter, pianoGeometry } from './keymap';
import { parseVoice, pitchToMidi } from './notation';
import { SONGS, SONG_BY_ID } from './songs';
import { Engine, judge, accuracy, starsFor, takeToSong, WINDOWS, HIT, MISS, AUTO, SKIPPED, PENDING } from './engine';
import { parseLyric, typedSong, lyricRows } from './words';
import { drawWordStage, lanesFor } from './wordstage';

const labels = (notes) => notes.map((n) => MIDI_TO_KEY[n.midi].label).join(' ');

describe('keymap', () => {
  it('gives every pitch exactly one key', () => {
    expect(new Set(KEYS.map((k) => k.code)).size).toBe(KEYS.length);
    expect(new Set(KEYS.map((k) => k.midi)).size).toBe(KEYS.length);
    expect(Math.min(...KEYS.map((k) => k.midi))).toBe(LOW);
    expect(Math.max(...KEYS.map((k) => k.midi))).toBe(HIGH);
  });

  it('covers G2-A5 with only G#5 missing (Backspace sits there)', () => {
    const missing = [];
    for (let m = LOW; m <= HIGH; m++) if (!MIDI_TO_KEY[m]) missing.push(m);
    expect(missing).toEqual([80]);
  });

  it('gives the left half of the keyboard to the low notes and the right half to the high ones', () => {
    expect(MIDI_TO_KEY[SPLIT].label).toBe('N');
    expect(MIDI_TO_KEY[SPLIT - 1].label).toBe('T');
    // where a key sits: its row, and its centre measured in key-widths from the left edge
    const place = (code) => {
      for (let row = 0; row < LAYOUT.length; row++) {
        let x = LAYOUT[row].offset;
        for (const [c, , width = 1] of LAYOUT[row].keys) {
          if (c === code) return { row, x: x + width / 2 };
          x += width;
        }
      }
      return null;
    };
    // where the two index fingers part company on each row (the rows are staggered, so it moves)
    const gaps = [['Digit5', 'Digit7'], ['KeyT', 'KeyY'], ['KeyG', 'KeyH'], ['KeyB', 'KeyN']]
      .map(([l, r]) => (place(l).x + place(r).x) / 2);
    for (const k of KEYS) {
      const at = place(k.code);
      expect(at.x < gaps[at.row] ? 'L' : 'R', k.label).toBe(k.hand);
      // white notes on the letter rows the hand rests nearest (bottom, then top); black notes one row up
      expect(at.row % 2, k.label).toBe(k.black ? 0 : 1);
    }
    // within a hand, the bottom row is lower than the top row, and each row climbs left to right
    for (const hand of ['L', 'R']) {
      const whites = KEYS.filter((k) => k.hand === hand && !k.black).sort((a, b) => a.midi - b.midi);
      const rows = whites.map((k) => place(k.code).row);
      expect(rows.join('')).toMatch(/^3+1+$/);
      for (let i = 1; i < whites.length; i++) {
        if (rows[i] === rows[i - 1]) expect(place(whites[i].code).x).toBeGreaterThan(place(whites[i - 1].code).x);
      }
    }
  });

  it('every black note sits above the gap it belongs to', () => {
    const centre = (code) => {
      for (const row of LAYOUT) {
        let x = row.offset;
        for (const [c, , width = 1] of row.keys) { if (c === code) return x + width / 2; x += width; }
      }
      return null;
    };
    for (const k of KEYS.filter((x) => x.black)) {
      const below = MIDI_TO_KEY[k.midi - 1];
      const above = MIDI_TO_KEY[k.midi + 1];
      const x = centre(k.code);
      // same row pair as the white note under it: just to its right...
      const sameRow = (a, b2) => LAYOUT.findIndex((r) => r.keys.some((q) => q[0] === a.code)) - 1
        === LAYOUT.findIndex((r) => r.keys.some((q) => q[0] === b2.code));
      if (sameRow(below, k)) expect(x - centre(below.code), k.label).toBeCloseTo(0.5, 5);
      // ...or, where the hand's white notes jump up a row, just left of the note above it
      else expect(centre(above.code) - x, k.label).toBeCloseTo(0.5, 5);
    }
  });

  it('knows which hand types which letter', () => {
    expect([...LEFT_LETTERS, ...RIGHT_LETTERS].sort().join('')).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    expect(handOfLetter('F')).toBe('L');
    expect(handOfLetter('J')).toBe('R');
    expect(handOfLetter('B')).toBe('L');
    expect(handOfLetter('Y')).toBe('R');
    expect(handOfLetter(';')).toBe(null);
  });

  it('lays the strip out left to right by pitch', () => {
    const g = pianoGeometry(1000);
    for (let m = LOW + 1; m <= HIGH; m++) {
      const a = g.rects[m - 1];
      const b = g.rects[m];
      expect(b.x + b.w / 2).toBeGreaterThan(a.x + a.w / 2);
    }
    expect(g.rects[HIGH].x + g.rects[HIGH].w).toBeLessThanOrEqual(1000);
  });
});

describe('notation', () => {
  it('reads pitches', () => {
    expect(pitchToMidi('C4')).toBe(60);
    expect(pitchToMidi('A4')).toBe(69);
    expect(pitchToMidi('F#5')).toBe(78);
    expect(pitchToMidi('Bb3')).toBe(58);
    expect(() => pitchToMidi('H2')).toThrow();
  });

  it('reads lengths, chords, rests and rings', () => {
    const { notes, length } = parseVoice('C4 D4+F4:2 r:.5 @.25 E4 G4:.25~3 |', { role: 'R', unit: 1, barBeats: 4 });
    expect(length).toBe(4);
    expect(notes.map((n) => [n.t, n.d, n.midi])).toEqual([
      [0, 1, 60], [1, 2, 62], [1, 2, 65], [3.5, 0.25, 64], [3.75, 3, 67],
    ]);
  });

  it('refuses a miscounted bar', () => {
    expect(() => parseVoice('C4 D4 E4 | F4', { role: 'R', unit: 1, barBeats: 4 })).toThrow(/bar line/);
    expect(() => parseVoice('E5 D#5 | E5 D#5 E5 B4 D5 C5 |', { role: 'R', unit: 0.25, barBeats: 1.5, pickup: 0.5 })).not.toThrow();
  });
});

describe('songs', () => {
  it('has ten pieces, two at each level, easiest first', () => {
    expect(SONGS.map((s) => s.level)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(new Set(SONGS.map((s) => s.id)).size).toBe(10);
    expect(new Set(SONGS.map((s) => s.title)).size).toBe(10);
  });

  it.each(SONGS.map((s) => [s.title, s]))('%s is playable on the keyboard', (_, s) => {
    const playable = s.notes.filter((n) => n.role !== 'F');
    for (const n of playable) {
      expect(MIDI_TO_KEY[n.midi], `beat ${n.t} midi ${n.midi}`).toBeTruthy();
      expect(n.d).toBeGreaterThan(0);
    }
    expect(playable.some((n) => n.role === 'R')).toBe(true);
    expect(playable.some((n) => n.role === 'L')).toBe(true);

    // Laptop keyboards drop keys when too many go down together: never more
    // than two per hand, three in all.
    const at = new Map();
    for (const n of playable) {
      const g = at.get(n.t) || { R: 0, L: 0 };
      g[n.role] += 1;
      at.set(n.t, g);
    }
    for (const [t, g] of at) {
      expect(g.R, `right hand at beat ${t}`).toBeLessThanOrEqual(1);
      expect(g.L, `left hand at beat ${t}`).toBeLessThanOrEqual(2);
    }

    const seconds = (s.beats * 60) / s.bpm;
    expect(seconds).toBeGreaterThan(30);
    expect(seconds).toBeLessThan(120);
    expect(s.endBeat).toBeGreaterThanOrEqual(s.beats);
  });

  it('opens each piece on the right notes', () => {
    const first = (id, role, n) => SONG_BY_ID[id].notes.filter((x) => x.role === role).slice(0, n).map((x) => x.midi);
    expect(first('ode-to-joy', 'R', 8)).toEqual([76, 76, 77, 79, 79, 77, 76, 74]);
    expect(first('fur-elise', 'R', 9)).toEqual([76, 75, 76, 75, 76, 71, 74, 72, 69]);
    expect(first('canon-in-d', 'L', 8)).toEqual([48, 43, 45, 52, 53, 48, 53, 55]);
    // Prelude bar 1, both hands in playing order: C E | G C E G C E
    expect(SONG_BY_ID['prelude-in-c'].notes.slice(0, 8).map((x) => x.midi)).toEqual([60, 64, 67, 72, 76, 67, 72, 76]);
  });

  it('opens the newer pieces on the right notes', () => {
    const tune = (id, from, n) => SONG_BY_ID[id].notes.filter((x) => x.role === 'R').slice(from, from + n).map((x) => x.midi);
    // "Dashing through the snow", and the chorus: three Es, twice
    expect(tune('jingle-bells', 0, 5)).toEqual([67, 76, 74, 72, 67]);
    expect(tune('jingle-bells', 47, 6)).toEqual([76, 76, 76, 76, 76, 76]);
    // The nocturne's opening leap of a sixth, a fourth below Chopin's key
    expect(tune('nocturne-op9-2', 0, 4)).toEqual([65, 74, 72, 74]);
    // Mountain King: up the scale, back a third, up again
    expect(tune('mountain-king', 0, 7)).toEqual([57, 59, 60, 62, 64, 60, 64]);
    // The Entertainer: the falling introduction, then the tune's D, D sharp, E, C
    expect(tune('the-entertainer', 0, 6)).toEqual([74, 76, 72, 69, 71, 67]);
    expect(tune('the-entertainer', 12, 4)).toEqual([62, 63, 64, 72]);
    // Turkish March: the twirl and its landing, then the same shape a third up
    expect(tune('turkish-march', 0, 10)).toEqual([64, 62, 61, 62, 65, 67, 65, 64, 65, 69]);
  });

  it('keeps every tune as one line, so a single finger can always play it', () => {
    for (const s of SONGS) {
      const tune = s.notes.filter((n) => n.role === 'R');
      for (let i = 1; i < tune.length; i++) expect(tune[i].t, `${s.id} note ${i}`).toBeGreaterThan(tune[i - 1].t);
    }
  });
});

// ── words ─────────────────────────────────────────────────────────────────
describe('words', () => {
  it('reads a lyric into lines, words and letters', () => {
    const l = parseLyric('\n  oh my\n  only joy\n');
    expect(l.letters).toBe('OHMYONLYJOY');
    expect(l.lines).toEqual([{ from: 0, to: 1 }, { from: 2, to: 3 }]);
    expect(l.words.map((w) => [w.text, w.from, w.to, w.line])).toEqual([
      ['OH', 0, 1, 0], ['MY', 2, 3, 0], ['ONLY', 4, 7, 1], ['JOY', 8, 10, 1],
    ]);
    expect(() => parseLyric('oh, my')).toThrow(/lower-case/);
  });

  it.each(SONGS.map((s) => [s.title, s]))('%s: every note a hand strikes has a letter, from that hand only', (_, s) => {
    const t = typedSong(s);
    expect(typedSong(s)).toBe(t); // built once
    expect(t.typed).toBe(true);
    for (const [role, allowed] of [['R', RIGHT_LETTERS], ['L', LEFT_LETTERS]]) {
      const letters = t.notes.filter((n) => n.role === role);
      const onsets = new Set(s.notes.filter((n) => n.role === role).map((n) => n.t));
      expect(letters.length, role).toBe(onsets.size);
      expect(t.parts[role].count).toBe(onsets.size);
      letters.forEach((n, i) => {
        expect(allowed, `${role} letter ${i}`).toContain(n.ch);
        expect(n.li).toBe(i);
        const w = t.parts[role].words[n.w];
        expect(i).toBeGreaterThanOrEqual(w.from);
        expect(i).toBeLessThanOrEqual(w.to);
        expect(w.text[i - w.from]).toBe(n.ch);
      });
      // letters arrive strictly in time order, never two of one hand at once
      for (let i = 1; i < letters.length; i++) expect(letters[i].t).toBeGreaterThan(letters[i - 1].t);
      expect(t.parts[role].gap).toBeGreaterThan(0);
    }
    // nothing is lost: chords are folded into one key press, not dropped
    const sounding = t.notes.reduce((sum, n) => sum + 1 + (n.also ? n.also.length : 0), 0);
    expect(sounding).toBe(s.notes.length);
    expect(t.notes.filter((n) => n.role === 'F').every((n) => n.ch === undefined)).toBe(true);
  });

  it('refuses words that do not fit the notes or stray onto the other hand', () => {
    const base = SONG_BY_ID['ode-to-joy'];
    expect(() => typedSong({ ...base, lyrics: { ...base.lyrics, right: 'oh my' } })).toThrow(/2 letters for 62 notes|4 letters for 62 notes/);
    expect(() => typedSong({ ...base, lyrics: { ...base.lyrics, left: base.lyrics.left.replace('sweet', 'sweep') } })).toThrow(/not a left-hand letter/);
  });

  it('repeats words where the music repeats', () => {
    const ode = typedSong(SONG_BY_ID['ode-to-joy']);
    expect(lyricRows(ode.parts.R)).toEqual(['oh my oh my only joy', 'oh my oh my only you', 'i hum i jump i join you', 'oh my oh my only you']);
    expect(lyricRows(ode.parts.L)).toEqual(['dear \u00d74', 'dear sweet', 'dear \u00d72']);
    expect(lyricRows(typedSong(SONG_BY_ID['canon-in-d']).parts.L)).toEqual(['we are wed (\u00d75)', 'ever after']);
    const prelude = typedSong(SONG_BY_ID['prelude-in-c']);
    expect(lyricRows(prelude.parts.R)).toEqual([
      'hip, hop, pop, mop, lip, yip, nip, pip, pin, inn, ink, imp, oil, ill, nil, ion, you, him, mom (each \u00d74)', 'joy',
    ]);
    // a whole section played twice is spelt out once, naming where it starts
    expect(lyricRows(typedSong(SONG_BY_ID['the-entertainer']).parts.R)).toEqual([
      'hip hop hip hop', 'lollipop', 'hop upon him', 'lollipop', 'my pink pony', 'lollipop', 'hop upon him',
      'oh pumpkin pumpkin pumpkin', '(again from "lollipop")',
    ]);
    expect(lyricRows(typedSong(SONG_BY_ID['turkish-march']).parts.R).slice(0, 6)).toEqual([
      'jolly holly', 'only pink lolly', 'oh pony pony puppy', '(again from "jolly holly")', 'oh my puppy (\u00d72)', 'oh my hippo (\u00d72)',
    ]);
    expect(lyricRows(typedSong(SONG_BY_ID['mountain-king']).parts.L)).toEqual([
      'cave bats cave rats (\u00d72)', 'fast feet fast feet (\u00d72)', 'cave bats cave rats (\u00d72)', 'eat',
    ]);
    // Für Elise: the wobble E-D#-E-D# is always "only", and at the start of the theme it falls onto "you"
    const elise = typedSong(SONG_BY_ID['fur-elise']);
    expect(lyricRows(elise.parts.R).slice(0, 4)).toEqual(['only you oh pink moon', 'o only you oh pink noon', '(both again)', 'join lily lily lily']);
    const R = elise.notes.filter((n) => n.role === 'R');
    const spelt = (word) => elise.parts.R.words.filter((w) => w.text === word).map((w) => R.slice(w.from, w.to + 1).map((n) => n.midi).join(' '));
    expect(new Set(spelt('ONLY'))).toEqual(new Set(['76 75 76 75']));
    expect(spelt('ONLY').length).toBe(8);
    expect(spelt('YOU')).toEqual(Array(6).fill('76 71 74'));
    expect(new Set(spelt('MOON'))).toEqual(new Set(['64 68 71 72']));
    expect(new Set(spelt('NOON'))).toEqual(new Set(['64 72 71 69']));
    // the left hand names its chords: A minor is always "sea", E is always "far"
    const L = elise.notes.filter((n) => n.role === 'L');
    const chord = (word) => new Set(elise.parts.L.words.filter((w) => w.text === word).map((w) => L.slice(w.from, w.to + 1).map((n) => n.midi % 12).join(' ')));
    expect(chord('SEA')).toEqual(new Set(['9 4 9']));
    expect(chord('FAR').size).toBeLessThanOrEqual(2); // E with its third, and once bare
  });

  it('gives a chord one letter and keeps the rest of it to sound along', () => {
    const gym = typedSong(SONG_BY_ID['gymnopedie-1']);
    const L = gym.notes.filter((n) => n.role === 'L');
    expect(L.slice(0, 4).map((n) => n.ch).join('')).toBe('WAVE');
    expect(L[0].also).toBeUndefined(); // the bass note alone
    expect(L[1].midi).toBe(66); // the chord: top note leads...
    expect(L[1].also).toEqual([{ midi: 62, d: 2, role: 'L' }]); // ...and the other rides along
  });
});

// ── engine ────────────────────────────────────────────────────────────────
function rig(song, opts) {
  let t = 100;
  const played = [];
  const judged = [];
  let done = null;
  const e = new Engine({
    now: () => t,
    out: { play: (midi, when, dur, vel, role) => played.push({ midi, when, dur, role }), click: () => {} },
    onJudge: (n, q) => judged.push(q),
    onDone: (s) => { done = s; },
  });
  e.load(song, opts);
  const run = (secs, step = 0.01) => {
    const end = t + secs;
    while (t < end - 1e-9) { t += step; e.tick(); }
  };
  // advance until the engine's beat reaches `beat` (play/listen modes)
  const runToBeat = (beat) => {
    let guard = 0;
    while (e.currentBeat() < beat - 1e-9 && guard++ < 1e6) { t += 0.001; e.tick(); }
  };
  return { e, played, judged, run, runToBeat, get done() { return done; }, get t() { return t; } };
}

// a typed song: right hand "oh", left hand "we" (the first W is a two-note chord)
const typedMini = typedSong({
  id: 'tmini', title: 'Typed mini', bpm: 60, barBeats: 4, pulse: 1, pickup: 0, beats: 4, endBeat: 4,
  lyrics: { right: 'oh', left: 'we' },
  notes: [
    { id: 0, t: 0, d: 2, midi: 48, role: 'L' },
    { id: 1, t: 0, d: 2, midi: 52, role: 'L' },
    { id: 2, t: 0, d: 1, midi: 72, role: 'R' },
    { id: 3, t: 1, d: 1, midi: 74, role: 'R' },
    { id: 4, t: 2, d: 2, midi: 55, role: 'L' },
    { id: 5, t: 3, d: 1, midi: 40, role: 'F' },
  ],
});

const mini = {
  id: 'mini', title: 'Mini', bpm: 60, barBeats: 4, pulse: 1, pickup: 0, beats: 4, endBeat: 4,
  notes: [
    // sorted by time, then pitch — the order buildSong() produces
    { id: 0, t: 0, d: 2, midi: 48, role: 'L' },
    { id: 1, t: 0, d: 1, midi: 72, role: 'R' },
    { id: 2, t: 1, d: 1, midi: 74, role: 'R' },
    { id: 3, t: 2, d: 2, midi: 55, role: 'L' },
    { id: 4, t: 2, d: 1, midi: 76, role: 'R' },
    { id: 5, t: 3, d: 1, midi: 40, role: 'F' },
  ],
};

describe('engine', () => {
  it('judges timing by how far off the press is', () => {
    expect(judge(0)).toBe('perfect');
    expect(judge(-WINDOWS.perfect)).toBe('perfect');
    expect(judge(0.1)).toBe('good');
    expect(judge(-0.2)).toBe('ok');
    expect(judge(0.3)).toBe(null);
    expect(starsFor(0.95)).toBe(3);
    expect(starsFor(0.5)).toBe(0);
  });

  it('listen mode plays every note, in time', () => {
    const r = rig(mini, { mode: 'listen' });
    r.e.start();
    const t0 = r.t + r.e.leadIn(); // 60 bpm: one beat is one second
    r.run(12);
    expect(r.played.map((p) => p.midi)).toEqual([48, 72, 74, 55, 76, 40]);
    for (const p of r.played) {
      const n = mini.notes.find((x) => x.midi === p.midi);
      expect(p.when).toBeCloseTo(t0 + n.t, 5);
      expect(p.dur).toBeCloseTo(n.d, 5);
    }
    expect(r.e.status).toBe('done');
    expect(r.done).toBeTruthy();
  });

  it('half speed makes notes twice as far apart and twice as long', () => {
    const r = rig(mini, { mode: 'listen', tempo: 0.5 });
    r.e.start();
    r.run(20);
    const a = r.played.find((p) => p.midi === 72);
    const b = r.played.find((p) => p.midi === 74);
    expect(b.when - a.when).toBeCloseTo(2, 5);
    expect(a.dur).toBeCloseTo(2, 5);
  });

  it('right-hand mode plays the left hand and the fill for you', () => {
    const r = rig(mini, { mode: 'play', hands: 'right' });
    expect(r.e.userNotes.map((n) => n.midi)).toEqual([72, 74, 76]);
    r.e.start();
    r.run(12);
    expect(r.played.map((p) => p.midi)).toEqual([48, 55, 40]);
    expect(r.e.stats.miss).toBe(3);
    expect(accuracy(r.e.stats)).toBe(0);
  });

  it('left-hand and both-hands modes hand over the right notes', () => {
    expect(rig(mini, { mode: 'play', hands: 'left' }).e.userNotes.map((n) => n.midi)).toEqual([48, 55]);
    expect(rig(mini, { mode: 'play', hands: 'both' }).e.userNotes.map((n) => n.midi)).toEqual([48, 72, 74, 55, 76]);
    expect(rig(mini, { mode: 'listen', hands: 'both' }).e.userNotes).toEqual([]);
  });

  it('play mode scores presses on the beat as perfect, and keeps a combo', () => {
    const r = rig(mini, { mode: 'play', hands: 'right' });
    r.e.start();
    r.runToBeat(0);
    expect(r.e.keyDown(72)).toMatchObject({ kind: 'hit', q: 'perfect' });
    r.runToBeat(1.1); // 100 ms late
    expect(r.e.keyDown(74)).toMatchObject({ kind: 'hit', q: 'good' });
    r.runToBeat(1.5);
    expect(r.e.keyDown(76).kind).toBe('stray'); // half a second early: not a hit
    r.runToBeat(1.85); // 150 ms early
    expect(r.e.keyDown(76)).toMatchObject({ kind: 'hit', q: 'ok' });
    r.run(6);
    expect(r.e.stats).toMatchObject({ perfect: 1, good: 1, ok: 1, miss: 0, stray: 1, maxCombo: 3 });
    expect(accuracy(r.e.stats)).toBeCloseTo((1 + 0.8 + 0.5) / 3, 5);
  });

  it('play mode ignores the wrong key and counts a missed note', () => {
    const r = rig(mini, { mode: 'play', hands: 'right' });
    r.e.start();
    r.runToBeat(0);
    expect(r.e.keyDown(73).kind).toBe('stray');
    r.runToBeat(1);
    expect(r.e.keyDown(74).kind).toBe('hit');
    r.run(6);
    expect(r.e.notes.find((n) => n.midi === 72).st).toBe(MISS);
    expect(r.e.notes.find((n) => n.midi === 74).st).toBe(HIT);
    expect(r.e.notes.find((n) => n.midi === 48).st).toBe(AUTO);
    expect(r.judged.filter((q) => q === 'miss').length).toBe(2);
    expect(r.e.stats.combo).toBe(0);
  });

  it('learn mode stops at each note and waits for the right key', () => {
    const r = rig(mini, { mode: 'learn', hands: 'right' });
    r.e.start();
    r.run(30); // nobody plays: the song must not run on
    expect(r.e.beat).toBe(0);
    expect(r.e.waiting).toBe(true);
    expect(r.e.status).toBe('running');
    expect(r.e.hints().map((n) => n.midi)).toEqual([72]);
    // the left-hand note that falls on the same beat has sounded; later ones have not
    expect(r.played.map((p) => p.midi)).toEqual([48]);

    expect(r.e.keyDown(60).kind).toBe('wrong');
    expect(r.e.beat).toBe(0);
    expect(r.e.keyDown(72).kind).toBe('hit');
    r.run(0.5);
    expect(r.e.waiting).toBe(false);
    expect(r.e.beat).toBeCloseTo(0.5, 1);
    r.run(5);
    expect(r.e.beat).toBe(1); // waiting again, at the second note
    expect(r.e.keyDown(74).kind).toBe('hit');
    r.run(0.7);
    expect(r.e.keyDown(76).kind).toBe('hit'); // a little early is fine
    r.run(10);
    expect(r.e.status).toBe('done');
    expect(r.e.stats).toMatchObject({ hit: 3, wrong: 1 });
    expect(accuracy(r.e.stats)).toBeCloseTo(0.75, 5);
    expect(r.played.map((p) => p.midi)).toEqual([48, 55, 40]);
  });

  it('learn mode with both hands wants every key of a chord, in any order', () => {
    const r = rig(mini, { mode: 'learn', hands: 'both' });
    r.e.start();
    r.run(5);
    expect(r.e.hints().map((n) => n.midi).sort()).toEqual([48, 72]);
    r.e.keyDown(72);
    r.run(2);
    expect(r.e.beat).toBe(0); // still waiting for the left hand
    expect(r.e.hints().map((n) => n.midi)).toEqual([48]);
    r.e.keyDown(48);
    r.run(0.5);
    expect(r.e.beat).toBeGreaterThan(0);
  });

  it('pause holds the clock and resume carries on from the same beat', () => {
    const r = rig(mini, { mode: 'listen' });
    r.e.start();
    r.runToBeat(0.5);
    r.e.pause();
    const at = r.e.beat;
    r.run(5);
    expect(r.e.beat).toBe(at);
    r.e.resume();
    r.run(0.25);
    expect(r.e.beat).toBeCloseTo(at + 0.25, 2);
  });

  it('every real song plays through to the end in listen mode', () => {
    for (const s of SONGS) {
      const r = rig(s, { mode: 'listen' });
      r.e.start();
      r.run((s.endBeat * 60) / s.bpm + 10, 0.02);
      expect(r.e.status, s.title).toBe('done');
      expect(r.played.length, s.title).toBe(s.notes.length);
      expect(r.e.notes.every((n) => n.st !== PENDING), s.title).toBe(true);
    }
  });

  it('a typed song is played with letters, and one letter sounds its whole chord', () => {
    const r = rig(typedMini, { mode: 'play', hands: 'both' });
    expect(r.e.userNotes.map((n) => n.ch).join('')).toBe('WOHE');
    r.e.start();
    r.runToBeat(0);
    expect(r.e.keyDown('H').kind).toBe('stray'); // right letter, wrong moment
    expect(r.e.keyDown('O')).toMatchObject({ kind: 'hit', q: 'perfect' });
    const w = r.e.keyDown('W');
    expect(w).toMatchObject({ kind: 'hit', q: 'perfect' });
    expect(w.note.also.map((x) => x.midi)).toEqual([48]);
    r.runToBeat(1);
    expect(r.e.keyDown(74).kind).toBe('stray'); // pitches mean nothing here
    expect(r.e.keyDown('H').kind).toBe('hit');
    r.run(6);
    expect(r.e.stats).toMatchObject({ hit: 3, miss: 1, stray: 2 });
  });

  it('a typed song in listen mode sounds every note, chords included', () => {
    const r = rig(typedMini, { mode: 'listen' });
    r.e.start();
    r.run(12);
    expect(r.played.map((p) => p.midi).sort((a, b) => a - b)).toEqual([40, 48, 52, 55, 72, 74]);
    expect(r.e.userNotes).toEqual([]);
  });

  it('one-hand modes hand over only that hand\'s letters', () => {
    expect(rig(typedMini, { mode: 'learn', hands: 'right' }).e.userNotes.map((n) => n.ch).join('')).toBe('OH');
    expect(rig(typedMini, { mode: 'learn', hands: 'left' }).e.userNotes.map((n) => n.ch).join('')).toBe('WE');
  });

  it('learn mode follows a typist who runs ahead, and still waits for a slow one', () => {
    const r = rig(typedMini, { mode: 'learn', hands: 'right' });
    r.e.start();
    r.run(0.2); // still in the run-up, well before the first note
    expect(r.e.beat).toBeLessThan(-1);
    expect(r.e.keyDown('H').kind).toBe('wrong'); // next letter is O
    expect(r.e.keyDown('O').kind).toBe('hit'); // typed early: the song jumps to it
    expect(r.e.beat).toBe(0);
    r.run(0.05);
    expect(r.played.map((p) => p.midi).sort((a, b) => a - b)).toEqual([48, 52]); // the chord due on that beat still sounds
    expect(r.e.keyDown('H').kind).toBe('hit'); // and again, a whole beat early
    expect(r.e.beat).toBe(1);
    r.run(10);
    expect(r.e.status).toBe('done');
    expect(r.e.stats).toMatchObject({ hit: 2, wrong: 1 });

    const slow = rig(typedMini, { mode: 'learn', hands: 'left' });
    slow.e.start();
    slow.run(30);
    expect(slow.e.beat).toBe(0);
    expect(slow.e.waiting).toBe(true);
    expect(slow.e.hints().map((n) => n.ch)).toEqual(['W']);
    expect(slow.e.keyDown('W').kind).toBe('hit');
    expect(slow.e.keyDown('E').kind).toBe('hit'); // two beats early: skips the tune note in between
    expect(slow.e.notes.find((n) => n.ch === 'H').st).toBe(SKIPPED);
    slow.run(0.05);
    expect(slow.played.map((p) => p.midi)).toEqual([72]); // H (74) was jumped over, not bunched in
  });

  it('every real song can be typed start to finish, each hand and both', () => {
    for (const s of SONGS) {
      const t = typedSong(s);
      for (const hands of ['right', 'left', 'both']) {
        const r = rig(t, { mode: 'learn', hands });
        r.e.start();
        let guard = 0;
        while (r.e.status !== 'done' && guard++ < 5000) {
          r.run(0.02, 0.02);
          for (const n of r.e.hints()) expect(r.e.keyDown(n.ch).kind, `${s.title} ${hands} ${n.ch}`).toBe('hit');
        }
        expect(r.e.status, `${s.title} ${hands}`).toBe('done');
        expect(r.e.stats.hit).toBe(r.e.stats.total);
        expect(r.e.stats.wrong).toBe(0);
        const mine = hands === 'both' ? ['R', 'L'] : [hands === 'left' ? 'L' : 'R'];
        expect(r.e.stats.total).toBe(mine.reduce((sum, role) => sum + t.parts[role].count, 0));
      }
    }
  });

  it('draws every song\'s word lanes at any moment without tripping', () => {
    // a stand-in canvas: swallows every drawing call, counts the letters drawn
    const canvas = () => {
      const seen = [];
      const g = new Proxy({}, {
        get: (_, k) => {
          if (k === 'seen') return seen;
          if (k === 'measureText') return (t) => ({ width: 9 * String(t).length });
          if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
          if (k === 'fillText') return (t) => { seen.push(String(t)); };
          return () => {};
        },
        set: () => true,
      });
      return g;
    };
    for (const s of SONGS) {
      const t = typedSong(s);
      for (const [mode, hands, lanes] of [['listen', 'right', 2], ['learn', 'left', 1], ['play', 'both', 2]]) {
        const r = rig(t, { mode, hands });
        expect(lanesFor(r.e)).toHaveLength(lanes);
        r.e.start();
        for (const [w, h] of [[1100, 520], [640, 300], [320, 240]]) {
          const g = canvas();
          const active = drawWordStage(g, { w, h, engine: r.e, now: r.t, fx: [{ kind: 'wrong', ch: 'Q', role: 'L', born: r.t }, { kind: 'miss', role: 'R', born: r.t }] });
          expect(active).toBeInstanceOf(Map);
          expect(g.seen.join(' ')).toContain(t.parts[lanes === 1 ? 'L' : 'R'].words[0].text[0]);
        }
        r.run(t.beats / r.e.bps / 2, 0.05); // half-way through
        const g = canvas();
        const active = drawWordStage(g, { w: 1100, h: 520, engine: r.e, now: r.t, fx: [] });
        // while listening, the letters now sounding are reported so the keyboard drawing can light them
        for (const [code, role] of active) {
          expect(code).toMatch(/^Key[A-Z]$/);
          expect(handOfLetter(code.slice(3))).toBe(role);
        }
        if (mode !== 'listen') expect(active.size).toBe(0);
      }
    }
  });

  it('a recording replays as a song with one second per beat', () => {
    const song = takeToSong({ id: 'x', name: 'Take', notes: [{ t: 0.15, midi: 72, d: 0.4, v: 0.9 }, { t: 1, midi: 48, d: 2, v: 0.9 }] });
    expect(song.bpm).toBe(60);
    expect(song.endBeat).toBe(3);
    expect(song.notes.map((n) => n.role)).toEqual(['R', 'L']);
  });
});
