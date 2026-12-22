// Draws the piano stage, used for free play and for replaying a recording:
// bars falling down lanes onto a piano strip whose keys are labelled with
// the laptop key that plays them. (Songs are drawn by wordstage.js.) Pure
// canvas drawing — it reads the engine's state each frame and keeps none of
// its own.

import { LOW, HIGH, SPLIT, MIDI_TO_KEY, pianoGeometry } from './keymap';
import { PENDING, HIT, MISS } from './engine';

export const STRIP_H = 108;
export const LOOK_SECONDS = 2.6; // how much music is visible above the line at full speed

export const FONT = '"Manrope Variable", system-ui, -apple-system, "Segoe UI", sans-serif';
export const HAND = {
  R: { top: '#ffdc86', bot: '#f5a136', ink: '#3a2103', rgb: '255,190,84' },
  L: { top: '#9fd3ff', bot: '#4a93f0', ink: '#05203d', rgb: '104,176,255' },
};
const LOW_GLYPH = new Set([',', '.']);
const HIGH_GLYPH = new Set(["'"]);
const handOf = (midi) => (midi >= SPLIT ? 'R' : 'L');

export function rr(g, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, h, rad);
  else {
    g.moveTo(x + rad, y);
    g.arcTo(x + w, y, x + w, y + h, rad);
    g.arcTo(x + w, y + h, x, y + h, rad);
    g.arcTo(x, y + h, x, y, rad);
    g.arcTo(x, y, x + w, y, rad);
    g.closePath();
  }
}

function label(g, text, cx, cy, size, color) {
  // Tiny punctuation is drawn larger. Commas and stops are nudged up to the
  // middle of the key; the apostrophe is drawn curly (a straight one this
  // small reads as a dot) and left riding high, as it does in print.
  const high = HIGH_GLYPH.has(text);
  const s = LOW_GLYPH.has(text) ? size * 1.5 : high ? size * 1.9 : size;
  g.font = `800 ${s}px ${FONT}`;
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(high ? '\u2019' : text, cx, LOW_GLYPH.has(text) ? cy - s * 0.3 : high ? cy + s * 0.08 : cy + size * 0.04);
}

export function vgrad(g, y0, y1, a, b) {
  const gr = g.createLinearGradient(0, y0, 0, y1);
  gr.addColorStop(0, a);
  gr.addColorStop(1, b);
  return gr;
}

