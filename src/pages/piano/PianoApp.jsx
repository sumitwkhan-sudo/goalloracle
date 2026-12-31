/**
 * Keys — a hidden, standalone page: play piano pieces by typing.
 *
 * Every song comes with words. Each hand's words slide past a line, Guitar
 * Hero style, and typing a letter as it arrives plays the next note. The
 * tune is spelled with right-hand letters and the backing with left-hand
 * letters, so each hand stays on its own half of the keyboard. Three modes
 * (Listen / Learn / Play), ten public-domain pieces from beginner to expert,
 * free play on a fixed piano layout, and recording with WAV export.
 *
 * Not part of GoalOracle proper. It has its own HTML entry
 * (keys-q4k8n.html -> src/pages/piano/main.jsx), served at the unlisted
 * path /__keys-q4k8n, and imports nothing from the app, so none of the
 * app's auth, nav, data or analytics code runs here. Self-contained: kp-*
 * CSS, and nothing is stored outside this browser's localStorage.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Headphones, GraduationCap, Zap, Play, Pause, RotateCcw, Square, Circle, Download, Trash2,
  Piano, Timer, Star, Check, Music2,
} from 'lucide-react';
import './piano.css';
import { CODE_TO_KEY, MIDI_TO_KEY, LAYOUT, SPLIT, handOfLetter } from './keymap';
import { SONGS, SONG_BY_ID, LEVELS } from './songs';
import { Engine, accuracy, starsFor, takeToSong } from './engine';
import { createHub, renderNotesToWav } from './synth';
import { drawStage } from './stage';
import { drawWordStage } from './wordstage';
import { typedSong, lyricRows } from './words';

const PREFS_KEY = 'kp_prefs_v1';
const BEST_KEY = 'kp_best_v2'; // v1 scored the old fixed-key layout, a different game
const TAKES_KEY = 'kp_takes_v1';
const MAX_TAKES = 12;

const readStore = (k, fallback) => {
  try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; }
};
const writeStore = (k, v) => {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode / full: carry on without saving */ }
};

const MODES = [
  { id: 'listen', label: 'Listen', Icon: Headphones, blurb: 'Sit back. The song plays itself so you can hear it and watch the words go by.' },
  { id: 'learn', label: 'Learn', Icon: GraduationCap, blurb: 'The song follows you. Type the next letter and it moves on, as slowly or as quickly as you like. No score.' },
  { id: 'play', label: 'Play', Icon: Zap, blurb: 'Letters slide in from the right. Type each one as it reaches the box.' },
];
const HANDS = [
  { id: 'right', label: 'Right hand', blurb: 'Your right hand types the tune, the amber words. The backing plays itself.' },
  { id: 'left', label: 'Left hand', blurb: 'Your left hand types the backing, the blue words. The tune plays itself.' },
  { id: 'both', label: 'Both', blurb: 'Your right hand types the amber words and your left hand the blue ones, together.' },
];
const HAND_NAME = { R: 'Right hand', L: 'Left hand' };
const letterOfCode = (code) => (/^Key[A-Z]$/.test(code) ? code.slice(3) : null);
// The letter a key press types. Goes by what the key produces, so other
// layouts (Dvorak, AZERTY) work; falls back to the key's position when the
// layout has no Latin letters.
const letterOfEvent = (ev) => {
  const k = ev.key && ev.key.length === 1 ? ev.key.toUpperCase() : '';
  return k >= 'A' && k <= 'Z' ? k : letterOfCode(ev.code);
};

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'recording';

function LevelDots({ n }) {
  return (
    <span className="kp-dots" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= n ? 'on' : ''} />)}
    </span>
  );
}

function Stars({ n, size = 12 }) {
  return (
    <span className="kp-stars" aria-label={`${n} of 3 stars`}>
      {[1, 2, 3].map((i) => <Star key={i} size={size} className={i <= n ? 'on' : ''} fill={i <= n ? 'currentColor' : 'none'} />)}
    </span>
  );
}

