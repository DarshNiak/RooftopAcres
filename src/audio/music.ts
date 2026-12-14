// Music (§24.5, M14 step 2): a fixed 32-bar menu theme in G major, and generative in-game
// pieces (A A' B A, 8-bar phrases) keyed by season. Every piece carries all its layers —
// pad, bass, plucked arpeggio, electric piano, lead melody, a friend's counter-melody,
// soft percussion and winter bells — and a live mixer fades each layer in or out with the
// time of day, the weather, what you are doing and who is online, without stopping the tune.
// Night and rain slow it down; working and driving bring in the beat. A short jingle greets
// each new season. Rests (ambience only) between pieces are shorter while you work.
import { bus, ctx, midi, noise } from './core';
import type { Weather } from '../sim/weather';
import { isDark, SUNRISE, SUNSET } from '../data/daylight';

type Layer = 'pad' | 'bass' | 'pluck' | 'keys' | 'lead' | 'counter' | 'perc' | 'bell';
type Inst = 'pluck' | 'pad' | 'glock' | 'bass' | 'keys' | 'flute' | 'kick' | 'shaker' | 'bell';
interface Note { t: number; d: number; m: number[]; i: Layer; v: number }
interface Piece { bpm: number; notes: Note[]; beats: number }
const LAYERS: Layer[] = ['pad', 'bass', 'pluck', 'keys', 'lead', 'counter', 'perc', 'bell'];

// ---------------------------------------------------------------- instruments
const ksCache = new Map<number, AudioBuffer>();
/** Karplus-Strong plucked string, rendered once per pitch into a buffer. */
function ksBuffer(m: number): AudioBuffer {
  let b = ksCache.get(m);
  if (b) return b;
  const c = ctx!, sr = c.sampleRate, n = Math.floor(sr * 1.6);
  b = c.createBuffer(1, n, sr);
  const d = b.getChannelData(0), p = Math.max(2, Math.round(sr / midi(m)));
  const ring = new Float32Array(p);
  for (let i = 0; i < p; i++) ring[i] = Math.random() * 2 - 1;
  let idx = 0, prev = 0;
  for (let i = 0; i < n; i++) {
    const cur = ring[idx];
    const avg = 0.4985 * (cur + prev); // lowpass + decay
    prev = cur;
    ring[idx] = avg;
    d[i] = cur * 0.5;
    idx = (idx + 1) % p;
  }
  ksCache.set(m, b);
  return b;
}

// one gain per layer, all into the music bus: the mixer moves these
const layerGain = new Map<Layer, GainNode>();
function layerOut(l: Layer): GainNode {
  let g = layerGain.get(l);
  if (!g) { g = ctx!.createGain(); g.gain.value = mixTarget(l); g.connect(bus.music); layerGain.set(l, g); }
  return g;
}

