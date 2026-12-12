// SFX recipes (§24.3). sfx('coin'), sfx('plink', { n: 3 }), positional via { gain, pan }.
import { bus, ctx, duckMusic, noise, noiseLoop, out, tone, type Place } from './core';

const last = new Map<string, number>();
const DUR: Record<string, number> = { fanfare: 1.8, level_up: 2, chime: 0.8, kaching: 0.6, horn: 0.6, cough: 1.4, hack: 1.8, blowout: 1.2 };

export type SfxName = 'click' | 'tab' | 'open_card' | 'close_card' | 'coin' | 'kaching' | 'plink' | 'chime' | 'fanfare' | 'thunk'
  | 'clank' | 'stamp' | 'horn' | 'cash_register' | 'poof' | 'sparkle' | 'pour_stop' | 'error' | 'level_up' | 'photo'
  | 'gull' | 'bird' | 'hopper' | 'whoosh' | 'cough' | 'backfire' | 'pop' | 'owl' | 'cow' | 'full' | 'step' | 'clonk' | 'bonk' | 'snap' | 'hack' | 'blowout';

export function sfx(name: SfxName, opts: Place & { n?: number; gap?: number } = {}) {
  if (!ctx) return;
  const now = ctx.currentTime;
  const key = name + (opts.n ?? '');
  if ((last.get(key) ?? -1) + (opts.gap ?? 0.05) > now) return;
  last.set(key, now);
  const o = out(bus.sfx, opts, DUR[name] ?? 0.5);
  if (!o) return;
  const r = 0.95 + Math.random() * 0.1; // ±5% pitch variation against fatigue (§23)
  switch (name) {
    case 'click': tone(o, 1200 * r, 0.03, 'sine', 0.12); noise(o, 0.012, 0.05, 2000, 2); break;
    case 'tab': tone(o, 660, 0.06, 'triangle', 0.12, 0, 880); break;
    case 'open_card': noise(o, 0.15, 0.12, 400, 1.2, 0, 'bandpass', 1600); break;
    case 'close_card': noise(o, 0.12, 0.1, 1600, 1.2, 0, 'bandpass', 400); break;
    case 'coin': tone(o, 1568, 0.09, 'sine', 0.14); tone(o, 2093, 0.16, 'sine', 0.12, 0.04); break;
    case 'kaching':
      for (let i = 0; i < 3; i++) { tone(o, 1568 * r, 0.09, 'sine', 0.12, i * 0.07); tone(o, 2093 * r, 0.18, 'sine', 0.1, i * 0.07 + 0.04); }
      noise(o, 0.2, 0.05, 6000, 8, 0.2); break;
    case 'plink': tone(o, 880 * Math.pow(2, (opts.n ?? 0) / 12), 0.12, 'sine', 0.12); break;
    case 'chime': for (const [i, f] of [1047, 1319, 1568].entries()) tone(o, f, 0.7, 'sine', 0.09, i * 0.06, 0, 0.004); break;
    case 'fanfare': fanfare(o); break;
    case 'level_up': fanfare(o); for (let i = 0; i < 6; i++) tone(o, 2000 + Math.random() * 2000, 0.05, 'sine', 0.06, 1.2 + i * 0.06); break;
    case 'thunk': tone(o, 90 * r, 0.12, 'sine', 0.3, 0, 55); noise(o, 0.06, 0.12, 300, 1, 0, 'lowpass'); break;
    case 'clank': for (const f of [523, 1377, 2411]) tone(o, f * r, 0.18, 'triangle', 0.07); break;
    case 'stamp': noise(o, 0.08, 0.3, 800, 0.7, 0, 'lowpass'); tone(o, 140, 0.1, 'sine', 0.25); break;
    case 'horn': for (const f of [349, 440]) { const n = ctx.createBiquadFilter(); n.type = 'lowpass'; n.frequency.value = 1800; n.connect(o); tone(n, f, 0.42, 'square', 0.06, 0, 0, 0.02); } break;
    case 'cash_register': for (const f of [523, 1377, 2411]) tone(o, f, 0.12, 'triangle', 0.06); tone(o, 2637, 0.3, 'sine', 0.1, 0.08); break;
    // wooden doll bits: a hollow knock as a piece hits the ground
    case 'clonk': tone(o, 520 * r * (0.8 + Math.random() * 0.5), 0.07, 'triangle', 0.12, 0, 380); noise(o, 0.03, 0.12, 1400 * r, 3, 0, 'bandpass'); break;
    // running into a friend: a big wooden thwack and a cartoon boing
    case 'bonk': tone(o, 180 * r, 0.12, 'sine', 0.3, 0, 70); noise(o, 0.06, 0.3, 900, 1.5, 0, 'bandpass'); tone(o, 300 * r, 0.45, 'sine', 0.1, 0.05, 620); for (let i = 0; i < 3; i++) tone(o, 700 + i * 260, 0.06, 'triangle', 0.07, 0.02 + i * 0.03, 400); break;
    // clicking back together: quick clicks rising into a pop
    case 'snap': for (let i = 0; i < 4; i++) tone(o, (900 + i * 300) * r, 0.03, 'square', 0.035, i * 0.045); tone(o, 600 * r, 0.1, 'sine', 0.14, 0.2, 1300); break;
    case 'step': noise(o, 0.05, 0.16, 420 * r, 0.9, 0, 'lowpass'); tone(o, 95 * r, 0.05, 'sine', 0.08, 0, 70); break;
    case 'poof': noise(o, 0.3, 0.2, 2000, 0.8, 0, 'lowpass', 300); break;
    case 'sparkle': for (let i = 0; i < 5; i++) tone(o, 2000 + Math.random() * 2000, 0.05, 'sine', 0.05, i * 0.06); break;
    case 'pour_stop': noise(o, 0.25, 0.1, 1200, 0.7, 0, 'lowpass', 300, true); break;
    case 'error': tone(o, 300, 0.15, 'sine', 0.12); tone(o, 260, 0.15, 'sine', 0.12, 0.13); break;
    case 'photo': noise(o, 0.02, 0.3, 3000, 1); tone(o, 1800, 0.02, 'square', 0.05, 0.02); break;
    case 'gull': { const n = ctx.createBiquadFilter(); n.type = 'bandpass'; n.frequency.value = 1100; n.Q.value = 3; n.connect(o); tone(n, 900 * r, 0.3, 'sawtooth', 0.1, 0, 700); break; }
    case 'bird': for (let i = 0; i < 2 + Math.floor(Math.random() * 3); i++) tone(o, (3000 + Math.random() * 600) * r, 0.06, 'sine', 0.05, i * 0.09, 5000); break;
    case 'hopper': tone(o, 1800 * r, 0.02, 'square', 0.04); noise(o, 0.05, 0.1, 2500, 2, 0.02); break;
    case 'whoosh': noise(o, 0.5, 0.15, 300, 0.8, 0, 'bandpass', 2500); break;
    // a tiny toy farmer coughing in the smoke: two quick barks, a big one with a rattle, then a squeaky wheeze back in
    case 'hack': {
      const p = 640 * r;
      toyCough(o, 0, 0.8, p); toyCough(o, 0.24, 0.7, p * 1.06);
      toyCough(o, 0.62, 1, p * 0.94, 3);
      wheeze(o, 1.12, 0.5, r);
      break;
    }
    // the engine lets go: a deep bang, a metal clatter and a gasp of steam
    case 'blowout': tone(o, 90, 0.5, 'sine', 0.5, 0, 35); noise(o, 0.35, 0.45, 500, 0.7, 0, 'lowpass', 120);
      for (let i = 0; i < 5; i++) tone(o, 900 + i * 330, 0.07, 'triangle', 0.06, 0.12 + i * 0.07, 500);
      noise(o, 0.8, 0.12, 3800, 0.6, 0.15, 'highpass'); break;
    case 'cough': for (let i = 0; i < 3; i++) noise(o, 0.12, 0.25, 200 + i * 60, 0.8, i * 0.22, 'lowpass'); break;
    case 'backfire': noise(o, 0.04, 0.5, 600, 0.5, 0, 'lowpass'); tone(o, 70, 0.08, 'sine', 0.3); break;
    case 'pop': tone(o, 600 * r, 0.06, 'sine', 0.12, 0, 1200); break;
    case 'owl': tone(o, 400, 0.25, 'sine', 0.06, 0, 380); tone(o, 400, 0.4, 'sine', 0.06, 0.35, 360); break;
    case 'cow': { const n = ctx.createBiquadFilter(); n.type = 'bandpass'; n.frequency.value = 500; n.Q.value = 2; n.connect(o); tone(n, 110, 0.9, 'sawtooth', 0.12, 0, 95, 0.12); break; }
    case 'full': tone(o, 660, 0.08, 'triangle', 0.12); tone(o, 990, 0.14, 'triangle', 0.12, 0.08); break;
  }
}

