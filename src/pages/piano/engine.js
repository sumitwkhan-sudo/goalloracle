// The game clock and rules. No DOM, no audio: it is handed a clock and an
// output to play notes through, which keeps it testable.
//
// Three ways to run a song:
//   listen  everything plays itself
//   learn   the song stops at each of your notes and waits for the right key
//   play    notes fall in time and each key press is judged on its timing
//
// `hands` decides which notes are yours: the right hand (melody), the left
// hand, or both. Whatever is not yours is played for you.
//
// A key press is matched against the notes you owe. For a typed song (see
// words.js) the key is a letter and each note carries the letter that plays
// it; otherwise the key is the pitch itself.

export const PENDING = 0;
export const HIT = 1;
export const MISS = 2;
export const AUTO = 3;
export const SKIPPED = 4; // jumped over without sounding (learn mode, typed ahead)

// How close a key press must be to the note, in seconds either side.
export const WINDOWS = { perfect: 0.065, good: 0.13, ok: 0.21 };
const WEIGHT = { perfect: 1, good: 0.8, ok: 0.5 };
const LOOKAHEAD = 0.09; // seconds of audio scheduled ahead of the clock
const EARLY = 0.4; // learn mode: how early a correct key is still accepted
const TAIL = 1.6; // seconds of ring-out after the last note

export function judge(deltaSec) {
  const a = Math.abs(deltaSec);
  if (a <= WINDOWS.perfect) return 'perfect';
  if (a <= WINDOWS.good) return 'good';
  if (a <= WINDOWS.ok) return 'ok';
  return null;
}

export function accuracy(stats) {
  if (!stats || !stats.total) return 0;
  if (stats.mode === 'learn') {
    const tries = stats.hit + stats.wrong;
    return tries ? stats.hit / tries : 0;
  }
  return (stats.perfect * WEIGHT.perfect + stats.good * WEIGHT.good + stats.ok * WEIGHT.ok) / stats.total;
}

export function starsFor(acc) {
  if (acc >= 0.93) return 3;
  if (acc >= 0.8) return 2;
  if (acc >= 0.6) return 1;
  return 0;
}

export const isUserRole = (role, mode, hands) => {
  if (mode === 'listen' || role === 'F') return false;
  if (role === 'R') return hands !== 'left';
  return hands !== 'right';
};

const velocityFor = (n, mode) => {
  if (n.v !== undefined) return n.v;
  if (n.role === 'F') return 0.42;
  if (n.role === 'L') return mode === 'listen' ? 0.6 : 0.56;
  return 0.84;
};

export class Engine {
  constructor({ now, out, onJudge, onDone } = {}) {
    this.now = now;
    this.out = out;
    this.onJudge = onJudge || (() => {});
    this.onDone = onDone || (() => {});
    this.song = null;
    this.status = 'idle';
    this.notes = [];
    this.beat = 0;
    this.waiting = false;
  }

  load(song, { mode = 'listen', hands = 'right', tempo = 1, metronome = false } = {}) {
    this.song = song;
    this.mode = mode;
    this.hands = hands;
    this.tempo = tempo;
    this.metronome = metronome;
    this.notes = song.notes.map((n) => ({
      ...n, user: isUserRole(n.role, mode, hands), st: PENDING, q: null,
    }));
    this.userNotes = this.notes.filter((n) => n.user);
    this.autoNotes = this.notes.filter((n) => !n.user);
    this.uPtr = 0;
    this.aPtr = 0;
    this.stats = {
      mode, total: this.userNotes.length,
      perfect: 0, good: 0, ok: 0, miss: 0, hit: 0, wrong: 0, stray: 0, combo: 0, maxCombo: 0,
    };
    this.status = 'idle';
    this.waiting = false;
    this.beat = -this.leadIn();
    this.nextClick = this.beat;
    return this;
  }

  get bps() { return (this.song.bpm / 60) * this.tempo; }