function voice(inst: Inst, m: number[], at: number, dur: number, v: number, dest: AudioNode) {
  const c = ctx!;
  if (inst === 'pluck') {
    for (const k of m) {
      const s = c.createBufferSource(); s.buffer = ksBuffer(k);
      const g = c.createGain(); g.gain.value = 0.32 * v;
      s.connect(g); g.connect(dest); s.start(at); s.stop(at + 1.6);
    }
  } else if (inst === 'pad') {
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = mood.rain ? 750 : 1100;
    const g = c.createGain();
    const a = Math.min(1.5, dur * 0.4), rel = 1.2;
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(0.05 * v, at + a);
    g.gain.setValueAtTime(0.05 * v, at + dur); g.gain.linearRampToValueAtTime(0.0001, at + dur + rel);
    lp.connect(g); g.connect(dest);
    for (const k of m) for (const det of [-6, 6]) {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = midi(k); o.detune.value = det;
      o.connect(lp); o.start(at); o.stop(at + dur + rel + 0.1);
    }
  } else if (inst === 'glock' || inst === 'bell') {
    const parts: [number, number, number][] = inst === 'glock' ? [[1, 0.09, 1.2], [2.76, 0.03, 0.4]] : [[1, 0.05, 2.6], [4.2, 0.018, 1.2], [2.0, 0.02, 1.8]];
    for (const k of m) for (const [mul, vol, len] of parts) {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = midi(k) * mul;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol * v, at + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, at + len);
      o.connect(g); g.connect(dest); o.start(at); o.stop(at + len + 0.05);
    }
  } else if (inst === 'keys') {
    // electric piano: a soft sine with a bell-ish overtone and a little tremolo
    for (const k of m) {
      const g = c.createGain(), len = Math.min(2.4, dur + 0.8);
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.06 * v, at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, at + len);
      const trem = c.createGain(); trem.gain.value = 1;
      const lfo = c.createOscillator(); lfo.frequency.value = 4.5; const ld = c.createGain(); ld.gain.value = 0.18;
      lfo.connect(ld); ld.connect(trem.gain);
      for (const [mul, vol] of [[1, 1], [2, 0.18], [3.98, 0.05]]) {
        const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = midi(k) * mul;
        const og = c.createGain(); og.gain.value = vol; o.connect(og); og.connect(trem);
        o.start(at); o.stop(at + len + 0.05);
      }
      trem.connect(g); g.connect(dest); lfo.start(at); lfo.stop(at + len + 0.05);
    }
  } else if (inst === 'flute') {
    for (const k of m) {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = midi(k);
      const vib = c.createOscillator(); vib.frequency.value = 5.2; const vd = c.createGain(); vd.gain.value = 9;
      vib.connect(vd); vd.connect(o.detune);
      const g = c.createGain(), len = Math.max(0.25, dur * 0.95);
      g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(0.07 * v, at + 0.07);
      g.gain.setValueAtTime(0.07 * v, at + len); g.gain.linearRampToValueAtTime(0.0001, at + len + 0.25);
      o.connect(g); g.connect(dest); o.start(at); vib.start(at); o.stop(at + len + 0.3); vib.stop(at + len + 0.3);
    }
  } else if (inst === 'kick') {
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(120, at); o.frequency.exponentialRampToValueAtTime(45, at + 0.14);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.22 * v, at + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
    o.connect(g); g.connect(dest); o.start(at); o.stop(at + 0.25);
  } else if (inst === 'shaker') {
    noise(dest, 0.06, 0.05 * v, 7000, 0.8, Math.max(0, at - c.currentTime), 'highpass');
  } else {
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = midi(m[0]);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(0.12 * v, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + Math.min(dur, 1.6));
    o.connect(g); g.connect(dest); o.start(at); o.stop(at + dur + 0.1);
  }
}

/** The instrument a layer plays right now (the lead is a flute at dawn and dusk, a glockenspiel otherwise). */
function instOf(n: Note): Inst {
  const warm = mood.phase === 'dawn' || mood.phase === 'golden';
  switch (n.i) {
    case 'lead': return warm ? 'flute' : 'glock';
    case 'counter': return warm ? 'glock' : 'flute';
    case 'perc': return n.m[0] === 0 ? 'kick' : 'shaker';
    case 'keys': return 'keys';
    case 'bell': return 'bell';
    case 'pad': return 'pad';
    case 'bass': return 'bass';
    default: return 'pluck';
  }
}

function play(n: Note, at: number, beat: number) {
  voice(instOf(n), n.m, at, n.d * beat, n.v, layerOut(n.i));
}

// ---------------------------------------------------------------- harmony helpers
const MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];
/** midi of scale degree d (1-based, may exceed 7 or be < 1) */
function deg(root: number, scale: number[], d: number): number {
  const i = d - 1, o = Math.floor(i / 7), k = ((i % 7) + 7) % 7;
  return root + o * 12 + scale[k];
}
const triad = (root: number, scale: number[], d: number) => [deg(root, scale, d), deg(root, scale, d + 2), deg(root, scale, d + 4)];

