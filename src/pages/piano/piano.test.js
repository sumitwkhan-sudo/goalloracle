import { describe, it, expect } from 'vitest';
import { KEYS, MIDI_TO_KEY, LOW, HIGH, SPLIT, LAYOUT, pianoGeometry } from './keymap';
import { parseVoice, pitchToMidi } from './notation';
import { SONGS, SONG_BY_ID } from './songs';
import { Engine, judge, accuracy, starsFor, takeToSong, WINDOWS, HIT, MISS, AUTO, PENDING } from './engine';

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

  it('splits the hands at middle C and puts black notes on the row above', () => {
    expect(MIDI_TO_KEY[SPLIT].label).toBe('Q');
    expect(MIDI_TO_KEY[SPLIT - 1].label).toBe('/');
    const rowOf = (code) => LAYOUT.findIndex((r) => r.keys.some((k) => k[0] === code));
    for (const k of KEYS) {
      const want = k.upper ? (k.black ? 0 : 1) : (k.black ? 2 : 3);
      expect(rowOf(k.code), k.label).toBe(want);
    }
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
  it('has five pieces in rising order of difficulty', () => {
    expect(SONGS.map((s) => s.level)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(SONGS.map((s) => s.id)).size).toBe(5);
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

  it('opens each piece on the right keys', () => {
    const first = (id, role, n) => labels(SONG_BY_ID[id].notes.filter((x) => x.role === role).slice(0, n));
    expect(first('ode-to-joy', 'R', 8)).toBe('P P [ ] ] [ P O');
    expect(first('gymnopedie-1', 'R', 6)).toBe('= \\ ] = 9 U');
    expect(first('fur-elise', 'R', 9)).toBe('P 0 P 0 P U O I Y');
    expect(first('fur-elise', 'L', 3)).toBe('X N .');
    expect(first('canon-in-d', 'L', 8)).toBe('V Z X N M V M ,');
    // Prelude bar 1, both hands in playing order: C E | G C E G C E
    expect(labels(SONG_BY_ID['prelude-in-c'].notes.slice(0, 8))).toBe('Q E T I P T I P');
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

  it('a recording replays as a song with one second per beat', () => {
    const song = takeToSong({ id: 'x', name: 'Take', notes: [{ t: 0.15, midi: 72, d: 0.4, v: 0.9 }, { t: 1, midi: 48, d: 2, v: 0.9 }] });
    expect(song.bpm).toBe(60);
    expect(song.endBeat).toBe(3);
    expect(song.notes.map((n) => n.role)).toEqual(['R', 'L']);
  });
});
