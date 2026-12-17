// Vehicle engines (§24.2), rebuilt in the manner of a truck-sim engine: not a buzzing oscillator but
// baked firing cycles. Each cylinder's combustion pulse rings the exhaust (a damped low resonance, an
// overtone and a breath of noise); a few engine cycles with small cylinder-to-cylinder differences are
// baked into looping buffers at a low and a high rpm, on load (sharper, grittier) and off load (softer).
// The voice crossfades the four loops by rpm and load, just as sample-based engines crossfade their
// recordings, and plays them faster as the revs rise. On top: a soft sub thump at the firing rate,
// turbo spool and whistle, a "pssh" when you lift off after boost, gear changes with a dip in the revs,
// an air-brake hiss when a big machine comes to a stop, a starter and a run-down. A looped implement
// layer (plough, seeder…) rides along. Max 4 audible engines, nearest first.
import { bus, ctx, noise, noiseLoop, settings, tone } from './core';
import { sfx } from './sfx';

export type Layer = 'plough' | 'cultivator' | 'seeder' | 'harvester' | 'pour' | null;

export interface EngineInput {
  id: number; model: string; size: number;
  /** signed ground speed (m/s) and the machine's top road speed */
  spd: number; max: number;
  /** accelerator effort 0..1 (the driver's pedal, or a hired driver's steady throttle) */
  push: number;
  /** braking against the motion */
  braking: boolean;
  /** a PTO-driven tool is running (seeder, mower, baler…): the engine holds working revs */
  working: boolean;
  /** a drawn tool (plough, cultivator) is in the soil: heavy pull while moving, nothing while standing */
  drag?: boolean;
  layer: Layer;
  gain: number; pan: number; running: boolean;
  /** the machine you are driving (chase camera): fuller, closer sound */
  mine?: boolean;
  /** hand driving's gearbox (sim/engine.ts): N revs freely, L screams at low speed; D and R use the virtual gearbox */
  gear?: 'D' | 'N' | 'R' | 'L';
  /** 0..1: the engine lugging a plough in D, close to blowing (sim/engine.ts) */
  strain?: number;
  /** the real engine of a hand-driven machine (sim/drivetrain.ts); without it (hired drivers) a virtual gearbox guesses from speed */
  eng?: SimEngine;
}
export interface SimEngine {
  /** revs: 0 idle … 1 rated (a little over on the governor, under 0 when lugging below idle) */ rpm: number;
  /** share of full torque in use 0..1 */ load: number;
  gear: number; range: 'D' | 'L' | 'R' | 'N';
  /** lugging 0..1 */ lug: number;
  /** a gear change going through */ shifting: boolean;
  /** an old crash box (clunks and grinds) / a combine's hydrostat (whines, no steps) */ old: boolean; hydro: boolean;
  /** a torque-converter automatic (the pickup): its changes are a soft shove, no clunk */ auto?: boolean;
}

/** How an engine is built: cylinders, firing offsets (fractions of a cycle), exhaust resonances, grit, revs. */
export interface Character { cyl: number; offsets: number[]; res: number; res2: number; grit: number; idle: number; rated: number; turbo: number }

export function characterOf(model: string, size: number): Character {
  const even = (n: number) => Array.from({ length: n }, (_, i) => i / n);
  if (model === 't_rusty') // an old two-cylinder thumper: uneven 180°/540° firing, low and loose
    return { cyl: 2, offsets: [0, 0.25], res: 74, res2: 190, grit: 0.32, idle: 600, rated: 1500, turbo: 0 };
  if (model.startsWith('ut_')) // the pickup's 2.8 L four-cylinder common-rail turbo diesel: a smaller, busier, higher-revving voice
    return { cyl: 4, offsets: even(4), res: 150, res2: 380, grit: 0.13, idle: 750, rated: 3400, turbo: 0.85 };
  const big = Math.min(1, Math.max(0, (size - 4) / 3));
  const six = size >= 5 || model.startsWith('h_') || model === 'npc_truck';
  return {
    cyl: six ? 6 : 4, offsets: even(six ? 6 : 4),
    res: 118 - big * 38, res2: 300 - big * 80, grit: 0.16 + big * 0.06,
    idle: 800 - big * 150, rated: 2200 - big * 300, turbo: model.startsWith('t_') || model.startsWith('h_') || model === 'npc_truck' ? 0.6 + big * 0.4 : 0,
  };
}

