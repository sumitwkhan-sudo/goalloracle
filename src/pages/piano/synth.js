// Sound. A small piano-like synthesiser built on the Web Audio API — no
// sample files to download. Each note is two slightly detuned oscillators
// with a piano-shaped harmonic mix, a filter that starts bright and mellows
// (like a hammer strike fading into the string), and a two-stage decay.
// Everything runs through a touch of generated reverb.
//
// The same code plays live and renders recordings to a WAV file, because
// `createPiano` works on any audio context, including an offline one.

export const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

function makeWaves(ctx) {
  const mk = (partials, rolloff) => {
    const real = new Float32Array(partials + 1);
    const imag = new Float32Array(partials + 1);
    for (let k = 1; k <= partials; k++) imag[k] = Math.pow(k, -rolloff) * (k % 2 === 0 ? 0.8 : 1);
    return ctx.createPeriodicWave(real, imag);
  };
  // Bass strings are rich in overtones; treble strings are nearly pure.
  return { low: mk(22, 1.2), mid: mk(14, 1.55), high: mk(8, 2.0) };
}

function makeImpulse(ctx, seconds = 2.4) {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(2, len, rate);
  const pre = Math.floor(rate * 0.012);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / (len - pre);
      const env = Math.pow(1 - t, 2) * Math.exp(-3.4 * t);
      const smooth = 0.3 + 0.62 * t; // the tail gets darker as it fades
      lp += ((Math.random() * 2 - 1) - lp) * (1 - smooth);
      d[i] = lp * env;
    }
  }
  return buf;
}

export function createPiano(ctx, { maxVoices = 48, reverb = 0.3 } = {}) {
  const waves = makeWaves(ctx);
  const bus = ctx.createGain();
  const wet = ctx.createGain();
  wet.gain.value = reverb;
  const conv = ctx.createConvolver();
  conv.buffer = makeImpulse(ctx);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.knee.value = 12;
  comp.ratio.value = 5;
  comp.attack.value = 0.004;
  comp.release.value = 0.22;
  const master = ctx.createGain();
  master.gain.value = 0.9;
  bus.connect(comp);
  bus.connect(conv);
  conv.connect(wet);
  wet.connect(comp);
  comp.connect(master);
  master.connect(ctx.destination);

  const live = new Set();
  const lastByKey = new Map();

  function cut(v, when, tc = 0.025) {
    const t = Math.max(when, v.t0 + 0.01);
    v.released = true;
    v.amp.gain.cancelScheduledValues(t);
    v.amp.gain.setTargetAtTime(0, t, tc);
    const end = t + tc * 8 + 0.02;
    v.end = end;
    try { v.o1.stop(end); v.o2.stop(end); } catch { /* already stopped */ }
  }

  function start(midi, when, vel = 0.8, chan = 'a') {
    const t0 = Math.max(when ?? 0, ctx.currentTime);
    const f = midiToFreq(midi);
    const kt = clamp((midi - 36) / 60, 0, 1); // 0 = low C, 1 = top of the range
    const wave = midi < 50 ? waves.low : midi < 70 ? waves.mid : waves.high;

    const amp = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.5;
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const g2 = ctx.createGain();
    g2.gain.value = 0.5;
    o1.setPeriodicWave(wave);
    o2.setPeriodicWave(wave);
    o1.frequency.value = f;
    o2.frequency.value = f;
    o2.detune.value = 2.5 + 4.5 * kt; // two "strings" a hair apart
    o1.connect(lp);
    o2.connect(g2);
    g2.connect(lp);
    lp.connect(amp);
    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = clamp((midi - 62) / 55, -0.4, 0.4); // low notes left, high right
      amp.connect(pan);
      pan.connect(bus);
    } else {
      amp.connect(bus);
    }

    const bright = Math.min(15000, 800 + f * (4 + 9 * vel));
    const mellow = Math.min(9000, 450 + f * 2.3);
    lp.frequency.setValueAtTime(bright, t0);
    lp.frequency.setTargetAtTime(mellow, t0 + 0.012, 0.16 + 0.3 * (1 - kt));

    const peak = 0.2 * (0.3 + 0.7 * vel) * (1.12 - 0.34 * kt);
    const drop = 0.05 + 0.09 * (1 - kt);
    const ring = 2.9 - 2.1 * kt; // bass rings for seconds, treble dies sooner
    amp.gain.setValueAtTime(0, t0);
    amp.gain.linearRampToValueAtTime(peak, t0 + 0.005);
    amp.gain.setTargetAtTime(peak * (0.5 - 0.12 * kt), t0 + 0.005, drop);
    amp.gain.setTargetAtTime(0, t0 + 0.005 + drop * 4, ring);

    const v = { midi, t0, amp, o1, o2, released: false, end: t0 + 14 };
    o1.onended = () => {
      live.delete(v);
      try { amp.disconnect(); } catch { /* noop */ }
    };
    o1.start(t0);
    o2.start(t0);
    o1.stop(v.end);
    o2.stop(v.end);

    // Striking a key that is still sounding damps the old strike first.
    const key = `${chan}:${midi}`;
    const prev = lastByKey.get(key);
    if (prev && prev.end > t0) cut(prev, t0);
    lastByKey.set(key, v);

    live.add(v);
    if (live.size > maxVoices) {
      const oldest = live.values().next().value;
      if (oldest !== v) { cut(oldest, t0); live.delete(oldest); }
    }
    return v;
  }

  function release(v, when, tc = 0.11) {
    if (!v || v.released) return;
    v.released = true;
    const t = Math.max(when ?? ctx.currentTime, v.t0 + 0.03);
    v.amp.gain.cancelScheduledValues(t);
    v.amp.gain.setTargetAtTime(0, t, tc);
    const end = t + tc * 8 + 0.05;
    v.end = end;
    try { v.o1.stop(end); v.o2.stop(end); } catch { /* already stopped */ }
  }

  function play(midi, when, dur, vel, chan) {
    const v = start(midi, when, vel, chan);
    release(v, v.t0 + Math.max(0.06, dur));
    return v;
  }

  function click(when, accent = false) {
    const t = Math.max(when, ctx.currentTime);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = accent ? 1568 : 1046;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(accent ? 0.2 : 0.12, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g);
    g.connect(master);
    o.start(t);
    o.stop(t + 0.09);
  }

  function allOff() {
    const t = ctx.currentTime;
    for (const v of [...live]) cut(v, t, 0.04);
  }

  return { start, release, play, click, allOff, master };
}

