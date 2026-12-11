// Host-sequenced deterministic lockstep (§18.1).
// Every peer runs the same sim. Guests send their commands to the host; the host puts
// everyone's commands for a tick into a bundle {t, cmds}, sends it to all, then steps.
// Guests step tick t only once they have its bundle, so all copies stay identical.
// The host sends a state hash every 50 ticks; a guest that differs asks for the state again.
// No DOM here: the game wires it up in main.ts, tests drive it with an in-memory hub.
import type { Command } from '../sim/commands';
import type { GameState } from '../sim/state';
import { hashState } from '../sim/hash';
import type { PeerId, Transport } from './transport';

export const NET_VERSION = 1;
const EMOTE_OK = /^.{1,4}$/u;
export const HASH_EVERY = 50;
export const TICK_MS_NET = 100;
/** Commands only the host may issue (a guest's copy is dropped). */
const HOST_ONLY = new Set<Command['type']>(['catchUp', 'online', 'netKey']);

/** A farm copy the guest already has (to compare with the host's, §19.3). */
export interface Copy { farmId: string; rev: number; revBy: string; lineage: [number, string][]; savedAt: number }
export interface Hello { k: 'hello'; v: number; game: string; user: string; key: string; copies: Copy[] }
export interface StateMsg { k: 'state'; tick: number; json: string; rev: number; lineage: [number, string][]; host: string; resync?: boolean }
type Entry = [user: string, seq: number, cmd: Command];
/** ticks of a guest's driving the host keeps in hand to ride out a bumpy connection (0.2 s, up to 0.6 s) */
const POSE_BUFFER = 2, POSE_BUFFER_MAX = 6;
type Wire =
  | Hello
  | StateMsg
  | { k: 'deny'; reason: string }
  | { k: 'cmd'; seq: number; c: Command }
  | { k: 'b'; t: number; c: Entry[] }
  | { k: 'h'; t: number; h: number }
  | { k: 'resync' }
  | { k: 'emote'; by: string; e: string }
  | { k: 'saved'; rev: number; lineage: [number, string][] }
  | { k: 'bye'; user: string }
  | { k: 'pull'; farmId: string }
  | { k: 'mirror'; json: string; rev: number; lineage: [number, string][] };

/** What the session needs from the game. */
export interface NetSim {
  state(): GameState;
  /** Replace the whole state (guest start / resync / host continuing from a newer copy). */
  setState(s: GameState): void;
  /** One sim tick with these commands (runs the game's event handling too). */
  step(cmds: Command[]): (string | null)[];
}

/** admit() answer: take the joining farmer's own (newer) copy of the farm first. */
export const PULL = '\u0000pull';
export interface HostHooks {
  /** Decide on a joining farmer: null admits them, PULL admits them after taking their newer copy, a string is the friendly refusal. */
  admit(h: Hello): Promise<string | null>;
  /** The save rev/lineage the host would send along (its current save). */
  saveInfo(): { rev: number; lineage: [number, string][] };
  /** Who is online changed (users, the host first). */
  online?(users: string[]): void;
  emote?(by: string, e: string): void;
  /** A guest sent its own copy of the farm (admit() answered PULL): continue from it. */
  mirror?(json: string, rev: number, lineage: [number, string][]): void;
}
export interface GuestHooks {
  /** The host's farm arrived for the first time: start playing it. */
  start(s: GameState, m: StateMsg): void;
  denied(reason: string): void;
  hostLeft(): void;
  saved?(rev: number, lineage: [number, string][]): void;
  emote?(by: string, e: string): void;
  /** Waiting for the host's next tick for a while (true) or not any more (false). */
  waiting?(on: boolean): void;
  /** Hashes differed: a fresh copy has been asked for. */
  syncing?(): void;
  /** The host asked for our copy of this farm (ours is newer): answer with sendMirror(). */
  pull?(farmId: string): void;
}

interface Waiter { done: (r: string | null) => void }

