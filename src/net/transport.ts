// Network transports (§18.1): how peers in one farm session reach each other.
// - Trystero (Nostr signalling, WebRTC data channels, STUN only) between real devices;
// - BroadcastChannel with `?local`: tabs of one browser (for testing on one machine);
// - an in-memory hub for unit tests.
// A transport only moves JSON messages; the lockstep logic lives in session.ts.

export type PeerId = string;
export interface Transport {
  readonly selfId: PeerId;
  /** Send to one peer, or to everyone when `to` is left out. */
  send(msg: unknown, to?: PeerId): void;
  onMessage(fn: (msg: any, from: PeerId) => void): void;
  onPeer(join: (id: PeerId) => void, leave: (id: PeerId) => void): void;
  leave(): void;
}

const rid = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');

/** Base: keeps handler lists. */
abstract class Base implements Transport {
  readonly selfId: PeerId = rid();
  protected msgFns: ((msg: any, from: PeerId) => void)[] = [];
  protected joinFns: ((id: PeerId) => void)[] = [];
  protected leaveFns: ((id: PeerId) => void)[] = [];
  protected peers = new Set<PeerId>();
  abstract send(msg: unknown, to?: PeerId): void;
  abstract leave(): void;
  onMessage(fn: (msg: any, from: PeerId) => void) { this.msgFns.push(fn); }
  onPeer(join: (id: PeerId) => void, leave: (id: PeerId) => void) { this.joinFns.push(join); this.leaveFns.push(leave); }
  protected gotMessage(msg: unknown, from: PeerId) { for (const f of this.msgFns) f(msg, from); }
  protected joined(id: PeerId) { if (this.peers.has(id)) return; this.peers.add(id); for (const f of this.joinFns) f(id); }
  protected left(id: PeerId) { if (!this.peers.delete(id)) return; for (const f of this.leaveFns) f(id); }
}

// ------------------------------------------------------------------ in-memory (tests)
/** Connects transports in one process. Messages are delivered when `flush()` runs (or at once with `sync`). */
export class MemoryHub {
  private members: MemoryTransport[] = [];
  private queue: (() => void)[] = [];
  /** Tests of a bad link: return true to lose a message on the way. */
  lose?: (msg: unknown) => boolean;
  constructor(readonly sync = false) {}
  join(): MemoryTransport {
    const t = new MemoryTransport(this);
    for (const m of this.members) { m.peerJoined(t.selfId); t.peerJoined(m.selfId); }
    this.members.push(t);
    return t;
  }
  /** @internal */ post(from: MemoryTransport, msg: unknown, to?: PeerId) {
    if (this.lose?.(msg)) return;
    const data = JSON.stringify(msg); // as on the wire: no shared objects
    for (const m of this.members) {
      if (m === from || (to && m.selfId !== to)) continue;
      const deliver = () => m.deliver(JSON.parse(data), from.selfId);
      if (this.sync) deliver(); else this.queue.push(deliver);
    }
  }
  /** @internal */ remove(t: MemoryTransport) {
    this.members = this.members.filter(m => m !== t);
    for (const m of this.members) m.peerLeft(t.selfId);
  }
  /** Deliver everything queued so far (and whatever that sends in turn). */
  flush() { while (this.queue.length) this.queue.shift()!(); }
}
export class MemoryTransport extends Base {
  constructor(private hub: MemoryHub) { super(); }
  send(msg: unknown, to?: PeerId) { this.hub.post(this, msg, to); }
  leave() { this.hub.remove(this); }
  /** @internal */ deliver(msg: unknown, from: PeerId) { this.gotMessage(msg, from); }
  /** @internal */ peerJoined(id: PeerId) { this.joined(id); }
  /** @internal */ peerLeft(id: PeerId) { this.left(id); }
}