// ---------------------------------------------------------------- menu theme (fixed)
function menuTheme(): Piece {
  const root = 67, S = MAJOR; // G4
  const prog = [1, 5, 6, 4, 1, 5, 4, 5, 1, 5, 6, 4, 1, 5, 4, 1, 6, 4, 1, 5, 6, 4, 5, 5, 1, 5, 6, 4, 1, 5, 4, 1];
  type Bar = [number, number, number][];
  const A: Bar[] = [
    [[0, 5, 1], [1, 3, 1], [2, 5, 1.5], [3.5, 6, 0.5]], [[0, 5, 2], [2, 4, 1], [3, 2, 1]],
    [[0, 3, 1], [1, 2, 1], [2, 3, 1.5], [3.5, 5, 0.5]], [[0, 4, 3], [3, 3, 1]],
    [[0, 1, 1], [1, 3, 1], [2, 5, 1], [3, 8, 1]], [[0, 7, 1.5], [1.5, 6, 0.5], [2, 5, 2]],
    [[0, 6, 1], [1, 5, 1], [2, 4, 1], [3, 3, 1]], [[0, 2, 2], [2, 5, 2]],
  ];
  const A2: Bar[] = [...A.slice(0, 6), [[0, 6, 1], [1, 5, 1], [2, 4, 1], [3, 2, 1]], [[0, 1, 4]]];
  const B: Bar[] = [
    [[0, 3, 1], [1, 5, 1], [2, 7, 2]], [[0, 6, 2], [2, 5, 1], [3, 3, 1]], [[0, 5, 3], [3, 4, 1]], [[0, 2, 2], [2, 4, 2]],
    [[0, 3, 1], [1, 5, 1], [2, 8, 2]], [[0, 7, 1], [1, 6, 1], [2, 5, 2]], [[0, 4, 2], [2, 6, 2]], [[0, 5, 4]],
  ];
  const bars = [...A, ...A2, ...B, ...A2];
  const notes: Note[] = [];
  bars.forEach((bar, b) => {
    const t0 = b * 4, chord = triad(root - 12, S, prog[b]);
    notes.push({ t: t0, d: 4, m: chord, i: 'pad', v: 1 });
    notes.push({ t: t0, d: 2, m: [chord[0] - 12], i: 'bass', v: 0.8 });
    for (const [bt, d, len] of bar) notes.push({ t: t0 + bt, d: len, m: [deg(root, S, d)], i: 'pluck', v: 0.9 });
  });
  return { bpm: 84, notes, beats: bars.length * 4 };
}


// ---------------------------------------------------------------- mood (what the farm is like right now)
type Phase = 'dawn' | 'day' | 'golden' | 'night';
interface Mood { season: number; phase: Phase; rain: boolean; snow: boolean; fog: boolean; working: boolean; driving: boolean; friends: number }
const mood: Mood = { season: 0, phase: 'day', rain: false, snow: false, fog: false, working: false, driving: false, friends: 1 };

// long days, short nights (src/data/daylight.ts): dawn for 1.5 h after sunrise, golden for the last 3 h before sunset
const phaseOf = (minute: number): Phase => (isDark(minute) ? 'night' : minute < SUNRISE + 90 ? 'dawn' : minute >= SUNSET - 180 ? 'golden' : 'day');

/** How loud each layer should be in this mood (0..1). */
function mixTarget(l: Layer): number {
  if (mode === 'menu') return l === 'pad' || l === 'bass' || l === 'pluck' ? 1 : 0;
  const night = mood.phase === 'night', busy = mood.working || mood.driving;
  const wet = mood.rain || mood.fog;
  switch (l) {
    case 'pad': return 1;
    case 'bass': return night ? 0.15 : wet ? 0.6 : 1;
    case 'pluck': return night ? 0 : wet ? 0.15 : 0.85;
    case 'keys': return wet ? 1 : night ? 0.75 : 0;
    case 'lead': return busy ? 1 : night ? 0.3 : 0.4;
    case 'counter': return mood.friends >= 2 && !night ? 0.75 : mood.friends >= 2 ? 0.35 : 0;
    case 'perc': return busy && !night ? (mood.driving ? 0.9 : 0.6) * (wet ? 0.6 : 1) : 0;
    case 'bell': return mood.season === 3 || mood.snow ? (night ? 0.5 : 0.8) : 0;
  }
}

function mixNow(fade = 2.5) {
  if (!ctx) return;
  const t = ctx.currentTime;
  for (const l of LAYERS) layerGain.get(l)?.gain.setTargetAtTime(Math.max(0.0001, mixTarget(l)), t, fade / 3);
}

