// Walkie-talkie (push to talk) between the phones on one farm. Each pair of phones gets its own WebRTC
// audio link, set up over the farm's own messages (any transport: Trystero between devices, BroadcastChannel
// between tabs with ?local), so it works and is tested the same way. Nothing is sent while nobody holds the
// button: the link carries the mic only while it's held (no renegotiation: the sender's track is swapped).
// Not part of the farm's state; the farm's lockstep (session.ts) never sees these messages.
import type { PeerId, Transport } from './transport';

/** Same STUN servers as the farm's own connection (transport.ts). */
const ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:global.stun.twilio.com:3478' }];
/** Walkie-talkie quality: narrowband Opus (up to 4 kHz, like a radio) at about this many bits a second… */
export const VOICE_BPS = 12_000;
/** …in 60 ms packets (a third as many packets as the usual 20 ms), and nothing sent in the pauses (DTX). */
export const VOICE_PTIME = 60;

/** Ask the other side (it reads our description) to send us walkie-talkie quality: narrowband, low rate,
 *  long packets, mono, quiet pauses left out; loss covered by in-band FEC. */
export function radioSdp(sdp: string): string {
  const pt = /a=rtpmap:(\d+) opus\/48000/i.exec(sdp)?.[1];
  if (!pt) return sdp;
  const want: Record<string, string> = { maxaveragebitrate: String(VOICE_BPS), maxplaybackrate: '8000', 'sprop-maxcapturerate': '8000', stereo: '0', 'sprop-stereo': '0', usedtx: '1', useinbandfec: '1' };
  const fmtp = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
  const m = fmtp.exec(sdp);
  const have = new Map((m?.[1] ?? '').split(';').filter(Boolean).map(kv => kv.split('=') as [string, string]));
  for (const [k, v] of Object.entries(want)) have.set(k, v);
  const line = `a=fmtp:${pt} ${[...have].map(([k, v]) => `${k}=${v}`).join(';')}`;
  let out = m ? sdp.replace(fmtp, line) : sdp.replace(new RegExp(`(a=rtpmap:${pt} [^\\r\\n]*\\r?\\n)`), `$1${line}\r\n`);
  out = out.replace(/a=(max)?ptime:\d+\r?\n/g, '');
  out = out.replace(new RegExp(`(a=fmtp:${pt} [^\\r\\n]*\\r?\\n)`), `$1a=ptime:${VOICE_PTIME}\r\na=maxptime:${VOICE_PTIME}\r\n`);
  return out;
}

/** Longest single press (s): a stuck finger (or a button under a pocket) doesn't keep talking. */
export const TALK_MAX_S = 45;
/** The mic is let go after this long without talking (ms): the phone's "mic in use" light goes off. */
export const MIC_IDLE_MS = 90_000;

type Vc =
  | { k: 'vc'; t: 'hi'; user: string; sid: string; re?: boolean }
  | { k: 'vc'; t: 'sdp'; sid: string; to: string; d: RTCSessionDescriptionInit }
  | { k: 'vc'; t: 'ice'; sid: string; to: string; c: RTCIceCandidateInit }
  | { k: 'vc'; t: 'talk'; on: boolean };

export interface VoiceHooks {
  /** A friend's audio arrived (or went: null). */
  stream(user: string, s: MediaStream | null): void;
  /** A friend pressed / let go of their button. */
  talk(user: string, on: boolean): void;
  /** Make the mic sound like a walkie-talkie (the stream to send instead), or null to send it as it is. */
  shape?(mic: MediaStream): MediaStream | null;
  /** Pause the game's own sound (a phone whose audio is busy won't start the mic); returns "carry on". */
  quiet?(): Promise<() => void>;
}

/** iPhone (Safari 16.4+): the page's audio session. The game plays as `playback` (so the silent switch
 *  doesn't mute it: audio/core.ts), which can't record — switch to `play-and-record` while the mic is open. */
function audioSession(type: 'playback' | 'play-and-record') {
  try { const a = (navigator as any).audioSession; if (a && a.type !== type) a.type = type; } catch { /* not supported */ }
}
const blocked = (e: Error) => e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
/** What to tell the farmer when the mic won't start. */
export function micTrouble(e: Error): string {
  const n = e?.name ?? '';
  if (blocked(e)) return 'Microphone blocked — allow it for this site (iPhone: Settings › Apps › Safari › Microphone, or aA › Website Settings)';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No microphone found';
  if (n === 'NotReadableError') return 'The microphone is busy — another app or a call is using it';
  return `The microphone didn’t start (${n || 'error'}${e?.message ? ': ' + e.message.slice(0, 80) : ''})`;
}

interface Link { user: string; sid: string; pc: RTCPeerConnection; tx: RTCRtpTransceiver | null; queued: RTCIceCandidateInit[] }

