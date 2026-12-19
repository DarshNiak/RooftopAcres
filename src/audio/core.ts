// Audio engine (§24.1): one AudioContext, unlocked on the first real gesture (iOS-safe,
// same approach as Realm of Clans), buses master → compressor → out with music / sfx /
// ambience / engines sub-buses, simple positional helpers and a voice limit.
// Everything is synthesised: no audio files to download.

export interface AudioSettings { master: number; music: number; sfx: number; ambience: number; engines: number; muted: boolean; haptics: boolean; reduceMotion: boolean; notify: boolean;
  /** steering wheel turn from lock to lock, in degrees (90 / 180 / 360 / 720); on-screen wheel only */
  steerLock: number;
  /** walk mode: the farmer on foot with a joystick (src/walk); off = the game as it was */
  walk: boolean;
  /** straight-line assist (ui/autosteer.ts): hold a straight row while working a field by hand */
  straight: boolean;
  /** graphics (render/quality.ts): auto keeps the frame rate steady, best always full detail, battery 30 fps and lighter */
  graphics: 'auto' | 'best' | 'battery';
  /** show the frame-rate readout */
  showFps: boolean;
  /** premium look (render/post.ts): soft shading, glow, colour grade, miniature blur, raindrops on the screen */
  fxAo: boolean; fxBloom: boolean; fxGrade: boolean; fxTilt: boolean; fxDrops: boolean;
  /** which cinematic colour look (render/grades.ts) */
  fxLook: string;
  /** accessibility (§26): text size 0.9..1.3, colour-blind safe farmer colours, how dark nights get 0..1, walk joystick on the right */
  textScale: number; cbSafe: boolean; nightDark: number; stickRight: boolean }
import { FARMER_PALETTE } from '../render/palette';

const KEY = 'ra.settings';
const DEFAULTS: AudioSettings = { master: 0.8, music: 0.45, sfx: 0.8, ambience: 0.5, engines: 0.6, muted: false, haptics: true, reduceMotion: false, notify: false, steerLock: 360, walk: true, straight: true, graphics: 'auto', showFps: false, fxAo: true, fxBloom: true, fxGrade: true, fxTilt: false, fxDrops: true, fxLook: 'natural', textScale: 1, cbSafe: false, nightDark: 1, stickRight: false };

export const settings: AudioSettings = (() => {
  // the phone's own "reduce motion" sets the first default
  const os = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const base = { ...DEFAULTS, reduceMotion: os };
  try { return { ...base, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return base; }
})();

export let ctx: AudioContext | null = null;
export const bus = {} as { master: GainNode; music: GainNode; sfx: GainNode; ambience: GainNode; engines: GainNode };
let noiseBuf: AudioBuffer, pinkBuf: AudioBuffer;
const readyHooks: (() => void)[] = [];

/** Run fn once audio is available (immediately if it already is). */
export function onAudioReady(fn: () => void) { if (ctx) fn(); else readyHooks.push(fn); }

export function initAudio() {
  if (ctx) { if (ctx.state !== 'running') { ctx.resume().catch(() => {}); unlockBlip(); } return; }
  // iOS: play as media so the silent switch doesn't mute the game (Safari 17+)
  try { const as = (navigator as any).audioSession; if (as) as.type = 'playback'; } catch { /* not supported */ }
  try { ctx = new (window.AudioContext || (window as any).webkitAudioContext)(); } catch { return; }
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 3;
  comp.connect(ctx.destination);
  bus.master = ctx.createGain(); bus.master.connect(comp);
  for (const k of ['music', 'sfx', 'ambience', 'engines'] as const) { bus[k] = ctx.createGain(); bus[k].connect(bus.master); }
  applySettings();
  const n = ctx.sampleRate * 2;
  noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
  pinkBuf = ctx.createBuffer(1, n, ctx.sampleRate);
  const w = noiseBuf.getChannelData(0), p = pinkBuf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < n; i++) {
    const r = Math.random() * 2 - 1;
    w[i] = r;
    // Paul Kellet's cheap pink filter
    b0 = 0.99765 * b0 + r * 0.099046; b1 = 0.963 * b1 + r * 0.2965164; b2 = 0.57 * b2 + r * 1.0526913;
    p[i] = (b0 + b1 + b2 + r * 0.1848) * 0.2;
  }
  unlockBlip();
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  for (const f of readyHooks.splice(0)) f();
}