// ------------------------------------------------------------------ host
export class HostSession {
  readonly role = 'host' as const;
  private peers = new Map<PeerId, { user: string }>();
  private pulling = new Map<PeerId, string>();
  private local: { c: Command; w: Waiter }[] = [];
  private queue: Entry[] = [];
  /** each guest's driving poses, played one per tick so their machine glides on every screen */
  private poses = new Map<string, { e: Entry; at: number }[]>();
  private poseBuf = new Map<string, { depth: number; primed: boolean; calm: number }>();
  private acc = 0;
  constructor(private net: Transport, private sim: NetSim, readonly me: string, private hooks: HostHooks, readonly code: string) {
    net.onMessage((m: Wire, from) => void this.onMessage(m, from));
    net.onPeer(() => { /* wait for hello */ }, id => this.dropPeer(id));
  }
  get users(): string[] { return [this.me, ...[...this.peers.values()].map(p => p.user).filter(u => u !== this.me)]; }

  submit(c: Command): Promise<string | null> { return new Promise(done => this.local.push({ c, w: { done } })); }

  /** Run as many ticks as `ms` of real time allows; returns ticks run. */
  pump(ms: number, tickMs = TICK_MS_NET): number {
    this.acc += ms;
    let n = 0;
    while (this.acc >= tickMs) { this.acc -= tickMs; this.tick(); n++; }
    return n;
  }
  /** Fraction of the next tick already elapsed (for render interpolation). */
  get alpha() { return this.acc / TICK_MS_NET; }

  tick() {
    const s = this.sim.state();
    const mine = this.local.splice(0);
    // poses: a tick or two in hand smooths out a bumpy connection; a backlog is caught up gently
    for (const [user, q] of this.poses) {
      const b = this.poseBuf.get(user) ?? { depth: POSE_BUFFER, primed: false, calm: 0 };
      this.poseBuf.set(user, b);
      const n = q.length;
      if (!n) {
        // ran dry while they were driving: a bumpier link, keep more in hand from now on
        if (b.primed) { b.primed = false; b.depth = Math.min(POSE_BUFFER_MAX, b.depth + 1); b.calm = 0; }
        continue;
      }
      // after running dry, wait for a few in hand (or a moment) before playing on again
      if (!b.primed) {
        if (n < b.depth && s.tick - q[0].at < b.depth) continue;
        b.primed = true;
      }
      // a steady link earns the buffer back (less delay)
      if (++b.calm > 300 && b.depth > POSE_BUFFER) { b.depth--; b.calm = 0; }
      this.queue.push(...q.splice(0, n > 25 ? n - b.depth : n > b.depth * 2 ? 2 : 1).map(x => x.e));
    }
    const entries: Entry[] = [...mine.map((p, i) => [this.me, -1 - i, p.c] as Entry), ...this.queue.splice(0)];
    if (this.peers.size) this.net.send({ k: 'b', t: s.tick, c: entries } satisfies Wire);
    const res = this.sim.step(entries.map(e => e[2]));
    mine.forEach((p, i) => p.w.done(res[i]));
    const s2 = this.sim.state();
    if (this.peers.size && s2.tick % HASH_EVERY === 0) this.net.send({ k: 'h', t: s2.tick, h: hashState(s2) } satisfies Wire);
  }

  /** Tell guests the host saved (they keep a mirror with the same rev). */
  saved(rev: number, lineage: [number, string][]) { if (this.peers.size) this.net.send({ k: 'saved', rev, lineage } satisfies Wire); }
  emote(e: string) { this.net.send({ k: 'emote', by: this.me, e } satisfies Wire); this.hooks.emote?.(this.me, e); }
  /** After the host replaced its state: everyone gets the new copy. */
  resendAll() { for (const id of this.peers.keys()) this.sendState(id, true); }

  close() {
    this.net.send({ k: 'bye', user: this.me } satisfies Wire);
    this.net.leave();
    this.peers.clear();
  }