/**
 * Bake `cycles` engine cycles at `rpm` into a seamless loop (pulses that run past the end wrap round
 * to the start). A cycle is two crankshaft turns; each cylinder fires once in it. `rand` is any 0..1
 * source (seeded in tests).
 */
export function bakeCycle(sr: number, ch: Character, rpm: number, onLoad: boolean, rand: () => number = Math.random, cycles = 6): Float32Array {
  const cyc = 120 / rpm, n = Math.round(cyc * cycles * sr), d = new Float32Array(n);
  const bias = ch.offsets.map(() => (rand() - 0.5) * 0.24);              // each cylinder a little different
  const dec = onLoad ? 30 : 46, len = Math.min(Math.round(sr * 0.16), n);
  const w1 = 2 * Math.PI * ch.res / sr, w2 = 2 * Math.PI * ch.res2 / sr;
  for (let c = 0; c < cycles; c++) {
    ch.offsets.forEach((off, k) => {
      const jitter = (rand() - 0.5) * 0.02 / ch.cyl;
      const t0 = Math.round((c + off + jitter) * cyc * sr);
      const a = (1 + bias[k] + (rand() - 0.5) * 0.1) * (onLoad ? 1 : 0.8);
      const ph = rand() * 0.6;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const att = 1 - Math.exp(-t * 700);                               // no click at the start
        const s = Math.sin(w1 * i + ph) * Math.exp(-t * dec)
          + (onLoad ? 0.5 : 0.3) * Math.sin(w2 * i + 1 + ph) * Math.exp(-t * dec * 2.1)
          + ch.grit * (onLoad ? 1.3 : 0.6) * (rand() * 2 - 1) * Math.exp(-t * 120);
        d[(t0 + i) % n] += a * att * s;
      }
    });
  }
  // warm it: two passes of a one-pole low-pass, run round the loop twice so the seam settles; then no DC
  const cut = onLoad ? 2200 : 1300, k = 1 - Math.exp(-2 * Math.PI * cut / sr);
  for (let pass = 0; pass < 2; pass++) {
    let y = 0;
    for (let r = 0; r < 2; r++) for (let i = 0; i < n; i++) { y += (d[i] - y) * k; if (r) d[i] = y; }
  }
  let mean = 0; for (let i = 0; i < n; i++) mean += d[i]; mean /= n;
  let peak = 1e-6; for (let i = 0; i < n; i++) { d[i] -= mean; peak = Math.max(peak, Math.abs(d[i])); }
  for (let i = 0; i < n; i++) d[i] *= 0.9 / peak;
  return d;
}

/** The four loops of an engine (low / high rpm × on / off load), baked once per model. */
interface Bank { lowOn: AudioBuffer; lowOff: AudioBuffer; highOn: AudioBuffer; highOff: AudioBuffer; lowRpm: number; highRpm: number }
const banks = new Map<string, Bank>();
function bankOf(model: string, ch: Character): Bank {
  const hit = banks.get(model);
  if (hit) return hit;
  const c = ctx!, sr = c.sampleRate;
  const lowRpm = ch.idle * 1.05, highRpm = ch.idle + (ch.rated - ch.idle) * 0.75;
  const buf = (rpm: number, on: boolean) => { const d = bakeCycle(sr, ch, rpm, on); const b = c.createBuffer(1, d.length, sr); b.getChannelData(0).set(d); return b; };
  const b = { lowOn: buf(lowRpm, true), lowOff: buf(lowRpm, false), highOn: buf(highRpm, true), highOff: buf(highRpm, false), lowRpm, highRpm };
  banks.set(model, b);
  return b;
}

const warm = (() => {
  const n = 1024, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(x * 1.3) / Math.tanh(1.3); }
  return c;
})();
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