const radio = (d: RTCSessionDescription): RTCSessionDescriptionInit => ({ type: d.type, sdp: radioSdp(d.sdp) });
const rid = () => Math.random().toString(36).slice(2, 10);

export class Voice {
  private links = new Map<PeerId, Link>();
  private net: Transport | null = null;
  private sid = rid();
  private mic: MediaStream | null = null;
  /** What goes out: the mic through the radio filter (or the mic itself). */
  private out: MediaStreamTrack | null = null;
  private micAsk: Promise<MediaStream | null> | null = null;
  private idleTimer = 0;
  private maxTimer = 0;
  talking = false;
  /** Why the mic couldn't be used (shown once), or null. */
  micError: string | null = null;

  constructor(private me: string, private hooks: VoiceHooks) {}

  /** Use this farm connection (null: offline). Cheap to call every frame. */
  use(net: Transport | null) {
    if (net === this.net) return;
    this.closeLinks();
    this.net = net;
    this.sid = rid();
    if (!net) return;
    const mine = net;
    net.onMessage((m: Vc, from) => { if (this.net === mine && m?.k === 'vc') void this.onMessage(m, from); });
    net.onPeer(() => { if (this.net === mine) this.say({ k: 'vc', t: 'hi', user: this.me, sid: this.sid }); }, id => { if (this.net === mine) this.drop(id); });
    this.say({ k: 'vc', t: 'hi', user: this.me, sid: this.sid });
  }
  get peers(): string[] { return [...this.links.values()].map(l => l.user); }

