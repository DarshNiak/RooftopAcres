// Vehicle engine synth (§24.2): saw f0 + square sub → lowpass (by load) → soft clip,
// "chug" AM at f0/4, plus a looped implement layer. Max 4 audible loops, nearest first.
import { bus, ctx, noise, noiseLoop, settings } from './core';
import { sfx } from './sfx';

export type Layer = 'plough' | 'cultivator' | 'seeder' | 'harvester' | 'pour' | null;

export interface EngineInput {
  id: number; model: string; size: number; throttle: number; working: boolean; layer: Layer;
  gain: number; pan: number; running: boolean;
}

const curve = (() => {
  const n = 1024, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(x * 2.2); }
  return c;
})();

class Voice {
  private saw: OscillatorNode; private sub: OscillatorNode; private lp: BiquadFilterNode;
  private chug: GainNode; private lfo: OscillatorNode; private lfoGain: GainNode;
  private vol: GainNode; private pan: StereoPannerNode | GainNode;
  private layerSrc: AudioBufferSourceNode | null = null; private layerF: BiquadFilterNode | null = null;
  private layerG: GainNode | null = null; private layerAM: OscillatorNode | null = null;
  private layer: Layer = null;
  private idle: number; private wobble: OscillatorNode | null = null;
  private nextBackfire = 0;
  dead = false;

  constructor(private model: string, size: number) {
    const c = ctx!;
    const t = c.currentTime;
    this.idle = 48 - Math.min(1, Math.max(0, (size - 3.5) / 3.5)) * 16; // small 48 Hz … big 32 Hz
    this.saw = c.createOscillator(); this.saw.type = 'sawtooth';
    this.sub = c.createOscillator(); this.sub.type = 'square';
    const subG = c.createGain(); subG.gain.value = 0.5;
    this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 600; this.lp.Q.value = 0.8;
    const ws = c.createWaveShaper(); ws.curve = curve;
    this.chug = c.createGain(); this.chug.gain.value = 0.7;
    this.lfo = c.createOscillator(); this.lfo.type = 'sine';
    this.lfoGain = c.createGain(); this.lfoGain.gain.value = 0.3;
    this.lfo.connect(this.lfoGain); this.lfoGain.connect(this.chug.gain);
    this.vol = c.createGain(); this.vol.gain.value = 0.0001;
    this.pan = c.createStereoPanner ? c.createStereoPanner() : c.createGain();
    this.saw.connect(this.lp); this.sub.connect(subG); subG.connect(this.lp);
    this.lp.connect(ws); ws.connect(this.chug); this.chug.connect(this.vol); this.vol.connect(this.pan); this.pan.connect(bus.engines);
    // cranking: three noise bursts while f0 rises (Old Rusty coughs)
    for (let i = 0; i < 3; i++) noise(this.pan, 0.12, 0.18, 260 + i * 40, 0.8, i * 0.18, 'lowpass');
    this.saw.frequency.setValueAtTime(12, t); this.saw.frequency.linearRampToValueAtTime(this.idle, t + 0.6);
    this.sub.frequency.setValueAtTime(6, t); this.sub.frequency.linearRampToValueAtTime(this.idle / 2, t + 0.6);
    this.lfo.frequency.value = this.idle / 4;
    if (model === 't_rusty') {
      // Old Rusty: ±3% pitch wobble at 2 Hz
      this.wobble = c.createOscillator(); this.wobble.frequency.value = 2;
      const wg = c.createGain(); wg.gain.value = this.idle * 0.03;
      this.wobble.connect(wg); wg.connect(this.saw.frequency); this.wobble.start();
      this.nextBackfire = t + 6 + Math.random() * 20;
    }
    this.saw.start(); this.sub.start(); this.lfo.start();
  }

  update(e: EngineInput) {
    const c = ctx!, t = c.currentTime;
    const f0 = (this.idle + this.idle * 1.4 * e.throttle) * (e.working ? 0.96 : 1);
    this.saw.frequency.setTargetAtTime(f0, t, 0.25);
    this.sub.frequency.setTargetAtTime(f0 / 2, t, 0.25);
    this.lfo.frequency.setTargetAtTime(f0 / 4, t, 0.25);
    this.lp.frequency.setTargetAtTime(600 + 1600 * e.throttle + (e.working ? 200 : 0), t, 0.2);
    this.vol.gain.setTargetAtTime(Math.max(0.0001, e.gain * 0.22), t, 0.15);
    if ('pan' in this.pan) this.pan.pan.setTargetAtTime(Math.max(-0.8, Math.min(0.8, e.pan)), t, 0.1);
    this.setLayer(e.layer, e.gain);
    if (this.model === 't_rusty' && t > this.nextBackfire) {
      this.nextBackfire = t + 15 + Math.random() * 10;
      if (e.gain > 0.2) sfx('backfire', { gain: e.gain, pan: e.pan });
    }
  }

  private setLayer(l: Layer, gain: number) {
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
          l === 'plough' ? ['bandpass', 300, 1, 6] : l === 'cultivator' ? ['bandpass', 1200, 2, 9]
          : l === 'seeder' ? ['highpass', 3000, 0.7, 25] : l === 'harvester' ? ['bandpass', 1800, 0.6, 3] : ['lowpass', 1500, 0.7, 7];
        this.layerF.type = type; this.layerF.frequency.value = f; this.layerF.Q.value = q;
        this.layerAM.frequency.value = rate;
        this.layerSrc!.connect(this.layerF); this.layerF.connect(am); am.connect(this.layerG); this.layerG.connect(this.pan);
        this.layerSrc!.start(); this.layerAM.start();
      }
    }
    if (this.layerG) this.layerG.gain.setTargetAtTime(Math.max(0.0001, gain * (this.layer === 'pour' ? 0.35 : 0.25)), t, 0.2);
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
    this.saw.frequency.linearRampToValueAtTime(8, t + 0.6);
    this.sub.frequency.linearRampToValueAtTime(4, t + 0.6);
    this.vol.gain.setTargetAtTime(0.0001, t, 0.2);
    this.stopLayer();
    setTimeout(() => { try { this.saw.stop(); this.sub.stop(); this.lfo.stop(); this.wobble?.stop(); this.pan.disconnect(); } catch { /* ok */ } }, 900);
  }
}

const voices = new Map<number, Voice>();

/** Keep up to 4 engine loops for the nearest running, audible vehicles. */
export function updateEngines(list: EngineInput[]) {
  if (!ctx || settings.muted) { for (const v of voices.values()) v.stop(); voices.clear(); return; }
  const want = list.filter(e => e.running && e.gain > 0.02).sort((a, b) => b.gain - a.gain).slice(0, 4);
  const ids = new Set(want.map(e => e.id));
  for (const [id, v] of voices) if (!ids.has(id)) { v.stop(); voices.delete(id); }
  for (const e of want) {
    let v = voices.get(e.id);
    if (!v) { v = new Voice(e.model, e.size); voices.set(e.id, v); }
    v.update(e);
  }
}
export function stopEngines() { for (const v of voices.values()) v.stop(); voices.clear(); }
