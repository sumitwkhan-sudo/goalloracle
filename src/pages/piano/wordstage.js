// Draws the stage for a typed song: each hand's words slide right to left
// along their own lane, one tile per letter, and a letter is typed as its
// tile reaches the line. Under each lane is the sentence being typed; above
// the lanes the same notes are drawn by pitch, so the shape of the music is
// still on show. Pure canvas drawing — it reads the engine's state each
// frame and keeps none of its own.

import { PENDING, HIT, MISS, AUTO } from './engine';
import { FONT, HAND, rr, vgrad } from './stage';

const LOOK_MAX = 7; // most seconds of music on screen (slow songs)
const LOOK_MIN = 3.2; // fewest, before tiles are allowed to shrink instead
const FLASH = 0.28; // seconds a letter stays lit after it sounds
const LABEL = { R: 'RIGHT HAND  \u00b7  THE TUNE', L: 'LEFT HAND  \u00b7  THE BACKING' };
const DONE_INK = { R: '#f5a136', L: '#5a9df2' };
// Every other word is a shade deeper, so that in a fast run, where the tiles
// touch, you can still see where one word stops and the next starts.
const DEEP = { R: { top: '#f9b955', bot: '#de7f17' }, L: { top: '#74b4f6', bot: '#2f6fd0' } };

const lettersOf = new WeakMap(); // engine.notes -> { R: [...], L: [...] }

// Which hands' words are on screen: yours, or both while just listening.
export function lanesFor(e) {
  if (e.mode === 'listen' || e.hands === 'both') return ['R', 'L'];
  return [e.hands === 'left' ? 'L' : 'R'];
}

const sounded = (n) => n.st === HIT || n.st === AUTO;