  /** Press: open the mic (asks the first time) and send it to everyone. False if there's no mic. */
  async press(): Promise<boolean> {
    if (this.talking) return true;
    this.talking = true;
    const mic = await this.openMic();
    if (!mic || !this.talking) { this.talking = false; return !!mic; }
    clearTimeout(this.idleTimer);
    const track = this.out ?? mic.getAudioTracks()[0];
    mic.getAudioTracks()[0].enabled = true;
    for (const l of this.links.values()) this.sendOn(l, track);
    this.say({ k: 'vc', t: 'talk', on: true });
    clearTimeout(this.maxTimer);
    this.maxTimer = window.setTimeout(() => this.release(), TALK_MAX_S * 1000);
    return true;
  }
  /** Let go: nothing more is sent. */
  release() {
    if (!this.talking) return;
    this.talking = false;
    clearTimeout(this.maxTimer);
    for (const l of this.links.values()) void l.tx?.sender.replaceTrack(null).catch(() => {});
    const t = this.mic?.getAudioTracks()[0];
    if (t) t.enabled = false;
    this.say({ k: 'vc', t: 'talk', on: false });
    clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => this.closeMic(), MIC_IDLE_MS);
  }
  /** The app went to the background, or the farm went offline: stop talking and let go of the mic. */
  sleep() { this.release(); this.closeMic(); }
  close() { this.sleep(); this.closeLinks(); this.net = null; }

  /** For tests: audio received from each friend so far. */
  async stats(): Promise<Record<string, { bytes: number; packets: number; energy: number }>> {
    const out: Record<string, { bytes: number; packets: number; energy: number }> = {};
    for (const l of this.links.values()) {
      let bytes = 0, packets = 0, energy = 0;
      (await l.pc.getStats()).forEach((r: any) => { if (r.type === 'inbound-rtp' && r.kind === 'audio') { bytes += r.bytesReceived ?? 0; packets += r.packetsReceived ?? 0; energy += r.totalAudioEnergy ?? 0; } });
      out[l.user] = { bytes, packets, energy };
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------
  private say(m: Vc, to?: PeerId) { this.net?.send(m, to); }
  private openMic(): Promise<MediaStream | null> {
    if (this.mic) return Promise.resolve(this.mic);
    if (!navigator.mediaDevices?.getUserMedia) { this.micError = 'This browser can’t use the microphone'; return Promise.resolve(null); }
    this.micAsk ??= this.askMic()
      .then(s => {
        this.mic = s; this.micError = null;
        try { this.out = this.hooks.shape?.(s)?.getAudioTracks()[0] ?? null; } catch { this.out = null; }
        return s;
      })
      .catch((e: Error) => { this.micError = micTrouble(e); audioSession('playback'); return null; })
      .finally(() => { this.micAsk = null; });
    return this.micAsk;
  }
  /** Ask for the mic; if a phone won't give it, ask more simply (iPhones refuse some settings, and a busy
   *  audio session: the game's own sound is paused for the moment the mic starts). */
  private async askMic(): Promise<MediaStream> {
    const get = (audio: MediaTrackConstraints | true) => navigator.mediaDevices.getUserMedia({ audio });
    let err: Error;
    audioSession('play-and-record');
    try { return await get({ echoCancellation: true, noiseSuppression: true, autoGainControl: true }); } catch (e) { err = e as Error; }
    if (blocked(err)) throw err;
    try { return await get(true); } catch (e) { err = e as Error; }
    if (blocked(err) || !this.hooks.quiet) throw err;
    const resume = await this.hooks.quiet();
    try { return await get(true); } finally { resume(); }
  }
  private closeMic() {
    clearTimeout(this.idleTimer);
    if (this.talking) return;
    if (!this.mic) return;
    for (const t of this.mic.getTracks()) t.stop();
    this.out?.stop();
    this.mic = null; this.out = null;
    audioSession('playback');
  }
  private closeLinks() { for (const id of [...this.links.keys()]) this.drop(id); }
  private drop(id: PeerId) {
    const l = this.links.get(id);
    if (!l) return;
    this.links.delete(id);
    try { l.pc.close(); } catch { /* closed */ }
    this.hooks.talk(l.user, false);
    this.hooks.stream(l.user, null);
  }

  private async onMessage(m: Vc, from: PeerId) {
    switch (m.t) {
      case 'hi': {
        if (typeof m.user !== 'string' || typeof m.sid !== 'string' || m.user === this.me) return;
        const l = this.links.get(from);
        if (l && l.sid === m.sid) return;                   // already linked with this one
        if (l) this.drop(from);                             // they started afresh: so do we
        if (!m.re) this.say({ k: 'vc', t: 'hi', user: this.me, sid: this.sid, re: true }, from);
        const link = this.link(from, m.user, m.sid);
        // one side starts: the one whose name sorts first
        if (this.me < m.user) {
          link.tx = link.pc.addTransceiver('audio', { direction: 'sendrecv' });
          if (this.talking && this.mic) this.sendOn(link, this.out ?? this.mic.getAudioTracks()[0]);
          const offer = await link.pc.createOffer();
          await link.pc.setLocalDescription(offer);
          this.say({ k: 'vc', t: 'sdp', sid: this.sid, to: m.sid, d: radio(link.pc.localDescription!) }, from);
        }
        return;
      }
      case 'sdp': {
        const l = this.links.get(from);
        if (!l || m.to !== this.sid || m.sid !== l.sid) return;
        await l.pc.setRemoteDescription(m.d);
        for (const c of l.queued.splice(0)) void l.pc.addIceCandidate(c).catch(() => {});
        if (m.d.type === 'offer') {
          l.tx = l.pc.getTransceivers()[0] ?? null;
          if (l.tx) { l.tx.direction = 'sendrecv'; if (this.talking && this.mic) this.sendOn(l, this.out ?? this.mic.getAudioTracks()[0]); }
          const answer = await l.pc.createAnswer();
          await l.pc.setLocalDescription(answer);
          this.say({ k: 'vc', t: 'sdp', sid: this.sid, to: m.sid, d: radio(l.pc.localDescription!) }, from);
        }
        return;
      }
      case 'ice': {
        const l = this.links.get(from);
        if (!l || m.to !== this.sid || m.sid !== l.sid) return;
        if (!l.pc.remoteDescription) l.queued.push(m.c);
        else void l.pc.addIceCandidate(m.c).catch(() => {});
        return;
      }
      case 'talk': { const l = this.links.get(from); if (l) this.hooks.talk(l.user, !!m.on); return; }
    }
  }
  /** Put our voice on a link, capped at walkie-talkie rate (the other side asked for it too: radioSdp). */
  private sendOn(l: Link, track: MediaStreamTrack) {
    const tx = l.tx?.sender;
    if (!tx) return;
    void tx.replaceTrack(track).catch(() => {});
    try {
      const p = tx.getParameters();
      if (p.encodings?.length && p.encodings[0].maxBitrate !== VOICE_BPS + 4000) {
        p.encodings[0].maxBitrate = VOICE_BPS + 4000;
        void tx.setParameters(p).catch(() => {});
      }
    } catch { /* not supported: radioSdp still caps it */ }
  }
  private link(id: PeerId, user: string, sid: string): Link {
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const l: Link = { user, sid, pc, tx: null, queued: [] };
    this.links.set(id, l);
    pc.onicecandidate = e => { if (e.candidate && this.links.get(id) === l) this.say({ k: 'vc', t: 'ice', sid: this.sid, to: sid, c: e.candidate.toJSON() }, id); };
    pc.ontrack = e => { if (this.links.get(id) === l) this.hooks.stream(user, e.streams[0] ?? new MediaStream([e.track])); };
    // no way through (a strict network: no relay server): that friend can't be heard; the farm itself carries on
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' && this.links.get(id) === l) this.drop(id); };
    return l;
  }
}