// The laptop keyboard, drawn to scale. Pressed / next-key states are set
// straight on the DOM by the frame loop, so key presses never re-render React.
// For a song (`typed`) the live keys are the letters, tinted by the hand
// that types them; otherwise they are the piano layout used for free play.
const LaptopKeyboard = React.memo(function LaptopKeyboard({ rootRef, onDown, onUp, typed }) {
  return (
    <div className="kp-kbd" ref={rootRef} aria-hidden="true">
      {LAYOUT.map((row, i) => (
        <div className="kp-row" key={i} style={{ paddingLeft: `calc(var(--u) * ${row.offset})` }}>
          {row.keys.map(([code, label, width]) => {
            const letter = letterOfCode(code);
            const k = typed ? letter : CODE_TO_KEY[code];
            const cls = !k ? 'is-off' : typed ? (handOfLetter(letter) === 'L' ? 'is-lh' : 'is-rh') : k.black ? 'is-black' : 'is-white';
            return (
              <button
                type="button"
                key={code}
                tabIndex={-1}
                data-code={code}
                className={`kp-key ${cls}`}
                style={width ? { width: `calc(var(--u) * ${width} - var(--gap))` } : undefined}
                onPointerDown={k ? (e) => { e.preventDefault(); onDown(code, `ptr:${code}`); } : undefined}
                onPointerUp={k ? () => onUp(`ptr:${code}`) : undefined}
                onPointerLeave={k ? () => onUp(`ptr:${code}`) : undefined}
                onPointerCancel={k ? () => onUp(`ptr:${code}`) : undefined}
              >
                {label}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
});

export default function PianoApp() {
  const prefs = useMemo(() => readStore(PREFS_KEY, {}), []);
  const [view, setView] = useState(() => (prefs.view === 'free' || SONG_BY_ID[prefs.view] ? prefs.view : SONGS[0].id));
  const [mode, setMode] = useState(() => (MODES.some((m) => m.id === prefs.mode) ? prefs.mode : 'learn'));
  const [hands, setHands] = useState(() => (HANDS.some((h) => h.id === prefs.hands) ? prefs.hands : 'right'));
  const [tempo, setTempo] = useState(() => (prefs.tempo >= 0.4 && prefs.tempo <= 1.2 ? prefs.tempo : 1));
  const [metronome, setMetronome] = useState(!!prefs.metronome);
  const [status, setStatus] = useState('idle');
  const [result, setResult] = useState(null);
  const [takes, setTakes] = useState(() => readStore(TAKES_KEY, []));
  const [best, setBest] = useState(() => readStore(BEST_KEY, {}));
  const [recording, setRecording] = useState(false);
  const [busyTake, setBusyTake] = useState(null);
  const [confirmDel, setConfirmDel] = useState(null);
  const [toast, setToast] = useState(null);

  const isFree = view === 'free';
  const take = useMemo(() => (view.startsWith('take:') ? takes.find((t) => `take:${t.id}` === view) || null : null), [view, takes]);
  // A song is always played by typing its words; a recording is just replayed.
  const song = useMemo(() => (take ? takeToSong(take) : SONG_BY_ID[view] ? typedSong(SONG_BY_ID[view]) : null), [take, view]);
  const typed = !!song?.typed;
  const runMode = take ? 'listen' : mode;
  // A recording that no longer exists (deleted, or storage cleared) falls back to free play.
  useEffect(() => { if (view.startsWith('take:') && !take) setView('free'); }, [view, take]);

  const canvasRef = useRef(null);
  const kbdRef = useRef(null);
  const progRef = useRef(null);
  const hudRef = useRef(null);
  const recRef = useRef(null);
  const hubRef = useRef(null);
  const engineRef = useRef(null);
  const live = useRef({}); // latest props/handlers for callbacks that outlive a render
  const down = useRef(new Map()); // source id -> { code, midi?, voice? }
  const pressed = useRef(new Map()); // midi -> colour of the held key: 'R' | 'L' | 'wrong'
  const fx = useRef([]);
  const trails = useRef([]);
  const autoStart = useRef(false);

  const toastTimer = useRef(0);
  const say = useCallback((text) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  if (!hubRef.current) hubRef.current = createHub();
  if (!engineRef.current) {
    engineRef.current = new Engine({
      now: () => hubRef.current.now(),
      out: hubRef.current,
      onJudge: (n, q) => { if (q !== 'hit') fx.current.push({ midi: n.midi, role: n.role, kind: q, born: hubRef.current.now() }); },
      onDone: (stats) => live.current.onDone?.(stats),
    });
    // Local development only: lets a test script watch the game clock.
    if (import.meta.env.DEV) window.__kp = { engine: engineRef.current, hub: hubRef.current };
  }

  // ── recording ──────────────────────────────────────────────────────────
  const finishRecording = useCallback(() => {
    const r = hubRef.current.stopRecording();
    setRecording(false);
    if (!r) { say('Nothing was played, so nothing was saved.'); return; }
    const { songTitle } = live.current;
    const when = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const t = { id: Date.now().toString(36), name: `${songTitle} · ${when}`, at: Date.now(), dur: r.dur, notes: r.notes };
    setTakes((prev) => {
      const next = [t, ...prev].slice(0, MAX_TAKES);
      writeStore(TAKES_KEY, next);
      return next;
    });
    say('Saved to your recordings.');
  }, [say]);

  const toggleRecord = useCallback(() => {
    const hub = hubRef.current;
    hub.ensure();
    if (hub.recording) finishRecording();
    else { hub.startRecording(); setRecording(true); }
  }, [finishRecording]);

  // ── transport ──────────────────────────────────────────────────────────
  const startRun = useCallback(() => {
    const e = engineRef.current;
    if (!e.song) return;
    hubRef.current.ensure();
    hubRef.current.silence();
    e.stop();
    e.start();
    fx.current.length = 0;
    setResult(null);
    setStatus('running');
  }, []);

  const stopRun = useCallback(() => {
    const e = engineRef.current;
    e.stop();
    hubRef.current.silence();
    setResult(null);
    setStatus('idle');
  }, []);

  const primary = useCallback(() => {
    const e = engineRef.current;
    if (!e.song) return;
    if (e.status === 'running') { e.pause(); hubRef.current.silence(); setStatus('paused'); }
    else if (e.status === 'paused') { hubRef.current.ensure(); e.resume(); setStatus('running'); }
    else startRun();
  }, [startRun]);

  live.current = {
    primary,
    stopRun,
    songTitle: take ? 'Replay' : song ? song.title : 'Free play',
    onDone: (stats) => {
      setStatus('done');
      if (hubRef.current.recording) finishRecording();
      if (take || mode === 'listen') { setResult({ listen: true }); return; }
      const acc = accuracy(stats);
      const stars = mode === 'play' ? starsFor(acc) : 0;
      setResult({ ...stats, acc, stars });
      setBest((prev) => {
        const cur = prev[song.id] || {};
        const next = { ...prev, [song.id]: { learned: cur.learned || mode === 'learn', stars: Math.max(cur.stars || 0, stars) } };
        writeStore(BEST_KEY, next);
        return next;
      });
    },
  };

  // Load whatever is selected into the engine whenever the selection changes.
  useEffect(() => {
    const e = engineRef.current;
    hubRef.current.silence();
    fx.current.length = 0;
    trails.current = [];
    if (song) e.load(song, { mode: runMode, hands, tempo, metronome });
    else { e.song = null; e.notes = []; e.userNotes = []; e.autoNotes = []; e.status = 'idle'; e.waiting = false; }
    setStatus('idle');
    setResult(null);
    if (autoStart.current && song) { autoStart.current = false; startRun(); }
    // tempo and metronome are applied live below, without restarting the song
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song, runMode, hands]);

  useEffect(() => { engineRef.current.setTempo(tempo); }, [tempo]);
  useEffect(() => { engineRef.current.metronome = metronome; }, [metronome]);
  useEffect(() => {
    writeStore(PREFS_KEY, { view: take ? SONGS[0].id : view, mode, hands, tempo, metronome });
  }, [view, take, mode, hands, tempo, metronome]);

  // ── keys ───────────────────────────────────────────────────────────────
  const keyEl = (code) => kbdRef.current?.querySelector(`[data-code="${code}"]`);

  const pressKey = useCallback((code, src) => {
    if (down.current.has(src)) return;
    const hub = hubRef.current;
    hub.ensure();
    const e = engineRef.current;
    const el = keyEl(code);
    const light = (tint) => {
      if (!el) return;
      el.classList.remove('d-rh', 'd-lh', 'd-no');
      el.classList.add('is-down');
      if (tint) el.classList.add(tint === 'wrong' ? 'd-no' : tint === 'L' ? 'd-lh' : 'd-rh');
    };

    if (e.song?.typed) {
      // A song: the key is a letter, not a pitch. The right letter plays the
      // song's next note (and the rest of its chord); any other is silent.
      const ch = letterOfCode(code);
      if (!ch) return;
      const res = e.keyDown(ch);
      if (res.kind === 'hit') {
        const n = res.note;
        const t = hub.now();
        // Notes ring for as long as the score says, however briefly the key
        // is tapped — nobody has to hold keys down on a laptop.
        const vel = n.role === 'L' ? 0.8 : 0.95;
        hub.play(n.midi, t, Math.max(n.d / e.bps, 0.24), vel, 'u');
        if (n.also) for (const x of n.also) hub.play(x.midi, t, Math.max(x.d / e.bps, 0.24), vel, 'u');
        light(n.role);
      } else if (res.kind === 'wrong' || res.kind === 'stray') {
        if (res.kind === 'wrong') fx.current.push({ kind: 'wrong', ch, role: handOfLetter(ch), born: hub.now() });
        light('wrong');
      } else {
        light(null);
      }
      down.current.set(src, { code });
      return;
    }

    // Free play: every key is its own fixed note.
    const k = CODE_TO_KEY[code];
    if (!k) return;
    const { midi } = k;
    const res = e.keyDown(midi);
    const voice = hub.noteOn(midi, 0.9);
    const tint = midi >= SPLIT ? 'R' : 'L';
    down.current.set(src, { code, midi, voice });
    pressed.current.set(midi, tint);
    if (res.kind === 'free') trails.current.push({ midi, t0: hub.now(), t1: null, src });
    light(tint);
  }, []);

  const releaseKey = useCallback((src) => {
    const d = down.current.get(src);
    if (!d) return;
    down.current.delete(src);
    const hub = hubRef.current;
    if (d.voice) hub.noteOff(d.voice);
    if (d.midi !== undefined) {
      let stillHeld = false;
      for (const o of down.current.values()) if (o.midi === d.midi) stillHeld = true;
      if (!stillHeld) pressed.current.delete(d.midi);
      for (const t of trails.current) if (t.src === src && t.t1 === null) t.t1 = hub.now();
    }
    keyEl(d.code)?.classList.remove('is-down', 'd-rh', 'd-lh', 'd-no');
  }, []);

  useEffect(() => {
    const releaseAll = () => { for (const src of [...down.current.keys()]) releaseKey(src); hubRef.current.setSustain(false); };
    const onKeyDown = (ev) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const tag = ev.target?.tagName;
      const onControl = tag === 'BUTTON' || tag === 'A';
      if (ev.code === 'Enter' || ev.code === 'NumpadEnter') {
        if (onControl) return; // let a focused button do its own thing
        ev.preventDefault();
        if (!ev.repeat) live.current.primary();
        return;
      }
      if (ev.code === 'Escape') { live.current.stopRun(); return; }
      const inSong = !!engineRef.current.song?.typed;
      if (ev.code === 'Space') {
        if (onControl) return;
        ev.preventDefault();
        // In a song the space bar does nothing, so a typist's habitual tap
        // between words is harmless. In free play it is the sustain pedal.
        if (!inSong && !ev.repeat) { hubRef.current.ensure(); hubRef.current.setSustain(true); }
        return;
      }
      if (inSong) {
        const ch = letterOfEvent(ev);
        if (!ch) return;
        ev.preventDefault();
        if (!ev.repeat) pressKey(`Key${ch}`, `key:${ev.code}`);
        return;
      }
      if (!CODE_TO_KEY[ev.code]) return;
      ev.preventDefault(); // stops "/" and "'" opening the browser's quick find
      if (!ev.repeat) pressKey(ev.code, `key:${ev.code}`);
    };
    const onKeyUp = (ev) => {
      if (ev.code === 'Space') { hubRef.current.setSustain(false); return; }
      releaseKey(`key:${ev.code}`);
    };
    const onHide = () => {
      releaseAll();
      if (document.hidden && engineRef.current.status === 'running') {
        engineRef.current.pause();
        hubRef.current.silence();
        setStatus('paused');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [pressKey, releaseKey]);

  // ── frame loop ─────────────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    const g = canvas.getContext('2d');
    let raf = 0;
    let size = { w: 0, h: 0 };
    const resize = () => {
      const r = canvas.parentElement.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      size = { w: Math.max(320, Math.floor(r.width)), h: Math.max(240, Math.floor(r.height)) };
      canvas.width = Math.round(size.w * dpr);
      canvas.height = Math.round(size.h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas.parentElement);
    resize();

    let lastMarks = '';
    let frameNo = 0;
    const frame = () => {
      const e = engineRef.current;
      const hub = hubRef.current;
      e.tick();
      const now = hub.now();

      // Keys are named by letter ('KeyJ') in a song and by pitch otherwise.
      const inSong = !!e.song?.typed;
      const hints = new Map();
      for (const n of e.hints()) hints.set(inSong ? `Key${n.ch}` : n.midi, n.role);
      const active = inSong
        ? drawWordStage(g, { w: size.w, h: size.h, engine: e, now, fx: fx.current })
        : drawStage(g, {
          w: size.w, h: size.h, engine: e, now, pressed: pressed.current, hints, fx: fx.current, trails: trails.current,
        });
      if (fx.current.some((f) => f.gone)) fx.current = fx.current.filter((f) => !f.gone);
      if (trails.current.some((t) => t.gone)) trails.current = trails.current.filter((t) => !t.gone);

      // mirror "next key" and "sounding" onto the laptop keyboard drawing
      const marks = `${[...hints].join()}|${[...active].join()}`;
      if (marks !== lastMarks && kbdRef.current) {
        lastMarks = marks;
        for (const el of kbdRef.current.querySelectorAll('.is-next, .is-auto')) el.classList.remove('is-next', 'is-auto', 'm-rh', 'm-lh');
        const mark = (id, role, cls) => {
          const code = typeof id === 'string' ? id : MIDI_TO_KEY[id]?.code;
          const el = code && kbdRef.current.querySelector(`[data-code="${code}"]`);
          if (!el) return;
          el.classList.remove('m-rh', 'm-lh');
          el.classList.add(cls, role === 'L' ? 'm-lh' : 'm-rh');
        };
        for (const [id, role] of active) mark(id, role, 'is-auto');
        for (const [id, role] of hints) mark(id, role, 'is-next');
      }

      if (progRef.current) progRef.current.style.transform = `scaleX(${e.progress()})`;
      frameNo += 1;
      if (frameNo % 6 === 0) {
        if (hudRef.current && e.stats) {
          const s = e.stats;
          const done = s.hit + s.miss;
          hudRef.current.textContent = e.mode === 'play'
            ? `${done ? Math.round(accuracy({ ...s, total: done }) * 100) : 100}%  ·  combo ${s.combo}`
            : e.mode === 'learn' ? `${s.hit} of ${s.total} letters` : '';
        }
        if (recRef.current) recRef.current.textContent = fmtTime(hub.recordingElapsed());
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  // ── picking things ─────────────────────────────────────────────────────
  const pick = (id) => { setView(id); };
  const playTake = (t) => {
    autoStart.current = true;
    if (view === `take:${t.id}`) { autoStart.current = false; startRun(); } else setView(`take:${t.id}`);
  };
  const deleteTake = (t) => {
    if (confirmDel !== t.id) { setConfirmDel(t.id); setTimeout(() => setConfirmDel((c) => (c === t.id ? null : c)), 2500); return; }
    setConfirmDel(null);
    if (view === `take:${t.id}`) setView('free');
    setTakes((prev) => {
      const next = prev.filter((x) => x.id !== t.id);
      writeStore(TAKES_KEY, next);
      return next;
    });
  };
  const downloadTake = async (t) => {
    setBusyTake(t.id);
    try {
      const blob = await renderNotesToWav(t.notes);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slug(t.name)}.wav`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      say('Could not make the audio file in this browser.');
    } finally {
      setBusyTake(null);
    }
  };

  // Clicking a control with the mouse must not leave it focused, or the
  // next Space / Enter would press it again instead of reaching the piano.
  const dropFocus = () => { const a = document.activeElement; if (a && a !== document.body && a.tagName !== 'INPUT') a.blur(); };

  const modeInfo = MODES.find((m) => m.id === runMode);
  const handInfo = HANDS.find((h) => h.id === hands);
  const active = status === 'running' || status === 'paused';
  const shownHands = mode === 'listen' || hands === 'both' ? ['R', 'L'] : [hands === 'left' ? 'L' : 'R'];

  return (
    <div className="kp-root" onMouseUp={dropFocus}>
      <aside className="kp-side">
        <div className="kp-brand">
          <span className="kp-logo"><Piano size={18} /></span>
          <span><b>Keys</b><small>Type the words, play the piano</small></span>
        </div>

        <div className="kp-side-scroll">
          <div className="kp-label">Songs</div>
          {SONGS.map((s) => {
            const b = best[s.id];
            return (
              <button type="button" key={s.id} className={`kp-song${view === s.id ? ' is-on' : ''}`} onClick={() => pick(s.id)}>
                <span className="kp-song-t">{s.title}</span>
                <span className="kp-song-c">{s.composer}</span>
                <span className="kp-song-m">
                  <LevelDots n={s.level} />{LEVELS[s.level - 1]}
                  {b?.stars ? <Stars n={b.stars} /> : b?.learned ? <span className="kp-learned"><Check size={11} />Learned</span> : null}
                </span>
              </button>
            );
          })}
          <button type="button" className={`kp-song${isFree ? ' is-on' : ''}`} onClick={() => pick('free')}>
            <span className="kp-song-t">Free play</span>
            <span className="kp-song-c">No song. Just the keys.</span>
          </button>

          <div className="kp-label">Your recordings</div>
          {takes.length === 0 && <p className="kp-empty">Press Record, play something, and it lands here.</p>}
          {takes.map((t) => (
            <div key={t.id} className={`kp-take${view === `take:${t.id}` ? ' is-on' : ''}`}>
              <button type="button" className="kp-take-main" onClick={() => playTake(t)} title="Play it back">
                <Play size={13} />
                <span><b>{t.name}</b><small>{fmtTime(t.dur)} · {t.notes.length} notes</small></span>
              </button>
              <button type="button" className="kp-icon" onClick={() => downloadTake(t)} disabled={busyTake === t.id} title="Download as a WAV audio file" aria-label="Download as audio">
                {busyTake === t.id ? <span className="kp-spin" /> : <Download size={14} />}
              </button>
              <button type="button" className={`kp-icon${confirmDel === t.id ? ' is-danger' : ''}`} onClick={() => deleteTake(t)} title={confirmDel === t.id ? 'Click again to delete' : 'Delete'} aria-label="Delete recording">
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>

        <p className="kp-credits">
          Music is public domain. Most notes converted from editions at the{' '}
          <a href="https://www.mutopiaproject.org/" target="_blank" rel="noreferrer noopener">Mutopia Project</a>.
          The words are made up for this page.
        </p>
      </aside>

      <main className="kp-main">
        <header className="kp-top">
          <div className="kp-title">
            <b>{take ? take.name : song ? song.title : 'Free play'}</b>
            <small>{take ? 'Your recording' : song ? `${song.composer} · ${song.year} · ${LEVELS[song.level - 1]}` : 'Left half low, right half high'}</small>
          </div>

          <div className="kp-controls">
            {song && !take && (
              <>
                <div className="kp-seg" role="group" aria-label="Mode">
                  {MODES.map(({ id, label, Icon }) => (
                    <button type="button" key={id} className={mode === id ? 'is-on' : ''} aria-pressed={mode === id} onClick={() => setMode(id)} title={MODES.find((m) => m.id === id).blurb}>
                      <Icon size={14} />{label}
                    </button>
                  ))}
                </div>
                <div className={`kp-seg${mode === 'listen' ? ' is-dim' : ''}`} role="group" aria-label="Which hand you play">
                  {HANDS.map(({ id, label, blurb }) => (
                    <button type="button" key={id} className={hands === id ? 'is-on' : ''} aria-pressed={hands === id} disabled={mode === 'listen'} onClick={() => setHands(id)} title={blurb}>
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
            {song && (
              <label className="kp-speed" title="Slow the song down while you learn it. Double-click to reset.">
                <span>Speed</span>
                <input
                  type="range" min="40" max="120" step="5" value={Math.round(tempo * 100)}
                  onChange={(e) => setTempo(Number(e.target.value) / 100)}
                  onDoubleClick={() => setTempo(1)}
                  onPointerUp={(e) => e.currentTarget.blur()}
                  aria-label="Speed"
                />
                <output>{Math.round(tempo * 100)}%</output>
              </label>
            )}
            {song && !take && (
              <button type="button" className={`kp-btn kp-tog${metronome ? ' is-on' : ''}`} aria-pressed={metronome} onClick={() => setMetronome((m) => !m)} title="Click on every beat">
                <Timer size={14} />Click
              </button>
            )}
            {song && (
              <>
                <button type="button" className="kp-btn kp-go" onClick={primary}>
                  {status === 'running' ? <><Pause size={14} />Pause</> : status === 'paused' ? <><Play size={14} />Resume</> : <><Play size={14} />Start</>}
                </button>
                {status !== 'idle' && (
                  <button type="button" className="kp-btn" onClick={startRun} title="Start again from the top" aria-label="Restart"><RotateCcw size={14} /></button>
                )}
              </>
            )}
            {!take && (
              <button type="button" className={`kp-btn kp-rec${recording ? ' is-on' : ''}`} onClick={toggleRecord} title={recording ? 'Stop and save the recording' : 'Record what you play'}>
                {recording ? <><Square size={12} fill="currentColor" /><span ref={recRef}>0:00</span></> : <><Circle size={12} fill="currentColor" />Record</>}
              </button>
            )}
          </div>
        </header>

        <div className="kp-stage">
          <canvas ref={canvasRef} />
          <div className="kp-progress"><i ref={progRef} /></div>
          {active && runMode !== 'listen' && <div className="kp-hud" ref={hudRef} />}

          {song && status === 'idle' && (
            <div className="kp-card">
              {take ? (
                <>
                  <h2>{take.name}</h2>
                  <p>Your recording, {fmtTime(take.dur)} long. Watch it fall back down onto the piano.</p>
                </>
              ) : (
                <>
                  <div className="kp-card-eyebrow"><LevelDots n={song.level} />{LEVELS[song.level - 1]} · {fmtTime((song.beats * 60) / (song.bpm * tempo))}</div>
                  <h2>{song.title}</h2>
                  <p className="kp-about">{song.about}</p>
                  <div className="kp-words">
                    {shownHands.map((r) => (
                      <p key={r} className={r === 'L' ? 'lh' : 'rh'}>
                        <b>{HAND_NAME[r]} types</b>
                        {lyricRows(song.parts[r]).join(' / ')}
                      </p>
                    ))}
                  </div>
                  <p className="kp-tip"><Music2 size={13} />{song.tip}</p>
                  <div className="kp-how">
                    <b>{modeInfo.label}</b> {modeInfo.blurb}
                    {mode !== 'listen' && <> <b>{handInfo.label}.</b> {handInfo.blurb}</>}
                  </div>
                </>
              )}
              <button type="button" className="kp-btn kp-go kp-big" onClick={startRun}><Play size={16} />Start <kbd>Enter</kbd></button>
              {!take && <p className="kp-fine">{song.arranged}</p>}
            </div>
          )}

          {status === 'paused' && (
            <div className="kp-card kp-card-sm">
              <h2>Paused</h2>
              <button type="button" className="kp-btn kp-go kp-big" onClick={primary}><Play size={16} />Resume <kbd>Enter</kbd></button>
            </div>
          )}

          {status === 'done' && result && (
            <div className="kp-card kp-card-sm">
              {result.listen ? (
                <>
                  <h2>{take ? 'That was you.' : 'That’s the tune.'}</h2>
                  {!take && <p>Now try it yourself. Learn mode waits for you at every letter.</p>}
                </>
              ) : mode === 'learn' ? (
                <>
                  <h2>{result.wrong === 0 ? 'Clean run.' : 'You got through it.'}</h2>
                  <p>{result.hit} notes, {result.wrong} wrong {result.wrong === 1 ? 'letter' : 'letters'} along the way.</p>
                </>
              ) : (
                <>
                  <Stars n={result.stars} size={26} />
                  <h2>{Math.round(result.acc * 100)}%</h2>
                  <p>{result.perfect} perfect · {result.good} good · {result.ok} ok · {result.miss} missed</p>
                  <p className="kp-fine">Longest run without a miss: {result.maxCombo}</p>
                </>
              )}
              <div className="kp-card-row">
                <button type="button" className="kp-btn kp-go kp-big" onClick={startRun}><RotateCcw size={15} />Again <kbd>Enter</kbd></button>
                {!take && mode === 'listen' && <button type="button" className="kp-btn kp-big" onClick={() => { autoStart.current = true; setMode('learn'); }}><GraduationCap size={15} />Learn it</button>}
                {!take && mode === 'learn' && <button type="button" className="kp-btn kp-big" onClick={() => { autoStart.current = true; setMode('play'); }}><Zap size={15} />Play it in time</button>}
                {!take && mode === 'play' && result.stars < 3 && tempo > 0.6 && (
                  <button type="button" className="kp-btn kp-big" onClick={() => { setTempo((t) => Math.max(0.4, Math.round((t - 0.15) * 20) / 20)); startRun(); }}>Slower</button>
                )}
              </div>
            </div>
          )}

          {isFree && <div className="kp-note">Every key is a note: low on the left, high on the right. Hold <kbd>Space</kbd> to let notes ring.</div>}
          {toast && <div className="kp-toast" role="status">{toast}</div>}
        </div>

        <div className="kp-deck">
          <LaptopKeyboard rootRef={kbdRef} onDown={pressKey} onUp={releaseKey} typed={typed} />
          {typed ? (
            <div className="kp-legend">
              <p><i className="sw rh" />Amber: the tune, typed by your right hand</p>
              <p><i className="sw lh" />Blue: the backing, typed by your left hand</p>
              <p>Each letter plays the song&rsquo;s next note</p>
              <p>No need to press space between words</p>
              <p className="kp-keys"><kbd>Enter</kbd>start / pause<kbd>Esc</kbd>stop</p>
            </div>
          ) : (
            <div className="kp-legend">
              <p><i className="sw lh" />Left half of the keyboard: low notes</p>
              <p><i className="sw rh" />Right half: high notes</p>
              <p><i className="sw wk" />Light key: a white note</p>
              <p><i className="sw bk" />Dark key: the black note in between</p>
              <p className="kp-keys"><kbd>Space</kbd>hold notes</p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