// ---------------------------------------------------------------- generative pieces
const KEYS: [number, number[]][] = [[67, MAJOR], [62, MAJOR], [64, MINOR], [60, MAJOR]]; // spring G, summer D, autumn Em, winter C
const PROGS = [[1, 5, 6, 4], [1, 3, 4, 5], [6, 4, 1, 5], [1, 4, 6, 5], [4, 1, 5, 6], [1, 6, 4, 5]];
// gentler, more wistful turns for rainy days and nights
const SOFT = [[6, 4, 1, 5], [1, 6, 4, 4], [4, 1, 6, 5], [6, 5, 4, 5]];

function gen(m: Mood): Piece {
  const [root, S] = KEYS[m.season];
  const R = () => Math.random();
  const soft = m.rain || m.phase === 'night';
  const pool = soft ? SOFT : PROGS;
  const prog = pool[Math.floor(R() * pool.length)];
  const progB = PROGS[Math.floor(R() * PROGS.length)];
  const rhythms = soft ? [[0, 2], [0, 1.5, 3], [0, 2, 3], [0, 3]] : [[0, 1, 2, 3], [0, 1.5, 2, 3], [0, 2, 3], [0, 1, 1.5, 2, 3], [0, 2, 2.5, 3]];
  // one bar of melody over chord degree c
  const bar = (c: number): [number, number, number][] => {
    const r = rhythms[Math.floor(R() * rhythms.length)];
    return r.map((bt, k) => {
      const next = r[k + 1] ?? 4;
      const tones = [c, c + 2, c + 4, c + 7];
      let d = tones[Math.floor(R() * tones.length)];
      if (R() < 0.25) d += R() < 0.5 ? 1 : -1; // passing note
      return [bt, d, next - bt];
    });
  };
  const phrase = (p: number[]) => Array.from({ length: 8 }, (_, i) => ({ c: p[i % 4], mel: bar(p[i % 4]) }));
  const A = phrase(prog);
  const A2 = A.map((b, i) => (i >= 6 ? { c: b.c, mel: bar(b.c) } : b));
  A2[7] = { c: 1, mel: [[0, 1, 4]] };
  const B = phrase(progB);
  const bars = [...A, ...A2, ...B, ...A2];
  const notes: Note[] = [];
  bars.forEach((b, i) => {
    const t0 = i * 4, chord = triad(root - 12, S, b.c);
    notes.push({ t: t0, d: 4, m: chord, i: 'pad', v: 1 });
    notes.push({ t: t0, d: 2, m: [chord[0] - 12], i: 'bass', v: 0.7 });
    notes.push({ t: t0 + 2, d: 2, m: [chord[0] - 12], i: 'bass', v: 0.5 });
    // plucked arpeggio
    for (const [bt, k] of [[0, 0], [1.5, 1], [2, 2], [3, 1]] as const) notes.push({ t: t0 + bt, d: 1, m: [chord[k] + 12], i: 'pluck', v: 0.6 });
    // electric piano: the chord on 1 and the "and" of 2
    notes.push({ t: t0, d: 1.5, m: chord.map(n => n + 12), i: 'keys', v: 0.8 });
    notes.push({ t: t0 + 2.5, d: 1.5, m: [chord[1] + 12, chord[2] + 12], i: 'keys', v: 0.55 });
    // lead melody, and a friend's answer a third below on the off-bars
    for (const [bt, d, len] of b.mel) {
      notes.push({ t: t0 + bt, d: len, m: [deg(root + 12, S, d)], i: 'lead', v: 0.8 });
      if (i % 2 === 1 && len >= 1) notes.push({ t: t0 + bt + 0.5, d: len - 0.5, m: [deg(root + 12, S, d - 2)], i: 'counter', v: 0.6 });
    }
    // soft beat: kick on 1 and 3, shaker on the eighths
    notes.push({ t: t0, d: 0.5, m: [0], i: 'perc', v: 1 }, { t: t0 + 2, d: 0.5, m: [0], i: 'perc', v: 0.8 });
    for (let e = 0; e < 8; e++) notes.push({ t: t0 + e * 0.5, d: 0.25, m: [1], i: 'perc', v: e % 2 ? 0.6 : 1 });
    // winter bells: a sparkle every other bar
    if (i % 2 === 0) notes.push({ t: t0 + 3, d: 1, m: [chord[2] + 24], i: 'bell', v: 0.8 }, { t: t0 + 3.5, d: 1, m: [chord[0] + 36], i: 'bell', v: 0.6 });
  });
  const base = m.phase === 'night' ? 66 + Math.floor(R() * 6) : 78 + Math.floor(R() * 13);
  return { bpm: base - (m.rain ? 6 : 0) + (m.driving ? 4 : 0), notes, beats: bars.length * 4 };
}