  // Empty run-up before the first note, so it can be seen falling. A whole
  // number of clicks, so the count-in lands on the beat.
  leadIn() {
    const pulse = this.song.pulse || 1;
    const secs = this.mode === 'learn' ? 1.6 : 3;
    return Math.max(pulse, Math.ceil((secs * this.bps) / pulse) * pulse);
  }

  start() {
    if (!this.song) return;
    this.anchorBeat = this.beat;
    this.anchorTime = this.now();
    this.status = 'running';
  }

  pause() {
    if (this.status !== 'running') return;
    this.beat = this.currentBeat();
    this.status = 'paused';
  }

  resume() {
    if (this.status !== 'paused') return;
    this.anchorBeat = this.beat;
    this.anchorTime = this.now();
    this.status = 'running';
  }

  stop() {
    if (this.song) this.load(this.song, { mode: this.mode, hands: this.hands, tempo: this.tempo, metronome: this.metronome });
  }

  setTempo(tempo) {
    if (this.status === 'running') {
      this.anchorBeat = this.currentBeat();
      this.anchorTime = this.now();
    }
    this.tempo = tempo;
  }

  // Time of the next note the player still owes, or null.
  pendingTime() {
    const u = this.userNotes;
    while (this.uPtr < u.length && u[this.uPtr].st !== PENDING) this.uPtr += 1;
    return this.uPtr < u.length ? u[this.uPtr].t : null;
  }

  currentBeat() {
    if (this.status !== 'running') return this.beat;
    let b = this.anchorBeat + (this.now() - this.anchorTime) * this.bps;
    if (this.mode === 'learn') {
      const g = this.pendingTime();
      if (g !== null && b > g) b = g;
    }
    return b;
  }

  tick() {
    if (this.status !== 'running') return;
    const now = this.now();
    const bps = this.bps;
    let b = this.anchorBeat + (now - this.anchorTime) * bps;
    let limit = b + LOOKAHEAD * bps;

    if (this.mode === 'learn') {
      const g = this.pendingTime();
      if (g !== null && b >= g) {
        // Hold the song at this note until it is played.
        b = g;
        this.anchorBeat = g;
        this.anchorTime = now;
        this.waiting = true;
      } else {
        this.waiting = false;
      }
      if (g !== null) limit = Math.min(limit, g);
    }
    this.beat = b;

    // Play whatever is not the player's to play.
    const a = this.autoNotes;
    while (this.aPtr < a.length && a[this.aPtr].t <= limit + 1e-9) {
      const n = a[this.aPtr++];
      const when = Math.max(now, this.anchorTime + (n.t - this.anchorBeat) / bps);
      n.st = AUTO;
      this.out.play(n.midi, when, n.d / bps, velocityFor(n, this.mode), n.role);
      // the rest of a chord that shares this note's letter
      if (n.also) for (const x of n.also) this.out.play(x.midi, when, x.d / bps, velocityFor(x, this.mode), x.role);
    }

    // Count-in clicks before the first note (and all the way through if the
    // metronome is switched on).
    const pulse = this.song.pulse || 1;
    while (this.nextClick <= limit + 1e-9) {
      const c = this.nextClick;
      this.nextClick += pulse;
      const counting = c < -1e-9 && this.mode !== 'learn';
      if (!counting && !(this.metronome && c <= this.song.beats)) continue;
      const rel = c - (this.song.pickup || 0);
      const accent = Math.abs(rel / this.song.barBeats - Math.round(rel / this.song.barBeats)) < 1e-6;
      this.out.click(Math.max(now, this.anchorTime + (c - this.anchorBeat) / bps), accent);
    }

    // In play mode, a note that slips past unplayed is a miss.
    if (this.mode === 'play') {
      const u = this.userNotes;
      for (let i = this.uPtr; i < u.length; i++) {
        const n = u[i];
        if ((b - n.t) / bps <= WINDOWS.ok) break;
        if (n.st !== PENDING) continue;
        n.st = MISS;
        this.stats.miss += 1;
        this.stats.combo = 0;
        this.onJudge(n, 'miss');
      }
      this.pendingTime();
    }

    if (b >= this.song.endBeat + TAIL * bps) {
      this.status = 'done';
      this.onDone(this.stats);
    }
  }