class Voice {
  private ch: Character; private bank: Bank;
  private src: AudioBufferSourceNode[] = []; private mix: GainNode[] = [];
  private lp: BiquadFilterNode; private body: BiquadFilterNode; private vol: GainNode; private pan: StereoPannerNode | GainNode;
  /** the machine's tools (plough, seeder, header, grain) sound on the Effects bus, not the Engines one */
  private toolPan: StereoPannerNode | GainNode;
  private sub: OscillatorNode; private subG: GainNode;
  private whistle: OscillatorNode | null = null; private whistleN: AudioBufferSourceNode | null = null;
  private whistleF: BiquadFilterNode | null = null; private whistleG: GainNode | null = null;
  private layerSrc: AudioBufferSourceNode | null = null; private layerF: BiquadFilterNode | null = null;
  private layerG: GainNode | null = null; private layerAM: OscillatorNode | null = null;
  private layer: Layer = null;
  // engine state: rpm 0 = idle, 1 = rated (below 0 while cranking), load 0..1, turbo boost 0..1
  private pull = 0;
  private soil: { g: GainNode; stop: () => void; kind: Layer } | null = null; private nextCrumb = 0; private nextStone = 0;
  private rpm = -0.85; private load = 0.3; private boost = 0; private gear = 0; private shiftUntil = 0; private dipFrom = 0;
  private lastT = 0; private lastPush = 0; private lastBlow = 0; private born: number; private peakSpd = 0; private nextBackfire = 0; private nextKnock = 0;
  /** the last gear the real engine was in ("D2"), to hear it change; and the gear whine (made the first time it's needed) */
  private lastKey = ''; private whine: OscillatorNode | null = null; private whineG: GainNode | null = null; private nextPop = 0;
  dead = false;

  constructor(private model: string, size: number) {
    const c = ctx!, t = c.currentTime;
    this.ch = characterOf(model, size); this.bank = bankOf(model, this.ch);
    this.born = t; this.lastT = t;
    this.vol = c.createGain(); this.vol.gain.value = 0.0001;
    this.pan = c.createStereoPanner ? c.createStereoPanner() : c.createGain();
    this.toolPan = c.createStereoPanner ? c.createStereoPanner() : c.createGain();
    const toolOut = c.createGain(); toolOut.gain.value = 0.2; this.toolPan.connect(toolOut); toolOut.connect(bus.sfx);
    this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 900; this.lp.Q.value = 0.5;
    this.body = c.createBiquadFilter(); this.body.type = 'lowshelf'; this.body.frequency.value = 140; this.body.gain.value = 0;
    const ws = c.createWaveShaper(); ws.curve = warm;
    const sum = c.createGain(); sum.gain.value = 0.8;
    for (const b of [this.bank.lowOn, this.bank.lowOff, this.bank.highOn, this.bank.highOff]) {
      const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.playbackRate.value = 0.2;
      const g = c.createGain(); g.gain.value = 0;
      s.connect(g); g.connect(sum); s.start(t, Math.random() * b.duration);
      this.src.push(s); this.mix.push(g);
    }
    // a soft sine at the firing rate: the chest-thump you feel more than hear
    this.sub = c.createOscillator(); this.sub.type = 'sine'; this.sub.frequency.value = 10;
    this.subG = c.createGain(); this.subG.gain.value = 0;
    this.sub.connect(this.subG); this.subG.connect(sum); this.sub.start(t);
    sum.connect(this.body); this.body.connect(this.lp); this.lp.connect(ws); ws.connect(this.vol); this.vol.connect(this.pan); this.pan.connect(bus.engines);
    if (this.ch.turbo) {
      // turbo: a faint sine whistle and a narrow band of air, both rising with boost
      this.whistle = c.createOscillator(); this.whistle.type = 'sine'; this.whistle.frequency.value = 2200;
      this.whistleN = noiseLoop(); this.whistleF = c.createBiquadFilter(); this.whistleF.type = 'bandpass'; this.whistleF.Q.value = 9; this.whistleF.frequency.value = 2400;
      this.whistleG = c.createGain(); this.whistleG.gain.value = 0;
      const wg = c.createGain(); wg.gain.value = 0.25;
      this.whistle.connect(wg); wg.connect(this.whistleG);
      this.whistleN?.connect(this.whistleF); this.whistleF.connect(this.whistleG);
      this.whistleG.connect(this.pan);
      this.whistle.start(t); this.whistleN?.start(t);
    }
    // starter motor: a few quick turns before it catches
    for (let i = 0; i < 4; i++) noise(this.pan, 0.09, 0.07, 340, 1.2, i * 0.11, 'bandpass');
    if (model === 't_rusty') this.nextBackfire = t + 20 + Math.random() * 30;
  }