// view: { w, h, engine, now, fx: [{kind, role, ch, born}] }
// Returns the letters now sounding by themselves (Listen mode), as
// Map<'KeyX', role>, for lighting up the on-screen keyboard.
export function drawWordStage(g, view) {
  const { w, h, engine: e, now, fx } = view;
  const song = e.song;
  const active = new Map();

  g.fillStyle = '#0b0d12';
  g.fillRect(0, 0, w, h);
  if (!song || !song.typed) return active;

  let by = lettersOf.get(e.notes);
  if (!by) {
    by = { R: [], L: [] };
    for (const n of e.notes) if (n.ch) by[n.role].push(n);
    lettersOf.set(e.notes, by);
  }

  const roles = lanesFor(e);
  const bps0 = song.bpm / 60;
  const bps = e.bps;
  const beat = e.beat;
  const playing = e.mode !== 'listen';

  // ── scale: how far apart letters sit ───────────────────────────────────
  const nowX = Math.round(Math.max(88, Math.min(200, w * 0.19)));
  const span = Math.max(120, w - nowX - 18);
  const gap = Math.min(...roles.map((r) => song.parts[r].gap));
  const ppb = Math.max(span / (LOOK_MAX * bps0), Math.min(46 / gap, Math.max(32 / gap, span / (LOOK_MIN * bps0))));
  const T = Math.round(Math.max(22, Math.min(44, gap * ppb - 4)));
  const xOf = (t) => nowX + (t - beat) * ppb;

  // ── layout: lanes stacked up from the bottom, notes above them ─────────
  const roomy = h >= 150 + roles.length * (T + 88);
  const blockH = T + (roomy ? 88 : 62);
  const blocks = {};
  let y = h - 8;
  for (const r of [...roles].reverse()) {
    const top = y - blockH;
    blocks[r] = { top, bandY: top + 18, tileY: top + 18 + 7 + T / 2, lyricY: top + 18 + T + 14 + 20, nextY: roomy ? top + 18 + T + 14 + 46 : null };
    y = top - 2;
  }
  const lanesTop = y;
  const rollTop = 40;
  const rollBot = lanesTop - 10;
  const showRoll = rollBot - rollTop >= 54;

  // ── bar lines ──────────────────────────────────────────────────────────
  const leftBeat = beat - (nowX + 40) / ppb;
  const rightBeat = beat + (w - nowX + 40) / ppb;
  const pick = song.pickup || 0;
  g.fillStyle = 'rgba(255,255,255,0.06)';
  for (let k = Math.ceil((leftBeat - pick) / song.barBeats); pick + k * song.barBeats <= rightBeat; k++) {
    const b = pick + k * song.barBeats;
    if (b < -1e-6 || b > song.beats + 1e-6) continue;
    const x = Math.round(xOf(b) - (T / 2 + 5)) + 0.5; // just ahead of the bar's first letter
    g.fillRect(x, showRoll ? rollTop : lanesTop, 1, h - 12 - (showRoll ? rollTop : lanesTop));
  }

  // ── the notes, by pitch ────────────────────────────────────────────────
  if (showRoll) {
    const rows = Math.max(12, song.hi - song.lo);
    const bh = Math.max(3, Math.min(9, ((rollBot - rollTop) / (rows + 1)) * 0.82));
    const yOf = (midi) => rollBot - bh - ((midi - song.lo) / rows) * (rollBot - rollTop - bh);
    const bar = (n, midi, d, mine) => {
      const x0 = xOf(n.t);
      const x1 = x0 + Math.max(5, d * ppb - 3);
      if (x1 < 0 || x0 > w) return;
      const c = HAND[n.role] || HAND.R;
      const on = sounded(n) && beat >= n.t - 1e-6 && beat < n.t + Math.max(d, 0.14 * bps0);
      const past = beat >= n.t + d;
      g.globalAlpha = on ? 1 : past ? 0.16 : mine ? 0.8 : 0.36;
      g.fillStyle = on ? c.top : c.bot;
      if (on) { g.shadowColor = `rgba(${c.rgb},0.9)`; g.shadowBlur = 12; }
      rr(g, x0, yOf(midi), x1 - x0, bh, bh / 2);
      g.fill();
      g.shadowBlur = 0;
      g.globalAlpha = 1;
    };
    for (const n of e.notes) {
      if (n.role === 'F') continue;
      if (n.t > rightBeat) break;
      const mine = !playing || n.user;
      bar(n, n.midi, n.d, mine);
      if (n.also) for (const x of n.also) bar(n, x.midi, x.d, mine);
    }
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.fillRect(nowX - 0.5, rollTop - 4, 1, rollBot - rollTop + 8);
    g.font = `700 10.5px ${FONT}`;
    g.textBaseline = 'top';
    g.textAlign = 'right';
    g.fillStyle = 'rgba(200,208,224,0.42)';
    g.fillText('THE NOTES, LOW TO HIGH', w - 14, 14);
  }

  const waiting = e.waiting && e.status === 'running';
  const pulse = 0.5 + 0.5 * Math.sin(now * 6);

  // ── one lane per hand ──────────────────────────────────────────────────
  for (const role of roles) {
    const blk = blocks[role];
    const part = song.parts[role];
    const L = by[role];
    const c = HAND[role];
    const mine = playing && L.length > 0 && L[0].user;
    const half = T / 2;

    // the lane itself
    g.fillStyle = 'rgba(255,255,255,0.03)';
    g.fillRect(0, blk.bandY, w, T + 14);
    g.fillStyle = `rgba(${c.rgb},0.55)`;
    g.fillRect(0, blk.bandY, 3, T + 14);
    g.font = `800 10px ${FONT}`;
    g.textBaseline = 'alphabetic';
    g.textAlign = 'right';
    g.fillStyle = `rgba(${c.rgb},0.8)`;
    g.fillText(LABEL[role], w - 14, blk.bandY - 5);

    // where we are in the words: the next letter still to come
    let cur = 0;
    if (mine) while (cur < L.length && L[cur].st !== PENDING) cur += 1;
    else while (cur < L.length && L[cur].t <= beat + 1e-6) cur += 1;
    const curWord = cur < L.length ? L[cur].w : -1;

    let i0 = 0;
    while (i0 < L.length && xOf(L[i0].t) < -T) i0 += 1;
    let i1 = i0;
    while (i1 < L.length && xOf(L[i1].t) <= w + T) i1 += 1;

    // a soft pill behind each word, so words read as words
    if (i1 > i0) {
      for (let wi = L[i0].w; wi <= L[i1 - 1].w; wi++) {
        const word = part.words[wi];
        const x0 = xOf(L[word.from].t) - half - 5;
        const x1 = xOf(L[word.to].t) + half + 5;
        const isCur = wi === curWord;
        g.fillStyle = isCur ? `rgba(${c.rgb},0.17)` : 'rgba(255,255,255,0.055)';
        rr(g, x0, blk.tileY - half - 5, x1 - x0, T + 10, 11);
        g.fill();
        if (isCur) { g.strokeStyle = `rgba(${c.rgb},0.4)`; g.lineWidth = 1; g.stroke(); }
      }
    }

    // the letters, later ones first so the next one to type is never covered
    const fontPx = Math.round(T * 0.52);
    for (let i = i1 - 1; i >= i0; i--) {
      const n = L[i];
      const x = xOf(n.t);
      const since = (beat - n.t) / bps; // seconds since its moment
      // a letter you typed lights at once, even a touch early; one the song plays lights on its beat
      const lit = n.st === HIT ? since < FLASH : n.st === AUTO && since >= -0.02 && since < FLASH;
      const gone = n.st === MISS || (sounded(n) && since >= FLASH) || (n.st !== PENDING && !sounded(n));
      let ink = c.ink;
      if (n.st === MISS) {
        g.globalAlpha = 0.7;
        g.fillStyle = '#6b3d45';
        ink = '#e7c2c7';
      } else if (lit) {
        g.fillStyle = vgrad(g, blk.tileY - half, blk.tileY + half, '#ffffff', c.top);
        g.shadowColor = `rgba(${c.rgb},0.95)`;
        g.shadowBlur = 20;
      } else if (gone) {
        g.globalAlpha = 0.3;
        g.fillStyle = c.bot;
      } else {
        const shade = n.w % 2 ? DEEP[role] : c;
        g.fillStyle = vgrad(g, blk.tileY - half, blk.tileY + half, shade.top, shade.bot);
      }
      rr(g, x - half, blk.tileY - half, T, T, Math.min(10, T * 0.26));
      g.fill();
      g.shadowBlur = 0;
      if (!gone && !lit) { g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 1; g.stroke(); }
      g.font = `800 ${fontPx}px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = ink;
      g.fillText(n.ch, x, blk.tileY + fontPx * 0.05);
      g.globalAlpha = 1;
      if (!playing && lit) active.set(`Key${n.ch}`, role);
    }

    // the line: type a letter as its tile sits in this frame
    const hot = waiting && mine && cur < L.length && Math.abs(L[cur].t - beat) < 1e-6;
    g.strokeStyle = hot ? `rgba(${c.rgb},${0.6 + 0.4 * pulse})` : 'rgba(255,255,255,0.6)';
    g.lineWidth = hot ? 3 : 2;
    if (hot) { g.shadowColor = `rgba(${c.rgb},0.9)`; g.shadowBlur = 8 + 8 * pulse; }
    rr(g, nowX - half - 4, blk.tileY - half - 4, T + 8, T + 8, Math.min(12, T * 0.3));
    g.stroke();
    g.shadowBlur = 0;

    // the sentence: this line, and a glimpse of the next
    const lineNo = part.words[cur < L.length ? L[cur].w : part.words.length - 1].line;
    const line = part.lines[lineNo];
    const first = part.words[line.from].from;
    let size = roomy ? 23 : 19;
    const measure = () => {
      g.font = `800 ${size}px ${FONT}`;
      let width = 0;
      const xs = [];
      for (let wi = line.from; wi <= line.to; wi++) {
        if (wi > line.from) width += size * 0.62;
        for (const ch of part.words[wi].text) { xs.push(width); width += g.measureText(ch).width + size * 0.07; }
      }
      return { width, xs };
    };
    let m = measure();
    if (m.width > w - 48) { size = Math.max(11, Math.floor((size * (w - 48)) / m.width)); m = measure(); }
    const lx = Math.round((w - m.width) / 2);
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    m.xs.forEach((dx, k) => {
      const n = L[first + k];
      const idx = first + k;
      if (idx < cur) g.fillStyle = n.st === MISS ? '#c9777f' : n.st === HIT ? DONE_INK[role] : `rgba(${c.rgb},0.6)`;
      else g.fillStyle = idx === cur ? '#ffffff' : 'rgba(236,238,244,0.8)';
      g.fillText(n.ch, lx + dx, blk.lyricY);
      if (idx === cur) {
        g.fillStyle = c.bot;
        g.fillRect(lx + dx - 1, blk.lyricY + 5, g.measureText(n.ch).width + 2, 3);
      }
    });
    if (blk.nextY !== null && lineNo + 1 < part.lines.length) {
      const nl = part.lines[lineNo + 1];
      g.font = `700 12px ${FONT}`;
      g.textAlign = 'center';
      g.fillStyle = 'rgba(200,208,224,0.4)';
      g.fillText(part.words.slice(nl.from, nl.to + 1).map((x) => x.text).join('  '), w / 2, blk.nextY);
    }
  }

  // ── feedback words ─────────────────────────────────────────────────────
  for (const f of fx) {
    const age = (now - f.born) / 0.7;
    if (age >= 1) { f.gone = true; continue; }
    const blk = blocks[f.role] || blocks[roles[0]];
    const word = f.kind === 'wrong' ? `Not ${f.ch}` : { perfect: 'Perfect', good: 'Good', ok: 'OK', miss: 'Miss' }[f.kind];
    if (!word) continue;
    const col = { perfect: '142,235,170', good: '255,214,130', ok: '200,208,224', miss: '255,122,122', wrong: '255,122,122' }[f.kind];
    g.globalAlpha = 1 - age * age;
    g.font = `800 14px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = `rgb(${col})`;
    g.fillText(word, Math.max(50, nowX), blk.bandY - 12 - age * 16);
    g.globalAlpha = 1;
  }

  return active;
}