function fanfare(o: AudioNode) {
  if (!ctx) return;
  duckMusic(2);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200; lp.connect(o);
  const notes = [523, 659, 784, 1047];
  notes.forEach((f, i) => {
    const d = i === 3 ? 0.9 : 0.22;
    tone(lp, f, d, 'sawtooth', 0.09, i * 0.18, 0, 0.02);
    tone(lp, f * 1.005, d, 'sawtooth', 0.05, i * 0.18, 0, 0.02);
    noise(o, 0.08, 0.08, 2500, 0.7, i * 0.18, 'highpass');
  });
}

/** One cough, voiced like a tiny toy: a burst of breath through the throat, then the voice catching on it.
 *  Both run through three vowel formants ("uh"), pitched up about 1.6× for a little character.
 *  `rattle` > 1 adds that many quick aftershocks (the "hu-hu-hu" of a big cough). */
function toyCough(dest: AudioNode, when: number, vol: number, pitch: number, rattle = 1) {
  if (!ctx) return;
  const c = ctx, t0 = c.currentTime + when;
  const mix = c.createGain(); mix.gain.value = 0.5; mix.connect(dest);
  const ins: AudioNode[] = [];
  for (const [f, q, g] of [[1050, 5, 1], [1950, 7, 0.55], [3800, 8, 0.25]]) {
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f * (0.97 + Math.random() * 0.06); bp.Q.value = q;
    const bg = c.createGain(); bg.gain.value = g * 2.2;
    bp.connect(bg); bg.connect(mix); ins.push(bp);
  }
  for (let k = 0; k < rattle; k++) {
    const t = t0 + k * 0.15, kv = vol * (k === 0 ? 1 : 0.6 - k * 0.1), len = k === 0 ? 0.2 : 0.13;
    // the burst: breath forced out past the closed throat — sharp start, quick fall
    const n = noiseLoop(); if (!n) return;
    const ng = c.createGain(); ng.gain.setValueAtTime(0.0001, t); ng.gain.linearRampToValueAtTime(0.22 * kv, t + 0.012); ng.gain.setTargetAtTime(0.0001, t + 0.03, len * 0.35);
    n.connect(ng); for (const i of ins) ng.connect(i);
    n.start(t, Math.random()); n.stop(t + len * 2);
    // the voice catching: a buzzy squeak that drops in pitch as the breath runs out
    const v = c.createOscillator(); v.type = 'sawtooth';
    v.frequency.setValueAtTime(pitch * (k === 0 ? 1.12 : 1), t + 0.01); v.frequency.exponentialRampToValueAtTime(pitch * 0.72, t + len + 0.02);
    const vg = c.createGain(); vg.gain.setValueAtTime(0.0001, t + 0.01); vg.gain.linearRampToValueAtTime(0.2 * kv, t + 0.035); vg.gain.setTargetAtTime(0.0001, t + 0.07, len * 0.3);
    v.connect(vg); for (const i of ins) vg.connect(i);
    v.start(t); v.stop(t + len * 2);
    // the little click of the throat letting go
    noise(dest, 0.015, 0.025 * kv, 2600, 1.2, t - c.currentTime, 'highpass');
  }
}

/** Gasping back in after a coughing fit: a thin, squeaky, rising whistle of breath. */
function wheeze(dest: AudioNode, when: number, vol: number, r: number) {
  if (!ctx) return;
  noise(dest, 0.42, 0.1 * vol, 2600 * r, 9, when, 'bandpass', 4200 * r);
  tone(dest, 1500 * r, 0.4, 'sine', 0.05 * vol, when + 0.03, 2300 * r, 0.12);
  tone(dest, 3000 * r, 0.3, 'sine', 0.015 * vol, when + 0.08, 4400 * r, 0.1);
}