  update(e: EngineInput) {
    const c = ctx!, t = c.currentTime, dt = clamp(t - this.lastT, 0.001, 0.1);
    this.lastT = t;
    const age = t - this.born, ch = this.ch;
    const E = e.eng;
    const box = E ? E.range : e.gear ?? 'D';
    let target: number, loadT: number, lug: number;
    if (E) {
      // ---- the real engine (sim/drivetrain.ts): its revs, its load; a clunk on every gear change
      target = E.rpm;
      loadT = Math.max(0.04, E.load);
      if (E.shifting) loadT = Math.min(loadT, 0.15);                     // the drive half let go for the change
      const key = E.range + E.gear;
      if (this.lastKey && key !== this.lastKey && age > 1.3) this.clunk(E, e, key[0] !== this.lastKey[0]);
      this.lastKey = key;
      lug = clamp(Math.max(e.strain ?? 0, (E.lug - 0.15) / 0.85 * 0.75), 0, 1); // (eased: ignore its tail)
      this.pull = 0;
      this.gearWhine(E, e, t);
      // over-run on the old engine: off the gas in gear at speed, it pops and burbles down the exhaust
      if (E.old && E.load < 0.05 && E.rpm > 0.45 && Math.abs(e.spd) > 1.5 && t > this.nextPop) {
        this.nextPop = t + 0.08 + Math.random() * 0.35;
        if (Math.random() < 0.55) noise(this.pan, 0.035, e.gain * (e.mine ? 0.05 : 0.025) * (0.5 + Math.random()), 180 + Math.random() * 260, 1.2, 0, 'lowpass');
      }
    } else {
      // ---- virtual gearbox (hired drivers): the revs climb through each gear and drop on the change
      if (box === 'N' || box === 'L') {
        // N: nothing on the wheels, the pedal revs it freely · L: one low gear, high revs at a walking pace
        this.gear = 0;
        target = box === 'N' ? 0.04 + 0.96 * e.push : clamp(Math.abs(e.spd) / Math.max(1, e.max * 0.7), 0, 1.1) * 0.8 + e.push * 0.2;
      } else {
        const sf = clamp(Math.abs(e.spd) / Math.max(1, e.max), 0, 1.15), G = 5, gf = sf * G;
        if (gf > this.gear + 0.98 && this.gear < G - 1 && e.push > 0.05) this.shift(t, 1);
        else if (gf < this.gear - 0.2 && this.gear > 0) this.shift(t, -1);
        const within = clamp(gf - this.gear, 0, 1.1);
        target = this.gear === 0 ? within * 0.75 + e.push * 0.3 : 0.25 + 0.68 * within;
      }
      if (e.push < 0.05) target *= 0.82;                                   // coasting: the revs sag
      if (e.working) target = Math.max(target, 0.62);                      // PTO speed while working
      loadT = box === 'N' ? 0.04 + 0.12 * e.push : e.working ? 0.85 : e.push > 0.05 ? 0.3 + 0.7 * e.push : 0.04;
      // a plough dragging through soil: the engine lugs — full load, the revs sag a touch. Standing still it pulls nothing.
      const pull = e.drag ? clamp(Math.abs(e.spd) / 1.2, 0, 1) : 0;
      if (pull > 0) { loadT = Math.max(loadT, 0.4 + 0.2 * pull); target *= 1 - 0.04 * pull; }
      this.pull = pull;
      lug = clamp(e.strain ?? 0, 0, 1);
      if (lug > 0) target = Math.min(target, 0.34 - 0.2 * lug);            // too high a gear: the revs drag right down
      if (t < this.shiftUntil) { target = this.dipFrom * 0.72; loadT = 0.1; } // clutch in: revs fall, no load
    }
    // lugging: full load, and it knocks and stumbles
    if (lug > 0) {
      loadT = 1;
      if (t > this.nextKnock) {
        this.nextKnock = t + 0.1 + Math.random() * 0.3 * (1.2 - lug);
        tone(this.pan, 48 + Math.random() * 14, 0.09, 'sine', e.gain * 0.2 * (0.4 + lug), 0, 30);
        noise(this.pan, 0.06, e.gain * 0.1 * (0.4 + lug), 300 + Math.random() * 300, 1, 0, 'lowpass');
      }
    }
    if (age < 0.5) { target = -0.7 + age * 0.4; loadT = 0.2; }           // cranking
    else if (age < 1.3) { target = Math.max(target, 0.32 - (age - 0.5) * 0.3); loadT = 0.5; } // catches, flares, settles
    // (the real engine moves in 10 Hz steps: follow it briskly but smoothly)
    const up = E ? (target > this.rpm ? 11 : 8) : target > this.rpm ? (box === 'N' ? 7 : 4.2) : (box === 'N' ? 3.6 : 2.8);
    this.rpm += (target - this.rpm) * (1 - Math.exp(-dt * up));
    this.load += (loadT - this.load) * (1 - Math.exp(-dt * 7));
    // turbo spools slowly up, falls quickly away
    const bT = ch.turbo ? clamp(this.load * (0.25 + this.rpm), 0, 1) : 0;
    this.boost += (bT - this.boost) * (1 - Math.exp(-dt * (bT > this.boost ? 1.1 : 3.5)));
    // lifting off after boost: the turbo dumps its air
    if (ch.turbo && this.lastPush - e.push > 0.35 && this.boost > 0.4 && t - this.lastBlow > 1.5) { this.blowOff(e.gain); this.lastBlow = t; }
    this.lastPush = e.push;
    // ---- a big machine coming to rest lets out a hiss of air from its brakes
    this.peakSpd = Math.max(this.peakSpd, Math.abs(e.spd));
    if (Math.abs(e.spd) < 0.12 && this.peakSpd > 2) {
      if ((e.size >= 4.5 && !this.model.startsWith('ut_')) || this.model.startsWith('h_') || this.model === 'npc_truck') airHiss(this.pan, e.gain * (e.mine ? 1 : 0.7));
      this.peakSpd = 0;
    }
    // ---- feed the loops
    const rpmAbs = ch.idle + this.rpm * (ch.rated - ch.idle), b = this.bank;
    const xHigh = clamp((rpmAbs - b.lowRpm) / (b.highRpm - b.lowRpm), 0, 1);
    const eqHi = Math.sin(xHigh * Math.PI / 2), eqLo = Math.cos(xHigh * Math.PI / 2);
    const on = Math.sin(clamp(this.load, 0, 1) * Math.PI / 2), off = Math.cos(clamp(this.load, 0, 1) * Math.PI / 2);
    const rates = [rpmAbs / b.lowRpm, rpmAbs / b.lowRpm, rpmAbs / b.highRpm, rpmAbs / b.highRpm];
    const gains = [eqLo * on, eqLo * off, eqHi * on, eqHi * off];
    for (let i = 0; i < 4; i++) {
      this.src[i].playbackRate.setTargetAtTime(clamp(rates[i], 0.08, 3), t, 0.04);
      this.mix[i].gain.setTargetAtTime(gains[i], t, 0.06);
    }
    const fire = Math.max(4, rpmAbs / 60 * ch.cyl / 2);
    this.sub.frequency.setTargetAtTime(fire, t, 0.05);
    this.subG.gain.setTargetAtTime((e.mine ? 0.22 : 0.1) * (0.6 + 0.4 * this.load), t, 0.1);
    // distance softens the top; the load opens it
    const near = clamp(e.gain * 1.6, 0.25, 1);
    this.lp.frequency.setTargetAtTime((650 + 1500 * this.load + 900 * clamp(this.rpm, 0, 1)) * (0.4 + 0.6 * near), t, 0.08);
    // working hard, the note deepens: more body down low
    this.body.gain.setTargetAtTime((e.mine ? 5 : 2) + 4 * clamp(this.load, 0, 1) * clamp(1 - this.rpm, 0.3, 1), t, 0.2);
    // a lugging engine stumbles: the sound drops out in ragged little gaps
    const stumble = lug > 0 && Math.random() < 0.2 + lug * 0.35 ? 1 - lug * 0.6 : 1;
    const level = (0.5 + 0.28 * clamp(this.rpm, 0, 1) + 0.32 * this.load) * stumble;
    const fade = age < 0.3 ? age / 0.3 : 1;
    this.vol.gain.setTargetAtTime(Math.max(0.0001, e.gain * 0.4 * level * fade), t, lug > 0 ? 0.025 : 0.08);
    if ('pan' in this.pan) this.pan.pan.setTargetAtTime(clamp(e.pan, -0.8, 0.8), t, 0.1);
    if ('pan' in this.toolPan) this.toolPan.pan.setTargetAtTime(clamp(e.pan, -0.8, 0.8), t, 0.1);
    if (this.whistleG) {
      this.whistle!.frequency.setTargetAtTime(1900 + 2600 * this.boost, t, 0.15);
      this.whistleF!.frequency.setTargetAtTime(2100 + 2800 * this.boost, t, 0.15);
      this.whistleG.gain.setTargetAtTime(e.gain * ch.turbo * 0.045 * this.boost * this.boost * (e.mine ? 1 : 0.6), t, 0.12);
    }
    this.setLayer(e.layer, e.gain, e.spd);
    if (this.model === 't_rusty' && t > this.nextBackfire) {
      this.nextBackfire = t + 25 + Math.random() * 30;
      if (e.gain > 0.2 && e.push < 0.05 && this.rpm > 0.3) sfx('backfire', { gain: e.gain * 0.7, pan: e.pan });
    }
  }