  private async onMessage(m: Wire, from: PeerId) {
    switch (m.k) {
      case 'hello': {
        if (m.v !== NET_VERSION || m.game !== this.sim.state().formatVersion + '') {
          this.net.send({ k: 'deny', reason: 'Your game and the host’s are different versions — please refresh both to update' } satisfies Wire, from);
          return;
        }
        if (this.peers.has(from)) { this.sendState(from); return; }
        if (this.pulling.has(from)) return;
        const why = await this.hooks.admit(m);
        if (why === PULL) {
          // their copy is newer and the host chose it: get it before anyone plays on
          this.pulling.set(from, m.user);
          this.net.send({ k: 'pull', farmId: this.sim.state().farmId } satisfies Wire, from);
          return;
        }
        if (why) { this.net.send({ k: 'deny', reason: why } satisfies Wire, from); return; }
        this.admitPeer(from, m.user);
        return;
      }
      case 'cmd': {
        const p = this.peers.get(from);
        if (!p || !m.c || HOST_ONLY.has(m.c.type)) return;
        // a guest acts only as themself
        const e: Entry = [p.user, m.seq, { ...m.c, by: p.user } as Command];
        const q = this.poses.get(p.user);
        if (m.c.type === 'pose') {
          const list = q ?? [];
          if (!q) this.poses.set(p.user, list);
          // in the order they were driven, whatever order they arrived in
          let i = list.length;
          while (i > 0 && list[i - 1].e[1] > m.seq) i--;
          list.splice(i, 0, { e, at: this.sim.state().tick });
          return;
        }
        // anything else they do happens after the moves they made before it
        if (q?.length) this.queue.push(...q.splice(0).map(x => x.e));
        this.queue.push(e);
        return;
      }
      case 'resync': if (this.peers.has(from)) this.sendState(from, true); return;
      case 'emote': {
        const p = this.peers.get(from);
        if (!p || !EMOTE_OK.test(m.e)) return;
        this.hooks.emote?.(p.user, m.e);
        for (const id of this.peers.keys()) if (id !== from) this.net.send({ k: 'emote', by: p.user, e: m.e } satisfies Wire, id);
        return;
      }
      case 'bye': this.dropPeer(from); return;
      case 'mirror': {
        const user = this.pulling.get(from);
        if (!user) return;
        this.pulling.delete(from);
        this.hooks.mirror?.(m.json, m.rev, m.lineage);
        this.resendAll(); // friends already here move to this copy too
        this.admitPeer(from, user);
        return;
      }
      default: return;
    }
  }
  private admitPeer(from: PeerId, user: string) {
    // one seat per farmer: an older connection of the same user is dropped
    for (const [id, p] of this.peers) if (p.user === user) this.peers.delete(id);
    this.peers.set(from, { user });
    this.sendState(from);
    this.onlineChanged();
  }
  private sendState(to: PeerId, resync = false) {
    const s = this.sim.state();
    const info = this.hooks.saveInfo();
    this.net.send({ k: 'state', tick: s.tick, json: JSON.stringify(s), rev: info.rev, lineage: info.lineage, host: this.me, resync } satisfies Wire, to);
  }
  private dropPeer(id: PeerId) {
    const p = this.peers.get(id);
    if (!this.peers.delete(id)) return;
    if (p && ![...this.peers.values()].some(x => x.user === p.user)) { this.poses.delete(p.user); this.poseBuf.delete(p.user); }
    this.onlineChanged();
  }
  private onlineChanged() {
    const users = this.users;
    // the farm itself knows who is here (team jobs, cabs of farmers who left)
    this.local.push({ c: { type: 'online', by: this.me, users } as Command, w: { done: () => {} } });
    this.hooks.online?.(users);
  }
}

// ------------------------------------------------------------------ guest
export class GuestSession {
  readonly role = 'guest' as const;
  private host: PeerId | null = null;
  private bundles = new Map<number, Entry[]>();
  private hashes = new Map<number, number>();
  private waiters = new Map<number, Waiter>();
  private seq = 0;
  private acc = 0;
  private started = false;
  private helloTimer: ReturnType<typeof setInterval> | null = null;
  private waitingSince = 0;
  private isWaiting = false;
  private syncing = false;
  users: string[] = [];
  constructor(private net: Transport, private sim: NetSim | null, readonly me: string, private hello: Hello, private hooks: GuestHooks, readonly code: string) {
    net.onMessage((m: Wire, from) => this.onMessage(m, from));
    net.onPeer(id => { if (!this.started) this.net.send(this.hello, id); }, id => { if (id === this.host) this.hooks.hostLeft(); });
    this.net.send(hello);
    this.helloTimer = setInterval(() => { if (!this.started) this.net.send(this.hello); }, 1500);
  }
  /** The game is ready to run the farm (after start()). */
  attach(sim: NetSim) { this.sim = sim; }

  submit(c: Command): Promise<string | null> {
    const seq = ++this.seq;
    return new Promise(done => {
      this.waiters.set(seq, { done });
      if (this.host) this.net.send({ k: 'cmd', seq, c } satisfies Wire, this.host);
      else done('Not connected to the host');
    });
  }

