// Ambience (§24.4): wind bed always; birdsong by day; crickets and the odd owl at night.
import { bus, ctx, noiseLoop, out, tone } from './core';
import { sfx } from './sfx';

let wind: GainNode | null = null, crickets: GainNode | null = null;
let nextBird = 0, nextOwl = 0, nextCow = 0;

function start() {
  const c = ctx!;
  // wind: pink noise → lowpass 500 Hz, slow swell
  const src = noiseLoop(true)!, lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
  wind = c.createGain(); wind.gain.value = 0.0001;
  const swell = c.createOscillator(); swell.frequency.value = 0.07;
  const sg = c.createGain(); sg.gain.value = 0.12;
  const base = c.createGain(); base.gain.value = 0.25;
  swell.connect(sg); sg.connect(base.gain);
  src.connect(lp); lp.connect(base); base.connect(wind); wind.connect(bus.ambience);
  src.start(); swell.start();
  // crickets: two pulsing 4.2 kHz voices
  crickets = c.createGain(); crickets.gain.value = 0.0001; crickets.connect(bus.ambience);
  for (const [f, rate] of [[4200, 12], [4350, 13.5]]) {
    const o = c.createOscillator(); o.frequency.value = f;
    const am = c.createGain(); am.gain.value = 0;
    const lfo = c.createOscillator(); lfo.type = 'square'; lfo.frequency.value = rate;
    const d = c.createGain(); d.gain.value = 0.02;
    lfo.connect(d); d.connect(am.gain); o.connect(am); am.connect(crickets);
    o.start(); lfo.start();
  }
}

/** minute: time of day; active: the farm screen is showing. */
export function updateAmbience(minute: number, active: boolean) {
  if (!ctx) return;
  if (!wind) start();
  const t = ctx.currentTime;
  const night = minute < 330 || minute > 1200;
  const day = minute > 360 && minute < 1140;
  wind!.gain.setTargetAtTime(active ? (night ? 0.5 : 0.8) : 0.0001, t, 1.5);
  crickets!.gain.setTargetAtTime(active && night ? 1 : 0.0001, t, 2);
  if (!active) return;
  if (day && t > nextBird) { nextBird = t + 2 + Math.random() * 4; sfx('bird', { gain: 0.35 + Math.random() * 0.3, pan: Math.random() * 1.6 - 0.8, gap: 1 }); }
  if (day && t > nextCow) { nextCow = t + 40 + Math.random() * 60; if (nextCow - t < 100 && Math.random() < 0.5) sfx('cow', { gain: 0.18, pan: Math.random() - 0.5, gap: 10 }); }
  if (night && t > nextOwl) {
    nextOwl = t + 18 + Math.random() * 30;
    const o = out(bus.ambience, { pan: Math.random() - 0.5 }, 1);
    if (o) { tone(o, 400, 0.25, 'sine', 0.12, 0, 380); tone(o, 400, 0.45, 'sine', 0.12, 0.38, 360); }
  }
}