  private shift(t: number, dir: 1 | -1) {
    this.gear += dir;
    if (dir > 0) { this.dipFrom = this.rpm; this.shiftUntil = t + 0.22; }
    else this.rpm = Math.min(1, this.rpm + 0.18);                         // downshift: the revs jump
  }

  /** A gear change heard: an old crash box clunks steel on steel (and grinds now and then under load);
   *  a powershift gives a soft hydraulic thunk and the hiss of its clutch packs; a range change thuds as it engages. */
  private clunk(E: SimEngine, e: EngineInput, range: boolean) {
    const g = e.gain * (e.mine ? 1 : 0.45);
    if (g < 0.03 || !ctx) return;
    if (E.hydro) { if (range) tone(this.pan, 62, 0.1, 'sine', g * 0.08, 0, 44); return; }
    // an automatic: a soft shove through the body, nothing to hear but the revs (4L going in clunks in the transfer case)
    if (E.auto) { tone(this.pan, 58, 0.09, 'sine', g * (range ? 0.08 : 0.025), 0, 40); return; }
    if (E.old) {
      tone(this.pan, 92 + Math.random() * 24, 0.1, 'triangle', g * 0.1, 0, 58);
      noise(this.pan, 0.05, g * 0.07, 1300 + Math.random() * 700, 2.2, 0.012, 'bandpass');
      if (!range && E.load > 0.6 && Math.random() < 0.35) noise(this.pan, 0.13, g * 0.045, 2700, 5, 0, 'bandpass', 1700);
    } else {
      tone(this.pan, 72, 0.07, 'sine', g * 0.08, 0, 46);
      noise(this.pan, 0.04, g * 0.035, 520, 1, 0, 'lowpass');
      noise(this.pan, 0.15, g * 0.014, 3800, 0.8, 0.02, 'highpass');
    }
    if (range) tone(this.pan, 54, 0.13, 'sine', g * 0.1, 0.02, 40);
  }

