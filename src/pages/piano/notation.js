// A tiny text notation for writing arrangements by hand.
//
//   E5          a note lasting the voice's default length
//   E5:1.5      a note lasting 1.5 beats
//   C3:.25~2    a note that takes .25 beats of the line but rings for 2
//   D4+F#4:2    two notes struck together
//   r:3         a rest
//   @.25        change the default length from here on
//   |           bar line — checked, so a miscounted bar fails loudly
//
// One beat is a quarter note. Durations are binary fractions so positions
// stay exact.

const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function pitchToMidi(p) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(p);
  if (!m) throw new Error(`Bad pitch "${p}"`);
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return 12 * (Number(m[3]) + 1) + STEP[m[1]] + acc;
}

export function parseVoice(src, { role, unit = 1, barBeats = 0, pickup = 0, hold = null } = {}) {
  const notes = [];
  let pos = 0;
  let def = unit;
  let bar = 0;
  for (const tok of src.trim().split(/\s+/)) {
    if (tok === '|') {
      if (barBeats) {
        const rel = pos - pickup;
        const off = rel / barBeats;
        if (rel < -1e-9 || Math.abs(off - Math.round(off)) > 1e-9) {
          throw new Error(`Bar ${bar} of the ${role} voice ends at beat ${pos}, not on a bar line`);
        }
      }
      bar += 1;
      continue;
    }
    if (tok[0] === '@') { def = Number(tok.slice(1)); continue; }
    const m = /^([^:~]+)(?::([\d.]+))?(?:~([\d.]+))?$/.exec(tok);
    if (!m) throw new Error(`Bad token "${tok}"`);
    const adv = m[2] !== undefined ? Number(m[2]) : def;
    if (!(adv > 0)) throw new Error(`Bad length in "${tok}"`);
    if (m[1] !== 'r') {
      const d = m[3] !== undefined ? Number(m[3]) : (hold ?? adv);
      for (const p of m[1].split('+')) notes.push({ t: pos, d, midi: pitchToMidi(p), role });
    }
    pos += adv;
  }
  return { notes, length: pos };
}

// Turn a song definition into the flat, time-sorted note list the player uses.
export function buildSong(def) {
  const notes = [];
  let beats = 0;
  for (const v of def.voices) {
    const r = parseVoice(v.src, {
      role: v.role, unit: v.unit, hold: v.hold, barBeats: def.barBeats, pickup: def.pickup || 0,
    });
    notes.push(...r.notes);
    beats = Math.max(beats, r.length);
  }
  notes.sort((a, b) => a.t - b.t || a.midi - b.midi);
  notes.forEach((n, i) => { n.id = i; });
  const endBeat = notes.reduce((mx, n) => Math.max(mx, n.t + n.d), beats);
  const { voices, ...meta } = def;
  return { pickup: 0, pulse: 1, ...meta, notes, beats, endBeat };
}