  // Typed songs in learn mode follow the typist: the right letter, typed
  // ahead of time, pulls the song forward to its note. Whatever the song
  // would have played by itself in between is dropped rather than bunched up.
  skipTo(beat) {
    const a = this.autoNotes;
    while (this.aPtr < a.length && a[this.aPtr].t < beat - 1e-9) a[this.aPtr++].st = SKIPPED;
    const pulse = this.song.pulse || 1;
    while (this.nextClick < beat - 1e-9) this.nextClick += pulse;
    this.anchorBeat = beat;
    this.anchorTime = this.now();
    this.beat = beat;
  }

  // A key went down. Says whether it matched a note of the song.
  keyDown(key) {
    if (this.status !== 'running' || this.mode === 'listen' || !this.userNotes.length) return { kind: 'free' };
    const bps = this.bps;
    const b = this.currentBeat();
    const s = this.stats;
    const typed = !!this.song.typed;
    const wants = (n) => (typed ? n.ch : n.midi) === key;

    if (this.mode === 'play') {
      let best = null;
      let bestAbs = Infinity;
      const u = this.userNotes;
      for (let i = this.uPtr; i < u.length; i++) {
        const n = u[i];
        const dt = (n.t - b) / bps;
        if (dt > WINDOWS.ok) break;
        if (n.st !== PENDING || !wants(n)) continue;
        const abs = Math.abs(dt);
        if (abs <= WINDOWS.ok && abs < bestAbs) { best = n; bestAbs = abs; }
      }
      if (!best) { s.stray += 1; return { kind: 'stray' }; }
      const q = judge(bestAbs);
      best.st = HIT;
      best.q = q;
      s[q] += 1;
      s.hit += 1;
      s.combo += 1;
      s.maxCombo = Math.max(s.maxCombo, s.combo);
      this.onJudge(best, q);
      return { kind: 'hit', note: best, q };
    }

    // learn
    const g = this.pendingTime();
    if (g === null) return { kind: 'free' };
    const early = (g - b) / bps > EARLY;
    if (early && !typed) return { kind: 'stray' };
    const u = this.userNotes;
    for (let i = this.uPtr; i < u.length && u[i].t <= g + 1e-9; i++) {
      const n = u[i];
      if (n.st !== PENDING || !wants(n)) continue;
      if (early) this.skipTo(g);
      n.st = HIT;
      n.q = 'hit';
      s.hit += 1;
      s.combo += 1;
      s.maxCombo = Math.max(s.maxCombo, s.combo);
      this.onJudge(n, 'hit');
      return { kind: 'hit', note: n, q: 'hit' };
    }
    s.wrong += 1;
    s.combo = 0;
    return { kind: 'wrong' };
  }

  // Keys to point at: the next note(s) the player owes (learn mode).
  hints() {
    if (this.status !== 'running' || this.mode !== 'learn') return [];
    const g = this.pendingTime();
    if (g === null) return [];
    const out = [];
    const u = this.userNotes;
    for (let i = this.uPtr; i < u.length && u[i].t <= g + 1e-9; i++) {
      if (u[i].st === PENDING) out.push(u[i]);
    }
    return out;
  }

  progress() {
    if (!this.song) return 0;
    return Math.min(1, Math.max(0, this.beat / this.song.beats));
  }
}

// A recording is replayed by treating it as a one-voice song at 60 bpm,
// where one beat is one second.
export function takeToSong(take) {
  const notes = take.notes.map((n, i) => ({
    id: i, t: n.t, d: n.d, midi: n.midi, v: n.v, role: n.midi >= 60 ? 'R' : 'L',
  }));
  const end = notes.reduce((mx, n) => Math.max(mx, n.t + n.d), 0);
  return {
    id: `take:${take.id}`, title: take.name, composer: 'Your recording', isTake: true,
    bpm: 60, barBeats: 4, pulse: 1, pickup: 0, notes, beats: end, endBeat: end,
  };
}