  /** Gears singing: the straight-cut low range and reverse whine with road speed; a combine's hydrostat hums with load. */
  private gearWhine(E: SimEngine, e: EngineInput, t: number) {
    const v = Math.abs(e.spd);
    const kind = E.hydro ? 1 : E.range === 'R' ? 2.4 : E.range === 'L' ? 1 : 0.3;
    const amt = e.gain * (e.mine ? 1 : 0.4) * clamp(v / 2, 0, 1) * (E.hydro ? 0.5 + 0.5 * E.load : 0.4 + 0.6 * E.load);
    if (!this.whine) {
      if (amt < 0.02) return;
      const c = ctx!;
      this.whine = c.createOscillator(); this.whine.type = 'triangle'; this.whine.frequency.value = 300;
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 0.8;
      this.whineG = c.createGain(); this.whineG.gain.value = 0;
      this.whine.connect(f); f.connect(this.whineG); this.whineG.connect(this.pan); this.whine.start(t);
    }
    const freq = E.hydro ? 420 + 90 * v + 260 * E.load : (E.range === 'R' ? 260 : 170) + v * (E.range === 'R' ? 230 : E.range === 'L' ? 150 : 60);
    this.whine.frequency.setTargetAtTime(freq, t, 0.08);
    this.whineG!.gain.setTargetAtTime(amt * 0.012 * kind, t, 0.12);
  }