// ── Live audio hub ───────────────────────────────────────────────────────
// Owns the browser's audio context (created on the first key press or
// click, as browsers require), the sustain pedal, and the recorder.
export function createHub() {
  let ctx = null;
  let piano = null;
  let baseA = 0;
  let baseP = 0;
  let sustain = false;
  const deferred = new Set();
  let rec = null;

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC({ latencyHint: 'interactive' });
      piano = createPiano(ctx);
      baseA = ctx.currentTime;
      baseP = performance.now() / 1000;
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  // A smooth clock on the audio timeline. The audio clock only ticks every
  // few milliseconds, which makes animation stutter if read directly, so
  // this follows the high-resolution timer and is steered gently back to
  // the audio clock to keep the two from drifting apart.
  function now() {
    const p = performance.now() / 1000;
    if (!ctx) return p;
    const a = ctx.currentTime;
    let est = baseA + (p - baseP);
    const err = a - est;
    if (Math.abs(err) > 0.06) {
      baseA = a;
      baseP = p;
      est = a;
    } else {
      baseA += err * 0.05;
      est += err * 0.05;
    }
    return est;
  }

  function recNote(t, midi, d, v) {
    if (!rec) return null;
    if (rec.t0 === null) rec.t0 = t - 0.15;
    const n = { t: Math.max(0, t - rec.t0), midi, d, v };
    rec.notes.push(n);
    return n;
  }

  return {
    ensure,
    now,
    get ready() { return !!ctx; },
    play(midi, when, dur, vel = 0.8, chan = 'a') {
      if (!piano) return;
      piano.play(midi, when, dur, vel, chan);
      recNote(when, midi, dur, vel);
    },
    noteOn(midi, vel = 0.9) {
      if (!piano) return null;
      const t = now();
      const v = piano.start(midi, t, vel, 'u');
      v.rec = recNote(t, midi, 0.3, vel);
      return v;
    },
    noteOff(v) {
      if (!piano || !v) return;
      if (sustain) { deferred.add(v); return; }
      if (v.rec) v.rec.d = Math.max(0.08, now() - v.t0);
      piano.release(v, now());
    },
    setSustain(on) {
      sustain = on;
      if (!on && piano) {
        const t = now();
        for (const v of deferred) {
          if (v.rec) v.rec.d = Math.max(0.08, t - v.t0);
          piano.release(v, t, 0.14);
        }
        deferred.clear();
      }
    },
    click(when, accent) { if (piano) piano.click(when, accent); },
    silence() { if (piano) piano.allOff(); deferred.clear(); },
    startRecording() { rec = { t0: null, notes: [] }; },
    get recording() { return !!rec; },
    // Seconds since the first recorded note, or 0 while still waiting for it.
    recordingElapsed() { return rec && rec.t0 !== null ? Math.max(0, now() - rec.t0) : 0; },
    stopRecording() {
      const r = rec;
      rec = null;
      if (!r || !r.notes.length) return null;
      const notes = r.notes
        .map((n) => ({ t: Math.round(n.t * 1000) / 1000, midi: n.midi, d: Math.round(Math.min(n.d, 12) * 1000) / 1000, v: Math.round(n.v * 100) / 100 }))
        .sort((a, b) => a.t - b.t);
      const dur = notes.reduce((mx, n) => Math.max(mx, n.t + n.d), 0);
      return { notes, dur: Math.round(dur * 10) / 10 };
    },
  };
}

// ── Export ───────────────────────────────────────────────────────────────
export function encodeWav(buffer) {
  const ch = buffer.numberOfChannels;
  const len = buffer.length;
  const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF');
  out.setUint32(4, 36 + len * ch * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, ch, true);
  out.setUint32(24, buffer.sampleRate, true);
  out.setUint32(28, buffer.sampleRate * ch * 2, true);
  out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, len * ch * 2, true);
  const data = [];
  for (let c = 0; c < ch; c++) data.push(buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < ch; c++) {
      const s = clamp(data[c][i], -1, 1);
      out.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([out.buffer], { type: 'audio/wav' });
}

// Render a list of notes (times in seconds) to an audio buffer, faster than
// real time, with the same instrument used for live playing.
export async function renderNotes(notes, { sampleRate = 44100, tail = 2.6 } = {}) {
  const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const end = notes.reduce((mx, n) => Math.max(mx, n.t + n.d), 0);
  const ctx = new Off(2, Math.ceil((end + tail) * sampleRate), sampleRate);
  const piano = createPiano(ctx, { maxVoices: Infinity });
  for (const n of notes) piano.play(n.midi, n.t + 0.05, n.d, n.v ?? 0.8, n.c || 'a');
  return ctx.startRendering();
}

export async function renderNotesToWav(notes, opts) {
  return encodeWav(await renderNotes(notes, opts));
}