// ------------------------------------------------------------------ BroadcastChannel (?local)
/** Tabs of one browser: a channel per room, with join / here / bye and a heartbeat for closed tabs. */
export class LocalTransport extends Base {
  private ch: BroadcastChannel;
  private seen = new Map<PeerId, number>();
  private timer: ReturnType<typeof setInterval>;
  constructor(room: string) {
    super();
    this.ch = new BroadcastChannel(`ra-net-${room}`);
    this.ch.onmessage = e => {
      const m = e.data as { f: PeerId; t?: PeerId; k: string; d?: unknown };
      if (!m || m.f === this.selfId || (m.t && m.t !== this.selfId)) return;
      this.seen.set(m.f, Date.now());
      if (m.k === 'join') { this.joined(m.f); this.post('here', undefined, m.f); }
      else if (m.k === 'here' || m.k === 'beat') this.joined(m.f);
      else if (m.k === 'bye') this.left(m.f);
      else if (m.k === 'msg') { this.joined(m.f); this.gotMessage(m.d, m.f); }
    };
    this.post('join');
    this.timer = setInterval(() => {
      this.post('beat');
      const now = Date.now();
      for (const [id, t] of this.seen) if (now - t > 6000) { this.seen.delete(id); this.left(id); }
    }, 2000);
    addEventListener('pagehide', () => this.leave());
  }
  private post(k: string, d?: unknown, t?: PeerId) { try { this.ch.postMessage({ f: this.selfId, t, k, d }); } catch { /* closed */ } }
  /** ?lag=ms (testing): each message takes lag ± lag/2 ms, in order, like a poor mobile link */
  private lag = Number(new URLSearchParams(globalThis.location?.search ?? '').get('lag')) || 0;
  private lastAt = 0;
  private fifo: { at: number; msg: unknown; to?: PeerId }[] = [];
  /** ?drop=0.05 (testing): that share of messages is lost on the way, like a bad long-distance link */
  private drop = Number(new URLSearchParams(globalThis.location?.search ?? '').get('drop')) || 0;
  send(msg: unknown, to?: PeerId) {
    if (this.drop && Math.random() < this.drop && (msg as { k?: string })?.k !== 'state') return;
    if (!this.lag) { this.post('msg', msg, to); return; }
    const at = Math.max(this.lastAt, performance.now() + this.lag * (0.5 + Math.random()));
    this.lastAt = at;
    this.fifo.push({ at, msg, to });
    if (this.fifo.length === 1) this.drain();
  }
  /** one timer, strictly in order (like a real data channel) */
  private drain() {
    const now = performance.now();
    while (this.fifo.length && this.fifo[0].at <= now) { const m = this.fifo.shift()!; this.post('msg', m.msg, m.to); }
    if (this.fifo.length) setTimeout(() => this.drain(), Math.max(1, this.fifo[0].at - now));
  }
  leave() { clearInterval(this.timer); this.post('bye'); this.ch.close(); }
}

// ------------------------------------------------------------------ Trystero (real devices)
const APP_ID = 'darshniak.github.io/RooftopAcres';
/** STUN only (§18.1): no TURN relay, so a very strict network may not connect. */
const ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:global.stun.twilio.com:3478' }];

export class TrysteroTransport extends Base {
  private room: any;
  private act: { send: (d: string, o?: { target?: string }) => Promise<void> } | null = null;
  private out: [string, PeerId | undefined][] = [];
  ready: Promise<void>;
  constructor(room: string) {
    super();
    // loaded only when someone goes online, so solo play downloads none of it
    this.ready = import('trystero').then(({ joinRoom }) => {
      this.room = joinRoom({ appId: APP_ID, password: room, identity: 'none', rtcConfig: { iceServers: ICE } } as any, `ra-${room}`);
      const a = this.room.makeAction('m');
      a.onMessage((d: string, ctx: { peerId: string }) => { try { this.gotMessage(JSON.parse(d), ctx.peerId); } catch { /* not ours */ } });
      this.room.onPeerJoin((c: { peerId: string }) => this.joined(c.peerId));
      this.room.onPeerLeave((c: { peerId: string }) => this.left(c.peerId));
      this.act = a;
      for (const [d, to] of this.out.splice(0)) this.trySend(d, to, 0);
    });
  }
  /** Trystero names peers itself; ours is only used locally. */
  send(msg: unknown, to?: PeerId) {
    const d = JSON.stringify(msg);
    if (!this.act) { this.out.push([d, to]); return; }
    this.trySend(d, to, 0);
  }
  /** A send can fail on a busy or far-away link (the channel's buffer is full, it is reconnecting): try again a few times. */
  private trySend(d: string, to: PeerId | undefined, n: number) {
    void this.act!.send(d, to ? { target: to } : undefined).catch(() => { if (n < 4) setTimeout(() => this.trySend(d, to, n + 1), 150 * (n + 1)); });
  }
  leave() { void this.ready.then(() => this.room?.leave()); }
}

/** The transport for a room code: BroadcastChannel with ?local, Trystero otherwise. */
export function openTransport(code: string): Transport {
  return new URLSearchParams(location.search).has('local') ? new LocalTransport(code) : new TrysteroTransport(code);
}

/** 5-letter join codes without look-alike letters (no 0/O, 1/I/L). */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newCode(): string {
  return [...crypto.getRandomValues(new Uint8Array(5))].map(b => CODE_CHARS[b % CODE_CHARS.length]).join('');
}
/** A farm's own code, worked out from its id: every phone that has the farm gets the same one (a farm shared
 *  with friends goes online without anyone having to hand a code round first). */
export function codeForFarm(farmId: string): string {
  let h = 0x811c9dc5, out = '';
  for (let i = 0; i < farmId.length; i++) { h ^= farmId.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  for (let i = 0; i < 5; i++) { h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ i; out += CODE_CHARS[(h >>> 0) % CODE_CHARS.length]; }
  return out;
}
export function cleanCode(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}