  private blowOff(gain: number) {
    if (!ctx) return;
    noise(this.pan, 0.42, 0.1 * gain * this.boost, 2600, 0.8, 0, 'bandpass', 1100);
    noise(this.pan, 0.25, 0.05 * gain * this.boost, 5200, 0.7, 0.02, 'highpass');
  }

  /** Plough / cultivator in the soil: a rumble of turning earth, the hiss of steel through it, crumbling clods
   *  and the odd stone — all following the ground speed, silent when the machine stands. */
  private setSoil(l: Layer, gain: number, spd: number) {
    const c = ctx!, t = c.currentTime;
    const want = l === 'plough' || l === 'cultivator' ? l : null;
    if (this.soil && this.soil.kind !== want) { this.soil.stop(); this.soil = null; }
    if (!want) return;
    if (!this.soil) {
      const g = c.createGain(); g.gain.value = 0.0001; g.connect(this.toolPan);
      const rumble = noiseLoop(true)!, rf = c.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = want === 'plough' ? 240 : 320; rf.Q.value = 0.7;
      const rg = c.createGain(); rg.gain.value = want === 'plough' ? 1 : 0.6;
      const hiss = noiseLoop()!, hf = c.createBiquadFilter(); hf.type = 'bandpass'; hf.frequency.value = want === 'plough' ? 1000 : 1700; hf.Q.value = 0.9;
      const hg = c.createGain(); hg.gain.value = want === 'plough' ? 0.1 : 0.15;
      // slow uneven swell, like soil of changing weight
      const wob = c.createOscillator(); wob.frequency.value = 0.7; const wd = c.createGain(); wd.gain.value = 0.25; wob.connect(wd); wd.connect(rg.gain);
      rumble.connect(rf); rf.connect(rg); rg.connect(g); hiss.connect(hf); hf.connect(hg); hg.connect(g);
      rumble.start(t, Math.random()); hiss.start(t, Math.random()); wob.start(t);
      this.soil = { g, kind: want, stop: () => { g.gain.setTargetAtTime(0.0001, c.currentTime, 0.1); setTimeout(() => { try { rumble.stop(); hiss.stop(); wob.stop(); g.disconnect(); } catch { /* gone */ } }, 500); } };
    }
    const m = clamp(Math.abs(spd) / 2, 0, 1);                            // how hard it's being dragged
    this.soil.g.gain.setTargetAtTime(Math.max(0.0001, gain * 0.32 * m), t, 0.15);
    if (m < 0.05) return;
    // clods crumbling off the mouldboard / tines, faster with speed
    if (t > this.nextCrumb) {
      this.nextCrumb = t + (want === 'plough' ? 0.09 : 0.06) + Math.random() * 0.22 / (0.4 + m);
      noise(this.toolPan, 0.06 + Math.random() * 0.08, gain * m * (0.03 + Math.random() * 0.04), 380 + Math.random() * (want === 'plough' ? 500 : 1100), 0.8, 0, 'lowpass');
    }
    // now and then a stone rings off the steel
    if (t > this.nextStone) {
      this.nextStone = t + 1.2 + Math.random() * 5 / (0.3 + m);
      if (this.nextStone - t < 6 && Math.random() < 0.7) {
        const f = 1900 + Math.random() * 1400;
        tone(this.toolPan, f, 0.12, 'triangle', gain * 0.03 * m); tone(this.toolPan, f * 1.52, 0.08, 'sine', gain * 0.015 * m);
        noise(this.toolPan, 0.03, gain * 0.03 * m, 3500, 1, 0, 'highpass');
      }
    }
  }