/** iOS unlocks Web Audio only when a sound starts inside a tap: play a 1-sample silent buffer. */
function unlockBlip() {
  if (!ctx) return;
  try { const b = ctx.createBuffer(1, 1, 22050), s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0); } catch { /* ignore */ }
}
for (const ev of ['touchend', 'click', 'keydown', 'mousedown'] as const) {
  document.addEventListener(ev, () => { initAudio(); if (ctx && ctx.state === 'running') unlockBlip(); }, { capture: true, passive: true });
}
document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  if (document.hidden) ctx.suspend().catch(() => {}); else ctx.resume().catch(() => {});
});

/** The settings that change the page itself (text size, motion, joystick side, farmer colours); also run at start. */
export function applyVisual() {
  FARMER_PALETTE.cb = settings.cbSafe;
  if (typeof document === 'undefined' || !document.body) return;
  document.body.classList.toggle('reduce-motion', settings.reduceMotion);
  document.body.classList.toggle('stick-right', settings.stickRight);
  document.documentElement?.style?.setProperty('--ts', String(settings.textScale));
}
applyVisual();

export function applySettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ }
  applyVisual();
  if (!ctx) return;
  const t = ctx.currentTime;
  bus.master.gain.setTargetAtTime(settings.muted ? 0 : settings.master, t, 0.05);
  bus.music.gain.setTargetAtTime(settings.music * duck, t, 0.3);
  bus.sfx.gain.setTargetAtTime(settings.sfx, t, 0.05);
  bus.ambience.gain.setTargetAtTime(settings.ambience * 0.6, t, 0.3);
  bus.engines.gain.setTargetAtTime(settings.engines * 0.9, t, 0.05);
}

let duck = 1;
/** Music ducks −6 dB during fanfares (§24.5). */
export function duckMusic(seconds: number) {
  if (!ctx) return;
  duck = 0.5; applySettings();
  setTimeout(() => { duck = 1; applySettings(); }, seconds * 1000);
}

export function haptic(ms = 10) {
  if (settings.haptics && 'vibrate' in navigator) try { navigator.vibrate(ms); } catch { /* ignore */ }
}

// ---------------------------------------------------------------- building blocks
let voices = 0;
const MAX_VOICES = 24;

export interface Place { gain?: number; pan?: number }

/** Output node for one sound: gain (+ stereo pan) into a bus. Returns null when over the voice limit. */
export function out(target: AudioNode, place: Place = {}, dur = 1): AudioNode | null {
  if (!ctx) return null;
  if (voices >= MAX_VOICES) return null;
  voices++;
  setTimeout(() => voices--, (dur + 0.1) * 1000);
  const g = ctx.createGain();
  g.gain.value = place.gain ?? 1;
  if (place.pan && ctx.createStereoPanner) {
    const p = ctx.createStereoPanner(); p.pan.value = Math.max(-0.8, Math.min(0.8, place.pan));
    g.connect(p); p.connect(target);
  } else g.connect(target);
  return g;
}

/** Enveloped oscillator. */
export function tone(dest: AudioNode, freq: number, dur: number, type: OscillatorType, vol: number, when = 0, slideTo = 0, attack = 0.006) {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
}

/** Filtered noise burst; freqTo sweeps the filter. */
export function noise(dest: AudioNode, dur: number, vol: number, freq: number, q = 1, when = 0, type: BiquadFilterType = 'bandpass', freqTo = 0, pink = false) {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const s = ctx.createBufferSource(); s.buffer = pink ? pinkBuf : noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
  if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, t + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.02, dur / 3)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f); f.connect(g); g.connect(dest); s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
}

/** Looping noise source (for engines, ambience). */
export function noiseLoop(pink = false): AudioBufferSourceNode | null {
  if (!ctx) return null;
  const s = ctx.createBufferSource(); s.buffer = pink ? pinkBuf : noiseBuf; s.loop = true;
  return s;
}

export const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
