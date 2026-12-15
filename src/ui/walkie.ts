// Walkie-talkie UI (net/voice.ts): a big 📻 button — hold it to talk, let go to stop (or hold V on a
// keyboard). Friends hear you on their phones with a radio chirp at the start and end; while someone talks
// a "📻 name" pill shows who. Shown while the farm is online. Each friend's audio plays through a hidden
// <audio> element; the chat sheet has the switch to mute the walkie-talkie.
import { bus, ctx, haptic, noise, noiseLoop, tone } from '../audio/core';
import { Voice } from '../net/voice';
import type { Transport } from '../net/transport';

const MUTE_KEY = 'ra.walkie.mute';
const h = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

/** The radio chirp: up at the start of a message, down at the end (with the squelch's "kshh"). */
function chirp(start: boolean) {
  if (!ctx) return;
  if (start) { tone(bus.sfx, 1400, 0.06, 'square', 0.05); tone(bus.sfx, 1900, 0.07, 'square', 0.05, 0.07); }
  else { tone(bus.sfx, 1600, 0.06, 'square', 0.045); tone(bus.sfx, 1100, 0.09, 'square', 0.045, 0.07); noise(bus.sfx, 0.22, 0.06, 2600, 0.7, 0.17); }
}

/** The mic through a radio: no bass or highs (300 Hz – 3 kHz), a honky middle, a little crunch, squashed
 *  flat — sounds like a walkie-talkie, and is less for the encoder to send. Null without the game's audio. */
function radioChain(mic: MediaStream): { stream: MediaStream; nodes: AudioNode[] } | null {
  const c = ctx;
  if (!c) return null;
  const src = c.createMediaStreamSource(mic);
  const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 380; hp.Q.value = 0.8;
  const hp2 = c.createBiquadFilter(); hp2.type = 'highpass'; hp2.frequency.value = 380; hp2.Q.value = 0.6;
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2900; lp.Q.value = 0.9;
  const lp2 = c.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 3100; lp2.Q.value = 0.6;
  const mid = c.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1700; mid.Q.value = 1.1; mid.gain.value = 7;
  const drive = c.createGain(); drive.gain.value = 2.6;
  const crunch = c.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) { const x = (i / (curve.length - 1)) * 2 - 1; curve[i] = Math.tanh(x * 2.2) / Math.tanh(2.2); }
  crunch.curve = curve; crunch.oversample = '2x';
  const squash = c.createDynamicsCompressor(); squash.threshold.value = -26; squash.ratio.value = 8; squash.attack.value = 0.003; squash.release.value = 0.12;
  const level = c.createGain(); level.gain.value = 0.8;
  const out = c.createMediaStreamDestination();
  const nodes: AudioNode[] = [src, hp, hp2, mid, drive, crunch, lp, lp2, squash, level];
  for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
  level.connect(out);
  return { stream: out.stream, nodes: [...nodes, out] };
}

export class Walkie {
  readonly btn = h('button', 'pttbtn') as HTMLButtonElement;
  private pill = h('div', 'talkpill');
  private audios = new Map<string, HTMLAudioElement>();
  private talkers = new Set<string>();
  readonly voice: Voice;
  private shown = false;
  /** the radio filter on our mic (rebuilt each time the mic opens) */
  private chain: AudioNode[] = [];
  /** soft static under a friend's voice while they talk */
  private hiss: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  muted = localStorage.getItem(MUTE_KEY) === '1';