// view: { w, h, engine, now, pressed: Map<midi, 'R'|'L'|'wrong'>, hints: Map<midi, role>,
//         fx: [{midi, kind, born}], trails: [{midi, t0, t1}], free: bool }
export function drawStage(g, view) {
  const { w, h, engine: e, now, pressed, hints, fx, trails } = view;
  const geo = pianoGeometry(w);
  const hitY = h - STRIP_H;
  const song = e.song;
  const running = e.status === 'running' || e.status === 'paused' || e.status === 'done';

  // ── backdrop ───────────────────────────────────────────────────────────
  g.fillStyle = '#0b0d12';
  g.fillRect(0, 0, w, h);
  g.fillStyle = vgrad(g, 0, hitY, 'rgba(255,255,255,0)', 'rgba(255,255,255,0.035)');
  g.fillRect(0, 0, w, hitY);

  // lanes: a darker stripe under every black-note key, a hairline at every C
  for (let m = LOW; m <= HIGH; m++) {
    const r = geo.rects[m];
    if (!r) continue;
    if (r.black) {
      g.fillStyle = 'rgba(0,0,0,0.26)';
      g.fillRect(r.x, 0, r.w, hitY);
    } else if (m % 12 === 0 && m !== SPLIT) {
      g.fillStyle = 'rgba(255,255,255,0.05)';
      g.fillRect(r.x - 0.5, 0, 1, hitY);
    }
  }
  g.fillStyle = 'rgba(255,255,255,0.09)';
  g.fillRect(geo.split - 0.5, 0, 1, hitY);

  const active = new Map(); // midi -> hand colour, for keys that are sounding

  g.save();
  g.beginPath();
  g.rect(0, 0, w, hitY);
  g.clip();

  if (song && running) {
    const bps = e.bps;
    const ppb = hitY / (LOOK_SECONDS * (song.bpm / 60));
    const beat = e.beat;
    const top = beat + hitY / ppb;

    // bar lines
    if (!song.isTake) {
      const pick = song.pickup || 0;
      const first = Math.ceil((beat - pick) / song.barBeats);
      for (let k = first; pick + k * song.barBeats <= top; k++) {
        const b = pick + k * song.barBeats;
        if (b < 0 || b > song.beats + 1e-6) continue;
        const y = Math.round(hitY - (b - beat) * ppb) + 0.5;
        g.fillStyle = 'rgba(255,255,255,0.07)';
        g.fillRect(geo.pad, y, w - geo.pad * 2, 1);
      }
    }

    const minH = 22;
    const whiteFont = Math.max(12, Math.min(19, geo.whiteW * 0.42));
    const blackFont = Math.max(10.5, Math.min(15, geo.blackW * 0.56));
    const soundMin = 0.14 * bps;

    // long bars first so short ones stay visible on top of them
    const vis = [];
    for (const n of e.notes) {
      if (n.role === 'F') continue;
      if (n.t > top) break;
      if (n.st !== PENDING && n.st !== MISS && beat >= n.t && beat < n.t + Math.max(n.d, soundMin)) {
        active.set(n.midi, n.role);
      }
      if (n.t + Math.max(n.d, minH / ppb) < beat - 0.05) continue;
      vis.push(n);
    }
    vis.sort((a, b) => b.d - a.d);

    for (const n of vis) {
      const r = geo.rects[n.midi];
      if (!r) continue;
      const c = HAND[n.role] || HAND.R;
      const y0 = hitY - (n.t - beat) * ppb; // leading edge
      const hh = Math.max(minH, n.d * ppb - 2);
      const y1 = y0 - hh;
      const inset = r.black ? 0 : Math.min(4, r.w * 0.09);
      const x = r.x + inset;
      const bw = r.w - inset * 2;
      const key = MIDI_TO_KEY[n.midi];
      // Nothing is dimmed in Listen mode: there, every note is the show.
      const mine = n.user || e.mode === 'listen';
      const sounding = n.st !== PENDING && n.st !== MISS;

      g.globalAlpha = n.st === MISS ? 0.5 : mine ? 1 : sounding ? 0.6 : 0.34;
      if (n.st === MISS) g.fillStyle = '#6b3d45';
      else if (mine && n.st === HIT) g.fillStyle = vgrad(g, y1, y0, '#ffffff', c.top);
      else g.fillStyle = r.black ? vgrad(g, y1, y0, c.bot, c.bot) : vgrad(g, y1, y0, c.top, c.bot);
      if (mine && n.st === HIT) { g.shadowColor = `rgba(${c.rgb},0.9)`; g.shadowBlur = 18; }
      rr(g, x, y1, bw, hh, r.black ? 5 : 7);
      g.fill();
      g.shadowBlur = 0;
      if (mine && n.st === PENDING) {
        g.strokeStyle = 'rgba(255,255,255,0.5)';
        g.lineWidth = 1;
        g.stroke();
      }

      // the key to press, kept near the leading edge and on screen
      if (key) {
        const size = r.black ? blackFont : whiteFont;
        const lo = y1 + size * 0.5 + 3;
        const hi = Math.min(y0, hitY) - size * 0.5 - 4;
        const cy = hi < lo ? (y1 + Math.min(y0, hitY)) / 2 : Math.max(lo, Math.min(hi, y0 - size * 0.5 - 5));
        if (cy > 4 && cy < hitY - 2) {
          g.globalAlpha = n.st === MISS ? 0.55 : mine ? 1 : 0.75;
          label(g, key.label, x + bw / 2, cy, size, n.st === MISS ? '#e7c2c7' : c.ink);
        }
      }
      g.globalAlpha = 1;
    }
  }

  // free play: whatever is played rises from the keys
  if (trails && trails.length) {
    const pps = hitY / LOOK_SECONDS;
    for (const t of trails) {
      const r = geo.rects[t.midi];
      if (!r) continue;
      const c = HAND[handOf(t.midi)];
      const bottom = hitY - (now - (t.t1 ?? now)) * pps;
      const topY = hitY - (now - t.t0) * pps;
      if (bottom < -4) { t.gone = true; continue; }
      const inset = r.black ? 0 : Math.min(4, r.w * 0.09);
      g.globalAlpha = 0.85;
      g.fillStyle = vgrad(g, topY, bottom, c.top, c.bot);
      rr(g, r.x + inset, topY, r.w - inset * 2, Math.max(6, bottom - topY), r.black ? 5 : 7);
      g.fill();
      g.globalAlpha = 1;
    }
  }
  g.restore();

  // Notes arrive out of a short fade, which also keeps the hand names readable.
  const fade = g.createLinearGradient(0, 0, 0, 52);
  fade.addColorStop(0, 'rgba(11,13,18,0.98)');
  fade.addColorStop(0.5, 'rgba(11,13,18,0.9)');
  fade.addColorStop(1, 'rgba(11,13,18,0)');
  g.fillStyle = fade;
  g.fillRect(0, 0, w, 52);
  g.font = `700 10.5px ${FONT}`;
  g.textBaseline = 'top';
  g.fillStyle = 'rgba(200,208,224,0.5)';
  g.textAlign = 'left';
  g.fillText('LOW NOTES  \u00b7  LEFT HAND', geo.pad + 2, 12);
  g.textAlign = 'right';
  g.fillText('HIGH NOTES  \u00b7  RIGHT HAND', w - geo.pad - 2, 12);

  // ── the line ───────────────────────────────────────────────────────────
  const waiting = e.waiting && e.status === 'running';
  const pulse = 0.5 + 0.5 * Math.sin(now * 6);
  g.fillStyle = waiting ? `rgba(255,214,130,${0.55 + 0.4 * pulse})` : 'rgba(255,255,255,0.55)';
  g.fillRect(0, hitY - 1.5, w, 3);
  g.fillStyle = vgrad(g, hitY - 26, hitY, 'rgba(255,255,255,0)', waiting ? 'rgba(255,200,110,0.16)' : 'rgba(255,255,255,0.07)');
  g.fillRect(0, hitY - 26, w, 26);

  // glow where sounding notes meet the line
  const glow = (midi, rgb, strength) => {
    const r = geo.rects[midi];
    if (!r) return;
    const cx = r.x + r.w / 2;
    const rad = Math.max(26, r.w * 1.5);
    const gr = g.createRadialGradient(cx, hitY, 0, cx, hitY, rad);
    gr.addColorStop(0, `rgba(${rgb},${0.6 * strength})`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr;
    g.fillRect(cx - rad, hitY - rad, rad * 2, rad);
  };
  for (const [midi, role] of active) glow(midi, (HAND[role] || HAND.R).rgb, 0.8);
  for (const [midi, tint] of pressed) if (!active.has(midi)) glow(midi, (HAND[tint] || HAND[handOf(midi)]).rgb, 0.65);

  // ── piano strip ────────────────────────────────────────────────────────
  g.fillStyle = '#06070a';
  g.fillRect(0, hitY + 1.5, w, STRIP_H);
  const ky = hitY + 8;
  const kh = STRIP_H - 18;
  const bh = Math.round(kh * 0.6);
  const stripWhite = Math.max(12, Math.min(18, geo.whiteW * 0.4));
  const stripBlack = Math.max(10, Math.min(13.5, geo.blackW * 0.54));

  const tintOf = (midi) => {
    if (pressed.has(midi)) return pressed.get(midi);
    if (active.has(midi)) return active.get(midi);
    return null;
  };

  const drawKey = (m, r) => {
    const key = MIDI_TO_KEY[m];
    const tint = tintOf(m);
    const c = tint && tint !== 'wrong' ? HAND[tint] || HAND.R : null;
    const x = r.x + (r.black ? 0 : 1);
    const kw = r.w - (r.black ? 0 : 2);
    const hgt = r.black ? bh : kh;
    if (r.black) {
      g.fillStyle = tint === 'wrong' ? '#b9434d' : c ? vgrad(g, ky, ky + hgt, c.bot, c.top) : vgrad(g, ky, ky + hgt, '#2d313b', '#14161c');
      rr(g, x, ky - 2, kw, hgt + 2, 5);
      g.fill();
      if (key) label(g, key.label, x + kw / 2, ky + hgt - stripBlack * 0.95, stripBlack, c ? c.ink : '#d5d9e2');
    } else {
      g.fillStyle = tint === 'wrong' ? '#f0a3a9' : c ? vgrad(g, ky, ky + hgt, c.top, c.bot) : vgrad(g, ky, ky + hgt, '#f7f4ee', '#d6d1c6');
      rr(g, x, ky - 2, kw, hgt + 2, 6);
      g.fill();
      if (key) label(g, key.label, x + kw / 2, ky + hgt - stripWhite * 0.85, stripWhite, c ? c.ink : '#22252c');
    }
    if (hints.has(m)) {
      const hc = HAND[hints.get(m)] || HAND.R;
      g.strokeStyle = `rgba(${hc.rgb},${0.55 + 0.45 * pulse})`;
      g.lineWidth = 3;
      g.shadowColor = `rgba(${hc.rgb},0.9)`;
      g.shadowBlur = 10 + 8 * pulse;
      rr(g, x + 1.5, ky - 0.5, kw - 3, hgt - 1, r.black ? 4 : 5);
      g.stroke();
      g.shadowBlur = 0;
    }
  };
  for (let m = LOW; m <= HIGH; m++) { const r = geo.rects[m]; if (r && !r.black) drawKey(m, r); }
  for (let m = LOW; m <= HIGH; m++) { const r = geo.rects[m]; if (r && r.black) drawKey(m, r); }

  // ── feedback words ─────────────────────────────────────────────────────
  for (const f of fx) {
    const age = (now - f.born) / 0.7;
    if (age >= 1) { f.gone = true; continue; }
    const r = geo.rects[f.midi];
    if (!r) continue;
    const word = { perfect: 'Perfect', good: 'Good', ok: 'OK', miss: 'Miss', wrong: 'Not that one', hit: '' }[f.kind];
    if (!word) continue;
    const col = { perfect: '142,235,170', good: '255,214,130', ok: '200,208,224', miss: '255,122,122', wrong: '255,122,122' }[f.kind];
    g.globalAlpha = 1 - age * age;
    g.font = `800 14px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const cx = Math.max(50, Math.min(w - 50, r.x + r.w / 2));
    g.fillStyle = `rgb(${col})`;
    g.fillText(word, cx, hitY - 34 - age * 26);
    g.globalAlpha = 1;
  }

  return active;
}