  /** Run the ticks we have bundles for; catches up faster when behind. */
  pump(ms: number, tickMs = TICK_MS_NET, now = Date.now()): number {
    if (!this.sim || !this.started) return 0;
    const s = this.sim.state();
    const behind = this.bundles.size;
    // play the host's ticks at a steady pace with a tick or two in hand, so a late packet doesn't
    // freeze the world: a little slower when the buffer is thin, a little faster when ticks bunch up
    // after a hiccup (never a burst of many in one frame — that is a visible jump). Only a long gap
    // (the tab was hidden) is skipped through at once.
    const rate = behind <= 1 ? 0.85 : behind <= 3 ? 1 : behind <= 8 ? 1.25 : 2;
    this.acc += ms * rate;
    const budget = behind > 60 ? Math.min(behind, 200) : Math.min(3, Math.floor(this.acc / tickMs));
    let n = 0;
    while (n < budget && this.bundles.has(s.tick)) { this.runTick(); n++; }
    this.acc = n ? Math.max(0, this.acc - n * tickMs) : Math.min(this.acc, tickMs * 2);
    if (!this.bundles.has(this.sim.state().tick)) {
      if (!this.waitingSince) this.waitingSince = now;
      else if (!this.isWaiting && now - this.waitingSince > 2500) { this.isWaiting = true; this.hooks.waiting?.(true); }
    } else this.waitingSince = 0;
    if (n && this.isWaiting) { this.isWaiting = false; this.waitingSince = 0; this.hooks.waiting?.(false); }
    return n;
  }
  get alpha() { return Math.min(1, this.acc / TICK_MS_NET); }

  emote(e: string) { if (this.host) this.net.send({ k: 'emote', by: this.me, e } satisfies Wire, this.host); this.hooks.emote?.(this.me, e); }
  /** Send our own copy to the host (it asked with pull). */
  sendMirror(json: string, rev: number, lineage: [number, string][]) { if (this.host) this.net.send({ k: 'mirror', json, rev, lineage } satisfies Wire, this.host); }

  close() {
    if (this.helloTimer) clearInterval(this.helloTimer);
    this.net.send({ k: 'bye', user: this.me } satisfies Wire);
    this.net.leave();
  }

  private runTick() {
    const s = this.sim!.state();
    const entries = this.bundles.get(s.tick)!;
    this.bundles.delete(s.tick);
    const res = this.sim!.step(entries.map(e => e[2]));
    entries.forEach((e, i) => {
      if (e[0] !== this.me || e[1] < 0) return;
      const w = this.waiters.get(e[1]);
      if (w) { this.waiters.delete(e[1]); w.done(res[i]); }
    });
    const s2 = this.sim!.state();
    const want = this.hashes.get(s2.tick);
    if (want !== undefined) {
      this.hashes.delete(s2.tick);
      if (want !== hashState(s2) && !this.syncing && this.host) {
        this.syncing = true;
        this.hooks.syncing?.();
        this.net.send({ k: 'resync' } satisfies Wire, this.host);
      }
    }
  }

  private onMessage(m: Wire, from: PeerId) {
    switch (m.k) {
      case 'state': {
        const s = JSON.parse(m.json) as GameState;
        this.host = from;
        for (const t of [...this.bundles.keys()]) if (t < m.tick) this.bundles.delete(t);
        for (const t of [...this.hashes.keys()]) if (t <= m.tick) this.hashes.delete(t);
        this.syncing = false;
        if (!this.started) {
          this.started = true;
          if (this.helloTimer) { clearInterval(this.helloTimer); this.helloTimer = null; }
          this.hooks.start(s, m);
        } else this.sim?.setState(s);
        return;
      }
      case 'deny': if (!this.started) { if (this.helloTimer) clearInterval(this.helloTimer); this.hooks.denied(m.reason); } return;
      case 'b': if (from === this.host || !this.host) this.bundles.set(m.t, m.c); return;
      case 'h': if (from === this.host) this.hashes.set(m.t, m.h); return;
      case 'saved': if (from === this.host) this.hooks.saved?.(m.rev, m.lineage); return;
      case 'emote': this.hooks.emote?.(m.by, m.e); return;
      case 'bye': if (from === this.host) this.hooks.hostLeft(); return;
      case 'pull': if (!this.started || from === this.host) { this.host = from; this.hooks.pull?.(m.farmId); } return;
      default: return;
    }
  }
}

export type Session = HostSession | GuestSession;
