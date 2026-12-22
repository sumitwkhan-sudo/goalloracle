// Laptop keyboard -> piano mapping.
//
// One pitch = one physical key, split at middle C like a real piano:
//   bottom two rows  = left hand,  G2..B3
//   top two rows     = right hand, C4..A5
// White notes sit on the letter rows (Z.. and Q..). Black notes sit on the
// row directly above, in the gap between the two letters they fall between,
// exactly where a piano's black keys sit between its white ones. That gives
// a continuous three-octave range with no duplicated notes.
//
// Keys are matched by physical position (KeyboardEvent.code), so this works
// the same on any language layout.

const TABLE = [
  // bottom rows — left hand
  ['KeyZ', 'Z', 43], ['KeyS', 'S', 44], ['KeyX', 'X', 45], ['KeyD', 'D', 46],
  ['KeyC', 'C', 47], ['KeyV', 'V', 48], ['KeyG', 'G', 49], ['KeyB', 'B', 50],
  ['KeyH', 'H', 51], ['KeyN', 'N', 52], ['KeyM', 'M', 53], ['KeyK', 'K', 54],
  ['Comma', ',', 55], ['KeyL', 'L', 56], ['Period', '.', 57], ['Semicolon', ';', 58],
  ['Slash', '/', 59],
  // top rows — right hand
  ['KeyQ', 'Q', 60], ['Digit2', '2', 61], ['KeyW', 'W', 62], ['Digit3', '3', 63],
  ['KeyE', 'E', 64], ['KeyR', 'R', 65], ['Digit5', '5', 66], ['KeyT', 'T', 67],
  ['Digit6', '6', 68], ['KeyY', 'Y', 69], ['Digit7', '7', 70], ['KeyU', 'U', 71],
  ['KeyI', 'I', 72], ['Digit9', '9', 73], ['KeyO', 'O', 74], ['Digit0', '0', 75],
  ['KeyP', 'P', 76], ['BracketLeft', '[', 77], ['Equal', '=', 78], ['BracketRight', ']', 79],
  ['Backslash', '\\', 81],
];

export const LOW = 43; // G2
export const HIGH = 81; // A5
export const SPLIT = 60; // middle C: first note of the top rows

const BLACK = new Set([1, 3, 6, 8, 10]);
export const isBlack = (midi) => BLACK.has(((midi % 12) + 12) % 12);

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (midi) => NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);

export const KEYS = TABLE.map(([code, label, midi]) => ({
  code, label, midi, black: isBlack(midi), upper: midi >= SPLIT,
}));
export const CODE_TO_KEY = Object.fromEntries(KEYS.map((k) => [k.code, k]));
export const MIDI_TO_KEY = Object.fromEntries(KEYS.map((k) => [k.midi, k]));

// Physical rows for the on-screen laptop keyboard. `offset` is the row's
// left indent in key-widths (the real stagger of a standard keyboard), and
// a third tuple entry is a key width other than 1.
export const LAYOUT = [
  { offset: 0, keys: [['Backquote', '`'], ['Digit1', '1'], ['Digit2', '2'], ['Digit3', '3'], ['Digit4', '4'], ['Digit5', '5'], ['Digit6', '6'], ['Digit7', '7'], ['Digit8', '8'], ['Digit9', '9'], ['Digit0', '0'], ['Minus', '-'], ['Equal', '=']] },
  { offset: 1.5, keys: [['KeyQ', 'Q'], ['KeyW', 'W'], ['KeyE', 'E'], ['KeyR', 'R'], ['KeyT', 'T'], ['KeyY', 'Y'], ['KeyU', 'U'], ['KeyI', 'I'], ['KeyO', 'O'], ['KeyP', 'P'], ['BracketLeft', '['], ['BracketRight', ']'], ['Backslash', '\\', 1.5]] },
  { offset: 1.75, keys: [['KeyA', 'A'], ['KeyS', 'S'], ['KeyD', 'D'], ['KeyF', 'F'], ['KeyG', 'G'], ['KeyH', 'H'], ['KeyJ', 'J'], ['KeyK', 'K'], ['KeyL', 'L'], ['Semicolon', ';'], ['Quote', "'"]] },
  { offset: 2.25, keys: [['KeyZ', 'Z'], ['KeyX', 'X'], ['KeyC', 'C'], ['KeyV', 'V'], ['KeyB', 'B'], ['KeyN', 'N'], ['KeyM', 'M'], ['Comma', ','], ['Period', '.'], ['Slash', '/']] },
];

// Geometry of the on-screen piano strip (and the falling-note lanes above
// it) for a given pixel width. The two hands are drawn as two keyboards
// with a small gap at middle C.
export function pianoGeometry(width, { pad = 12, gap = 14 } = {}) {
  const whites = [];
  for (let m = LOW; m <= HIGH; m++) if (!isBlack(m)) whites.push(m);
  const w = (width - pad * 2 - gap) / whites.length;
  const rects = {};
  let x = pad;
  for (const m of whites) {
    if (m === SPLIT) x += gap;
    rects[m] = { x, w, black: false };
    x += w;
  }
  const bw = w * 0.62;
  for (let m = LOW; m <= HIGH; m++) {
    if (!isBlack(m)) continue;
    const left = rects[m - 1];
    rects[m] = { x: left.x + left.w - bw / 2, w: bw, black: true };
  }
  const split = rects[SPLIT].x - gap / 2;
  return { rects, whiteW: w, blackW: bw, split, pad };
}
