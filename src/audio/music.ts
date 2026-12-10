// Music (§24.5): a fixed 32-bar menu theme in G major (pluck + pad), and generative
// in-game pieces (A A' B A, 8-bar phrases) keyed by season, with layers by activity:
// pad + pluck when idle, + glock melody while working, night = pad + sparse glock.
// 20–60 s of silence (ambience only) between pieces.
import { bus, ctx, midi } from './core';

type Inst = 'pluck' | 'pad' | 'glock' | 'bass';
interface Note { t: number; d: number; m: number[]; i: Inst; v: number }
interface Piece { bpm: number; notes: Note[]; beats: number }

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

function play(n: Note, at: number, beat: number) {
  const c = ctx!;
  const dur = n.d * beat;
  if (n.i === 'pluck') {
    for (const m of n.m) {
      const s = c.createBufferSource(); s.buffer = ksBuffer(m);
      const g = c.createGain(); g.gain.value = 0.32 * n.v;
      s.connect(g); g.connect(bus.music); s.start(at); s.stop(at + 1.6);
    }
  } else if (n.i === 'pad') {
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100;
    const g = c.createGain();
    const a = Math.min(1.5, dur * 0.4), rel = 1.2;
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(0.05 * n.v, at + a);
    g.gain.setValueAtTime(0.05 * n.v, at + dur); g.gain.linearRampToValueAtTime(0.0001, at + dur + rel);
    lp.connect(g); g.connect(bus.music);
    for (const m of n.m) for (const det of [-6, 6]) {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = midi(m); o.detune.value = det;
      o.connect(lp); o.start(at); o.stop(at + dur + rel + 0.1);
    }
  } else if (n.i === 'glock') {
    for (const m of n.m) for (const [mul, vol, len] of [[1, 0.09, 1.2], [2.76, 0.03, 0.4]]) {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = midi(m) * mul;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol * n.v, at + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, at + len);
      o.connect(g); g.connect(bus.music); o.start(at); o.stop(at + len + 0.05);
    }
  } else {
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = midi(n.m[0]);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(0.12 * n.v, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + Math.min(dur, 1.6));
    o.connect(g); g.connect(bus.music); o.start(at); o.stop(at + dur + 0.1);
  }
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

// ---------------------------------------------------------------- generative pieces
const KEYS: [number, number[]][] = [[67, MAJOR], [62, MAJOR], [64, MINOR], [60, MAJOR]]; // spring G, summer D, autumn Em, winter C
const PROGS = [[1, 5, 6, 4], [1, 3, 4, 5], [6, 4, 1, 5], [1, 4, 6, 5], [4, 1, 5, 6], [1, 6, 4, 5]];

function gen(season: number): Piece {
  const [root, S] = KEYS[season];
  const R = () => Math.random();
  const prog = PROGS[Math.floor(R() * PROGS.length)];
  const progB = PROGS[Math.floor(R() * PROGS.length)];
  const rhythms = [[0, 1, 2, 3], [0, 1.5, 2, 3], [0, 2, 3], [0, 1, 1.5, 2, 3], [0, 2, 2.5, 3]];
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
    // pluck arpeggio
    for (const [bt, k] of [[0, 0], [1.5, 1], [2, 2], [3, 1]] as const) notes.push({ t: t0 + bt, d: 1, m: [chord[k] + 12], i: 'pluck', v: 0.6 });
    for (const [bt, d, len] of b.mel) notes.push({ t: t0 + bt, d: len, m: [deg(root + 12, S, d)], i: 'glock', v: 0.8 });
  });
  return { bpm: 78 + Math.floor(R() * 15), notes, beats: bars.length * 4 };
}

// ---------------------------------------------------------------- scheduler
type Mode = 'off' | 'menu' | 'game';
let mode: Mode = 'off';
let piece: Piece | null = null, start = 0, idx = 0, restUntil = 0;
const ctxInfo = { season: 0, night: false, working: false };
let timer: number | undefined;

export function setMusicMode(m: Mode) {
  if (m === mode) return;
  mode = m; piece = null; idx = 0; restUntil = 0;
  if (!timer) timer = window.setInterval(tick, 60);
}
export function setMusicContext(season: number, night: boolean, working: boolean) {
  ctxInfo.season = season; ctxInfo.night = night; ctxInfo.working = working;
}

function tick() {
  if (!ctx || ctx.state !== 'running' || mode === 'off') return;
  const now = ctx.currentTime;
  if (!piece) {
    if (now < restUntil) return;
    piece = mode === 'menu' ? menuTheme() : gen(ctxInfo.season);
    start = now + 0.3; idx = 0;
  }
  const beat = 60 / piece.bpm;
  while (idx < piece.notes.length) {
    const n = piece.notes[idx];
    const at = start + n.t * beat;
    if (at > now + 0.5) break;
    idx++;
    if (at < now - 0.05) continue;
    if (mode === 'game') {
      // layers by activity (§24.5)
      if (ctxInfo.night && (n.i === 'pluck' || n.i === 'bass')) continue;
      if (n.i === 'glock' && !ctxInfo.working && !ctxInfo.night) continue;
      if (n.i === 'glock' && ctxInfo.night && Math.random() < 0.6) continue;
    }
    play(n, at, beat);
  }
  if (idx >= piece.notes.length && now > start + piece.beats * beat) {
    restUntil = now + (mode === 'menu' ? 6 : 20 + Math.random() * 40);
    piece = null;
  }
}