  constructor(me: string, parent: HTMLElement, private toast: (t: string) => void, private onTalk: (user: string, on: boolean) => void) {
    this.voice = new Voice(me, {
      stream: (user, s) => this.setStream(user, s),
      talk: (user, on) => this.heard(user, on),
      shape: mic => {
        for (const n of this.chain) n.disconnect();
        const r = radioChain(mic);
        this.chain = r?.nodes ?? [];
        return r?.stream ?? null;
      },
      quiet: async () => {
        const c = ctx;
        if (!c || c.state !== 'running') return () => {};
        await c.suspend().catch(() => {});
        return () => { void c.resume().catch(() => {}); };
      },
    });
    this.btn.type = 'button';
    this.btn.innerHTML = '<i>📻</i><span>Hold to talk</span>';
    this.btn.setAttribute('aria-label', 'Walkie-talkie: hold to talk');
    this.btn.addEventListener('contextmenu', e => e.preventDefault());
    this.btn.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      try { this.btn.setPointerCapture(e.pointerId); } catch { /* fine */ }
      void this.down();
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) this.btn.addEventListener(ev, e => { e.stopPropagation(); this.up(); });
    this.btn.addEventListener('click', e => e.stopPropagation());
    window.addEventListener('keydown', e => {
      if (!this.shown || e.repeat || e.key.toLowerCase() !== 'v' || (e.target as HTMLElement)?.closest?.('input, textarea')) return;
      void this.down();
    });
    window.addEventListener('keyup', e => { if (e.key.toLowerCase() === 'v') this.up(); });
    window.addEventListener('blur', () => this.up());
    // phones only play a friend's audio after a tap on the page: any tap starts what's waiting
    window.addEventListener('pointerdown', () => { for (const a of this.audios.values()) if (a.paused) void a.play().catch(() => {}); }, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) { this.up(); this.voice.sleep(); } });
    this.btn.style.display = 'none';
    parent.append(this.btn, this.pill);
  }

  /** The farm's connection (null when it's offline): shows the button while there is one. */
  use(net: Transport | null) {
    this.voice.use(net);
    const on = !!net;
    if (on !== this.shown) { this.shown = on; this.btn.style.display = on ? '' : 'none'; if (!on) { this.up(); this.voice.sleep(); } }
  }
  setMuted(m: boolean) {
    this.muted = m;
    this.static(this.talkers.size > 0 && !m);
    localStorage.setItem(MUTE_KEY, m ? '1' : '0');
    for (const a of this.audios.values()) a.muted = m;
  }

  private async down() {
    if (this.voice.talking) return;
    this.btn.classList.add('on');
    this.btn.querySelector('span')!.textContent = 'Talking…';
    haptic(15);
    const ok = await this.voice.press();
    if (!ok) { this.btn.classList.remove('on'); this.btn.querySelector('span')!.textContent = 'Hold to talk'; if (this.voice.micError) this.toast(`🎙️ ${this.voice.micError}`); return; }
    if (!this.voice.talking) return;                       // let go while the mic was opening
    chirp(true);
    if (!this.voice.peers.length) this.toast('📻 Nobody’s on the walkie-talkie right now');
  }
  private up() {
    this.btn.classList.remove('on');
    this.btn.querySelector('span')!.textContent = 'Hold to talk';
    if (!this.voice.talking) return;
    this.voice.release();
    chirp(false);
  }
  private static(on: boolean) {
    const c = ctx;
    if (!on || !c) {
      const hs = this.hiss; this.hiss = null;
      if (hs && c) { hs.gain.gain.setTargetAtTime(0.0001, c.currentTime, 0.03); hs.src.stop(c.currentTime + 0.2); }
      return;
    }
    if (this.hiss) return;
    const src = noiseLoop(); if (!src) return;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 0.5;
    const gain = c.createGain(); gain.gain.value = 0.0001; gain.gain.setTargetAtTime(0.012, c.currentTime, 0.05);
    src.connect(bp); bp.connect(gain); gain.connect(bus.sfx);
    src.start();
    this.hiss = { src, gain };
  }
  private setStream(user: string, s: MediaStream | null) {
    let a = this.audios.get(user);
    if (!s) { if (a) { a.srcObject = null; a.remove(); this.audios.delete(user); } return; }
    if (!a) {
      a = h('audio') as HTMLAudioElement;
      a.autoplay = true; a.setAttribute('playsinline', ''); a.dataset.user = user;
      a.style.display = 'none';
      document.body.append(a);
      this.audios.set(user, a);
    }
    a.muted = this.muted;
    a.srcObject = s;
    void a.play().catch(() => {});
  }
  private heard(user: string, on: boolean) {
    if (on === this.talkers.has(user)) return;
    if (on) this.talkers.add(user); else this.talkers.delete(user);
    if (!this.muted) chirp(on);
    this.static(this.talkers.size > 0 && !this.muted);
    this.onTalk(user, on);
    const list = [...this.talkers];
    this.pill.textContent = list.length ? `📻 ${list.join(', ')}${this.muted ? ' (muted)' : ''}` : '';
    this.pill.classList.toggle('open', list.length > 0);
  }
}