/** A short rising jingle in the new season's key. */
function seasonJingle(season: number) {
  if (!ctx) return;
  const [root, S] = KEYS[season], at = ctx.currentTime + 0.1;
  [1, 3, 5, 8].forEach((d, k) => voice(season === 3 ? 'bell' : 'glock', [deg(root + 12, S, d)], at + k * 0.16, 0.6, 0.9, bus.music));
  voice('pad', triad(root - 12, S, 1), at, 1.6, 0.8, bus.music);
}

// ---------------------------------------------------------------- scheduler
type Mode = 'off' | 'menu' | 'game';
let mode: Mode = 'off';
let piece: Piece | null = null, start = 0, idx = 0, restUntil = 0, lastSeason = -1, lastKey = '';
let timer: number | undefined;

export function setMusicMode(m: Mode) {
  if (m === mode) return;
  mode = m; piece = null; idx = 0; restUntil = 0; lastSeason = -1;
  mixNow(0.3);
  if (!timer) timer = window.setInterval(tick, 60);
}

/** What the farm is like now; the mixer follows within a few seconds. */
export function setMusicContext(c: { season: number; minute: number; weather: Weather; working: boolean; driving: boolean; friends: number }) {
  mood.season = c.season; mood.phase = phaseOf(c.minute);
  mood.rain = c.weather === 'rain' || c.weather === 'drizzle';
  mood.snow = c.weather === 'snow';
  mood.fog = c.weather === 'fog' && c.minute < 720;
  mood.working = c.working; mood.driving = c.driving; mood.friends = c.friends;
  const key = `${mood.season}${mood.phase}${mood.rain}${mood.snow}${mood.fog}${mood.working}${mood.driving}${mood.friends >= 2}`;
  if (key !== lastKey) { lastKey = key; mixNow(); }
  if (mode === 'game' && lastSeason >= 0 && c.season !== lastSeason) seasonJingle(c.season);
  lastSeason = c.season;
}

/** For tests / the debug panel: the current mix. */
export function musicMix(): Record<Layer, number> {
  return Object.fromEntries(LAYERS.map(l => [l, mixTarget(l)])) as Record<Layer, number>;
}

function tick() {
  if (!ctx || ctx.state !== 'running' || mode === 'off') return;
  const now = ctx.currentTime;
  if (!piece) {
    if (now < restUntil) return;
    piece = mode === 'menu' ? menuTheme() : gen(mood);
    start = now + 0.3; idx = 0;
  }
  const beat = 60 / piece.bpm;
  while (idx < piece.notes.length) {
    const n = piece.notes[idx];
    const at = start + n.t * beat;
    if (at > now + 0.5) break;
    idx++;
    if (at < now - 0.05) continue;
    // silent layers are skipped (no voices spent on them); the night lead plays only now and then
    if (mixTarget(n.i) < 0.02 && (layerGain.get(n.i)?.gain.value ?? 0) < 0.02) continue;
    if (mode === 'game' && n.i === 'lead' && mood.phase === 'night' && Math.random() < 0.55) continue;
    play(n, at, beat);
  }
  if (idx >= piece.notes.length && now > start + piece.beats * beat) {
    const busy = mood.working || mood.driving;
    restUntil = now + (mode === 'menu' ? 6 : busy ? 8 + Math.random() * 10 : mood.phase === 'night' ? 30 + Math.random() * 30 : 18 + Math.random() * 25);
    piece = null;
  }
}
