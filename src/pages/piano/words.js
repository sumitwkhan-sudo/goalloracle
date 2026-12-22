// Songs are typed, not fingered.
//
// Each hand's part comes with a line of words: one letter for every note
// that hand strikes (notes struck together share a letter). A letter is not
// a pitch. Typing the next letter of the words plays the next note of the
// song, whatever note that is, so a tune is remembered as a sentence rather
// than as a string of unrelated keys.
//
// The two hands never share a letter: the tune (right hand) is spelled only
// with letters the right hand types, the backing (left hand) only with
// letters the left hand types. Each hand stays on its own half of the
// keyboard, the way it does when typing, and the two parts can be played
// together without the hands getting in each other's way.

import { LEFT_LETTERS, RIGHT_LETTERS } from './keymap';

const PARTS = [
  { role: 'R', hand: 'right', letters: RIGHT_LETTERS },
  { role: 'L', hand: 'left', letters: LEFT_LETTERS },
];

// "oh my\nonly joy" -> lines of words, and the same words as one flat list
// that knows which letters (by position) each word covers.
export function parseLyric(text) {
  const lines = [];
  const words = [];
  let letters = '';
  for (const row of text.trim().split('\n')) {
    const list = row.trim().split(/\s+/).filter(Boolean);
    if (!list.length) continue;
    const from = words.length;
    for (const w of list) {
      if (!/^[a-z]+$/.test(w)) throw new Error(`Bad word "${w}": lower-case letters only`);
      words.push({ text: w.toUpperCase(), from: letters.length, to: letters.length + w.length - 1, line: lines.length });
      letters += w.toUpperCase();
    }
    lines.push({ from, to: words.length - 1 });
  }
  return { lines, words, letters };
}

const cache = new WeakMap();

// A song with its words attached: every note a hand strikes now carries the
// letter that plays it. Throws if the words do not fit the notes, so a
// miscounted lyric fails loudly instead of drifting out of step.
export function typedSong(song) {
  if (cache.has(song)) return cache.get(song);
  if (!song.lyrics) throw new Error(`${song.title} has no words`);

  const notes = song.notes.filter((n) => n.role === 'F').map((n) => ({ ...n }));
  const parts = {};
  let lo = Infinity;
  let hi = -Infinity;

  for (const { role, hand, letters: allowed } of PARTS) {
    const lyric = parseLyric(song.lyrics[hand]);
    for (const ch of lyric.letters) {
      if (!allowed.includes(ch)) throw new Error(`${song.title}, ${hand} hand: "${ch}" is not a ${hand}-hand letter`);
    }

    // notes struck together are one key press
    const groups = [];
    for (const n of song.notes) {
      if (n.role !== role) continue;
      lo = Math.min(lo, n.midi);
      hi = Math.max(hi, n.midi);
      const g = groups[groups.length - 1];
      if (g && Math.abs(g[0].t - n.t) < 1e-9) g.push(n);
      else groups.push([n]);
    }
    if (groups.length !== lyric.letters.length) {
      throw new Error(`${song.title}, ${hand} hand: ${lyric.letters.length} letters for ${groups.length} notes`);
    }

    let gap = Infinity;
    let w = 0;
    groups.forEach((g, li) => {
      while (lyric.words[w].to < li) w += 1;
      const lead = g[g.length - 1]; // the top note of a chord
      const also = g.slice(0, -1).map(({ midi, d }) => ({ midi, d, role }));
      notes.push({ ...lead, ch: lyric.letters[li], li, w, ...(also.length ? { also } : null) });
      if (li) gap = Math.min(gap, g[0].t - groups[li - 1][0].t);
    });
    parts[role] = { hand, words: lyric.words, lines: lyric.lines, count: groups.length, gap };
  }

  notes.sort((a, b) => a.t - b.t || a.midi - b.midi);
  const out = { ...song, typed: true, notes, parts, lo, hi };
  cache.set(song, out);
  return out;
}

// The words of one hand as short rows for reading before a run. A row that
// is one word over and over is written "hip x4", a run of such rows is
// written "hip, hop, pop (each x4)", and rows that repeat are written once.
export function lyricRows(part) {
  const rows = part.lines.map(({ from, to }) => {
    const list = part.words.slice(from, to + 1).map((w) => w.text.toLowerCase());
    const same = list.length > 1 && list.every((w) => w === list[0]);
    return { text: same ? list[0] : list.join(' '), each: same ? list.length : 0, times: 1 };
  });
  const out = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && r.each && last.text === r.text) last.each += r.each; // the same word, still going
    else if (last && r.each && last.each === r.each) last.text += `, ${r.text}`;
    else if (last && !r.each && !last.each && last.text === r.text) last.times += 1;
    else out.push(r);
  }
  const text = out.map((r) => {
    if (r.each) return r.text.includes(',') ? `${r.text} (each \u00d7${r.each})` : `${r.text} \u00d7${r.each}`;
    return r.times > 1 ? `${r.text} (\u00d7${r.times})` : r.text;
  });
  // a pair of rows sung twice running: say so instead of spelling it out again
  for (let i = 0; i + 3 < text.length; i++) {
    if (text[i] === text[i + 2] && text[i + 1] === text[i + 3]) text.splice(i + 2, 2, '(both again)');
  }
  return text;
}