  private setLayer(l: Layer, gain: number, spd = 0) {
    this.setSoil(l, gain, spd);
    if (l === 'plough' || l === 'cultivator') l = null;
    const c = ctx!, t = c.currentTime;
    if (l !== this.layer) {
      this.stopLayer();
      this.layer = l;
      if (l) {
        this.layerSrc = noiseLoop(l === 'pour');
        this.layerF = c.createBiquadFilter();
        this.layerG = c.createGain(); this.layerG.gain.value = 0.0001;
        const am = c.createGain(); am.gain.value = 0.6;
        this.layerAM = c.createOscillator();
        const amDepth = c.createGain(); amDepth.gain.value = 0.4;
        this.layerAM.connect(amDepth); amDepth.connect(am.gain);
        const [type, f, q, rate]: [BiquadFilterType, number, number, number] =
          l === 'seeder' ? ['highpass', 3000, 0.7, 25] : l === 'harvester' ? ['bandpass', 1800, 0.6, 3] : ['lowpass', 1500, 0.7, 7];
        this.layerF.type = type; this.layerF.frequency.value = f; this.layerF.Q.value = q;
        this.layerAM.frequency.value = rate;
        this.layerSrc!.connect(this.layerF); this.layerF.connect(am); am.connect(this.layerG); this.layerG.connect(this.toolPan);
        this.layerSrc!.start(); this.layerAM.start();
      }
    }
    if (this.layerG) this.layerG.gain.setTargetAtTime(Math.max(0.0001, gain * (this.layer === 'pour' ? 0.35 : 0.22)), t, 0.2);
  }
  private stopLayer() {
    const t = ctx!.currentTime;
    if (this.layerG) this.layerG.gain.setTargetAtTime(0.0001, t, 0.08);
    const s = this.layerSrc, a = this.layerAM;
    setTimeout(() => { try { s?.stop(); a?.stop(); } catch { /* already */ } }, 300);
    this.layerSrc = null; this.layerAM = null; this.layerG = null; this.layerF = null;
  }

  stop() {
    if (this.dead) return;
    this.dead = true;
    const c = ctx!, t = c.currentTime;
    // run-down: the revs fall away and the last few strokes thud out
    for (const s of this.src) { s.playbackRate.cancelScheduledValues(t); s.playbackRate.setValueAtTime(s.playbackRate.value, t); s.playbackRate.linearRampToValueAtTime(0.1, t + 0.8); }
    this.vol.gain.setTargetAtTime(0.0001, t + 0.25, 0.22);
    this.whistleG?.gain.setTargetAtTime(0, t, 0.3); this.whineG?.gain.setTargetAtTime(0, t, 0.1);
    this.stopLayer(); this.soil?.stop(); this.soil = null;
    setTimeout(() => {
      try { for (const s of this.src) s.stop(); this.sub.stop(); this.whistle?.stop(); this.whistleN?.stop(); this.whine?.stop(); this.pan.disconnect(); this.toolPan.disconnect(); } catch { /* ok */ }
    }, 1500);
  }
}

/** Air brakes letting go: a sharp "pssht" that tails off. */
function airHiss(dest: AudioNode, gain: number) {
  if (!ctx || gain < 0.03) return;
  noise(dest, 0.7, 0.14 * gain, 4200, 0.6, 0.05, 'highpass');
  noise(dest, 0.5, 0.08 * gain, 2200, 1.2, 0.05, 'bandpass', 900);
  tone(dest, 60, 0.06, 'sine', 0.05 * gain, 0);
}

const voices = new Map<number, Voice>();

/** Keep up to 4 engine loops for the nearest running, audible vehicles. */
export function updateEngines(list: EngineInput[]) {
  if (!ctx || settings.muted) { for (const v of voices.values()) v.stop(); voices.clear(); return; }
  const want = list.filter(e => e.running && e.gain > 0.02).sort((a, b) => (b.mine ? 9 : b.gain) - (a.mine ? 9 : a.gain)).slice(0, 4);
  const ids = new Set(want.map(e => e.id));
  for (const [id, v] of voices) if (!ids.has(id)) { v.stop(); voices.delete(id); }
  for (const e of want) {
    let v = voices.get(e.id);
    if (!v) { v = new Voice(e.model, e.size); voices.set(e.id, v); }
    v.update(e);
  }
}
export function stopEngines() { for (const v of voices.values()) v.stop(); voices.clear(); }
