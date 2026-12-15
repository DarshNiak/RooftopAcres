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

export const NET_VERSION = 2;
const EMOTE_OK = /^.{1,4}$/u;
/** One chat line: who, when (their clock, ms) and what. */
export interface ChatMsg { by: string; at: number; text: string }
/** Longest chat line (characters). */
export const CHAT_MAX = 200;
/** Chat lines a newcomer gets (what was said before they came). */
const CHAT_LOG = 40;
/** Trim a typed line; null when there's nothing to send. */
export function chatText(t: unknown): string | null {
  if (typeof t !== 'string') return null;
  const s = t.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, CHAT_MAX);
  return s || null;
}
function chatOk(m: unknown): m is ChatMsg {
  const c = m as ChatMsg;
  return !!c && typeof c.by === 'string' && c.by.length > 0 && c.by.length < 64 && typeof c.at === 'number' && Number.isFinite(c.at) && chatText(c.text) === c.text;
}
export const HASH_EVERY = 50;
export const TICK_MS_NET = 100;
/** Commands only the host may issue (a guest's copy is dropped). */
const HOST_ONLY = new Set<Command['type']>(['catchUp', 'online', 'netKey', 'codeJoin']);

/** A farm copy the guest already has (to compare with the host's, §19.3). */
export interface Copy { farmId: string; rev: number; revBy: string; lineage: [number, string][]; savedAt: number }
export interface Hello { k: 'hello'; v: number; game: string; user: string; key: string; copies: Copy[]; /** the game's version (config.ts): every phone on a farm must run the same rules */ build?: string; /** you, in another window: close it and let me in */ kick?: boolean }
/** deny reason: your other window saved and stepped aside — open the farm again to carry on */
export const MOVED = '\u0000moved';
/** deny reasons that start with this: this phone runs an older version — the farm needs it updated */
export const UPDATE = '\u0001';
/** Is version a newer than b ('0.39.7' > '0.39.6')? A missing version is older than any. */
export function newerBuild(a?: string, b?: string): boolean {
  if (!a) return false;
  if (!b) return true;
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
export interface StateMsg { k: 'state'; tick: number; json: string; rev: number; lineage: [number, string][]; host: string; resync?: boolean; build?: string }
/** A farmer on foot (src/walk): cosmetic, outside the sim, sent straight round — never part of the lockstep.
 *  walk.p = [x, y, z, face, vx, vy, visible 0/1, times knocked apart, knock vx, knock vy]. bonk: `by` ran into `to` hard. */
export type FootMsg = { k: 'walk'; by: string; p: number[] } | { k: 'bonk'; by: string; to: string; vx: number; vy: number };
const FOOT_LEN = 10;
/** Is this a well-formed foot message (from anyone: it's checked before use or relay)? */
export function footOk(m: FootMsg): boolean {
  if (m.k === 'walk') return Array.isArray(m.p) && m.p.length === FOOT_LEN && m.p.every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e5);
  return typeof m.to === 'string' && m.to.length < 64 && [m.vx, m.vy].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 50);
}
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
  /** guest → host: a tick's bundle never came (lost on a poor link): send me the ticks from t on again */
  | { k: 'need'; t: number }
  | { k: 'emote'; by: string; e: string }
  | ({ k: 'chat' } & ChatMsg)
  /** host → a newcomer: what was said on the farm before they came */
  | { k: 'chatlog'; m: ChatMsg[] }
  | FootMsg
  | { k: 'saved'; rev: number; lineage: [number, string][] }
  | { k: 'bye'; user: string }
  /** a guest's heartbeat: still here (a phone that goes quiet loses its seat and its cab) */
  | { k: 'alive' }
  /** host → a guest it let go for going quiet: you're off the farm; say hello again to come back */
  | { k: 'drop' }
  | { k: 'pull'; farmId: string }
  | { k: 'mirror'; json: string; rev: number; lineage: [number, string][] }
  /** "I am running this farm" (on start and to each newcomer): two hosts settle who keeps it */
  | { k: 'host'; user: string; at: number; n: number }
  /** someone opening the farm, looking for whoever runs it */
  | { k: 'probe'; user: string; at: number };

/** The phone running a farm says so this often (ticks): two phones both running it (after a bad patch of
 *  connection) find each other within seconds and settle on one. */
export const CLAIM_TICKS = 30;
/** A guest gives up on a host that has sent no ticks for this long (its phone went to sleep). */
export const HOST_STALL_MS = 10_000;
/** Ticks a new host keeps the farmers who were online for them to reconnect (cabs stay theirs). */
const GRACE_TICKS = 120;
/** Ticks of bundles the host keeps to resend to a guest that lost some (a minute). */
const KEEP_TICKS = 600;
/** A guest stuck on a missing tick asks for it again after this long, and for a whole fresh copy after this. */
export const NEED_MS = 1200, RESYNC_MS = 7000;
/** Still stuck after this long (ticks arrive, but never the one we need): say hello to the host again, as if
 *  joining afresh; after STUCK_MS, give up on that host (someone runs the farm — maybe us — and we find them). */
export const REJOIN_MS = 12_000, STUCK_MS = 30_000;
/** A guest sends a heartbeat this often… */
export const ALIVE_MS = 2000;
/** …and the host lets a guest go (frees their cab, takes them off the online list) after this long without a word:
 *  their phone is locked, the app is in the background, or the connection died without a goodbye. */
export const PEER_SILENT_MS = 15_000;
/** Does claim a beat claim b? More farmers connected, then the earlier start, then the name. */
export function claimWins(a: { user: string; at: number; n: number }, b: { user: string; at: number; n: number }): boolean {
  if (a.n !== b.n) return a.n > b.n;
  if (a.at !== b.at) return a.at < b.at;
  return a.user < b.user;
}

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
  /** A chat line (ours too). */
  chat?(m: ChatMsg): void;
  /** What's been said lately (the newest last): sent to each newcomer. */
  chatLog?(): ChatMsg[];
  /** A friend's farmer on foot moved, or bumped someone (src/walk). */
  foot?(m: FootMsg): void;
  /** A guest sent its own copy of the farm (admit() answered PULL): continue from it. */
  mirror?(json: string, rev: number, lineage: [number, string][]): void;
  /** Another host already runs this farm with more farmers (or started first): hand over and join it. */
  yield?(to: string): void;
}
export interface GuestHooks {
  /** The host's farm arrived for the first time: start playing it. */
  start(s: GameState, m: StateMsg): void;
  denied(reason: string): void;
  /** The host left (or went quiet): someone takes over — maybe us. */
  hostLost(old: string): void;
  /** A host is running the farm again (after hostLost). */
  hostFound?(user: string): void;
  /** Nobody is running this farm right now (opening it): run it ourselves. Only with `probe`. */
  alone?(): void;
  saved?(rev: number, lineage: [number, string][]): void;
  emote?(by: string, e: string): void;
  /** A chat line (ours too), or the lines said before we came (`old`). */
  chat?(m: ChatMsg, old?: boolean): void;
  foot?(m: FootMsg): void;
  /** Waiting for the host's next tick for a while (true) or not any more (false). */
  waiting?(on: boolean): void;
  /** Hashes differed: a fresh copy has been asked for. */
  syncing?(): void;
  /** The host asked for our copy of this farm (ours is newer): answer with sendMirror(). */
  pull?(farmId: string): void;
}

interface Waiter { done: (r: string | null) => void; c?: Command; at?: number; tries?: number }
/** A guest sends an action again if the farm hasn't done it after this long (the message may have been lost). */
const RESEND_MS = 1500;

// ------------------------------------------------------------------ host
export class HostSession {
  readonly role = 'host' as const;
  private peers = new Map<PeerId, { user: string }>();
  /** when we last heard anything from each guest */
  private heardAt = new Map<PeerId, number>();
  /** the bundles sent lately, by tick (to resend what a guest lost) */
  private sent = new Map<number, Entry[]>();
  /** action numbers each guest has already sent (an action sent twice is done once) */
  private seenSeq = new Map<string, Set<number>>();
  private pulling = new Map<PeerId, string>();
  private local: { c: Command; w: Waiter }[] = [];
  private queue: Entry[] = [];
  /** each guest's driving poses, played one per tick so their machine glides on every screen */
  private poses = new Map<string, { e: Entry; at: number }[]>();
  private poseBuf = new Map<string, { depth: number; primed: boolean; calm: number }>();
  private acc = 0;
  private closed = false;
  /** farmers who were online with the last host: kept as online for a moment while they reconnect */
  private expect: Set<string>;
  private grace: number;
  readonly since = Date.now();
  private now: () => number;
  /** our game version: a friend on another one is turned away (see UPDATE) */
  private build?: string;
  /** joining farmers whose admit() is still being decided (asked once, however often they say hello) */
  private admitting = new Set<PeerId>();
  constructor(private net: Transport, private sim: NetSim, readonly me: string, private hooks: HostHooks, readonly code: string, opts: { expect?: string[]; now?: () => number; build?: string } = {}) {
    this.now = opts.now ?? Date.now;
    this.build = opts.build;
    this.expect = new Set((opts.expect ?? []).filter(u => u !== me));
    this.grace = this.expect.size ? GRACE_TICKS : 0;
    net.onMessage((m: Wire, from) => { if (!this.closed) { if (this.peers.has(from)) this.heardAt.set(from, this.now()); void this.onMessage(m, from); } });
    net.onPeer(id => { if (!this.closed) this.claim(id); }, id => { if (!this.closed) this.dropPeer(id); });
    this.claim();
    // a new host (after a hand-over) says at once who is here: the old host's cab is freed straight away
    this.onlineChanged();
  }
  get users(): string[] {
    const here = [...this.peers.values()].map(p => p.user).filter(u => u !== this.me);
    return [this.me, ...here, ...[...this.expect].filter(u => !here.includes(u))];
  }
  /** How many other farmers are connected. */
  get peerCount() { return this.peers.size; }
  private claim(to?: PeerId) { this.net.send({ k: 'host', user: this.me, at: this.since, n: this.peers.size } satisfies Wire, to); }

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
    if (this.peers.size) {
      this.net.send({ k: 'b', t: s.tick, c: entries } satisfies Wire);
      this.sent.set(s.tick, entries);
      this.sent.delete(s.tick - KEEP_TICKS);
    }
    const res = this.sim.step(entries.map(e => e[2]));
    mine.forEach((p, i) => p.w.done(res[i]));
    const s2 = this.sim.state();
    if (this.peers.size && s2.tick % HASH_EVERY === 0) this.net.send({ k: 'h', t: s2.tick, h: hashState(s2) } satisfies Wire);
    // "I run this farm", now and then: another phone that also thinks it does (a split after a bad patch) hears it and they settle
    if (s2.tick % CLAIM_TICKS === 0) this.claim();
    // farmers who never came back after a hand-over are offline now (their cabs are freed)
    if (this.grace > 0 && --this.grace === 0) { this.expect.clear(); this.onlineChanged(); }
    // a guest gone quiet (phone locked, app hidden, link dead without a goodbye) loses their seat: told so, they reconnect when back
    const now = this.now();
    for (const id of [...this.peers.keys()]) {
      if (now - (this.heardAt.get(id) ?? now) <= PEER_SILENT_MS) continue;
      this.net.send({ k: 'drop' } satisfies Wire, id);
      this.dropPeer(id);
    }
  }

  /** Tell guests the host saved (they keep a mirror with the same rev). */
  saved(rev: number, lineage: [number, string][]) { if (this.peers.size) this.net.send({ k: 'saved', rev, lineage } satisfies Wire); }
  emote(e: string) { this.net.send({ k: 'emote', by: this.me, e } satisfies Wire); this.hooks.emote?.(this.me, e); }
  /** The farm's connection (the walkie-talkie rides on it too: net/voice.ts). */
  get transport(): Transport { return this.net; }
  /** Say something to everyone on the farm. */
  chat(text: string) {
    const t = chatText(text); if (!t) return;
    const m: ChatMsg = { by: this.me, at: Date.now(), text: t };
    if (this.peers.size) this.net.send({ k: 'chat', ...m } satisfies Wire);
    this.hooks.chat?.(m);
  }
  /** Our own farmer on foot: to everyone. */
  foot(m: FootMsg) { if (this.peers.size) this.net.send({ ...m, by: this.me } satisfies Wire); }
  /** After the host replaced its state: everyone gets the new copy. */
  resendAll() { for (const id of this.peers.keys()) this.sendState(id, true); }

  /** Leave: friends still here take the farm over (they get bye and pick the next host). */
  close() {
    if (this.closed) return;
    this.closed = true;
    this.net.send({ k: 'bye', user: this.me } satisfies Wire);
    this.net.leave();
    this.peers.clear();
  }

  private async onMessage(m: Wire, from: PeerId) {
    switch (m.k) {
      case 'hello': {
        // every phone on the farm must run the same rules, or the copies drift apart
        if (this.build && m.build !== this.build) {
          const reason = newerBuild(this.build, m.build)
            ? `${UPDATE}${this.me}’s game is newer (v${this.build}) than yours (v${m.build ?? 'older'}). Update to join the farm.`
            : `${this.me}’s game is older (v${this.build}) than yours (v${m.build}). Ask ${this.me} to refresh the game, then try again.`;
          this.net.send({ k: 'deny', reason } satisfies Wire, from);
          return;
        }
        if (m.v !== NET_VERSION || m.game !== this.sim.state().formatVersion + '') {
          this.net.send({ k: 'deny', reason: `${UPDATE}Your game and the host’s are different versions — please refresh both to update` } satisfies Wire, from);
          return;
        }
        if (this.peers.has(from)) { this.sendState(from); return; }
        if (this.pulling.has(from) || this.admitting.has(from)) return;
        // decided once (it may ask the host a question), however many hellos come in meanwhile
        this.admitting.add(from);
        const why = await this.hooks.admit(m).finally(() => this.admitting.delete(from));
        if (this.closed) return;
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
        if (!p) { this.forgotten(from); return; }
        if (!m.c || HOST_ONLY.has(m.c.type)) return;
        // sent again because the first try seemed lost: do it once only
        const seen = this.seenSeq.get(p.user) ?? new Set<number>();
        this.seenSeq.set(p.user, seen);
        if (seen.has(m.seq)) return;
        seen.add(m.seq);
        if (seen.size > 600) for (const q of seen) { if (q < m.seq - 500) seen.delete(q); }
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
      case 'resync': if (this.peers.has(from)) this.sendState(from, true); else this.forgotten(from); return;
      case 'alive': if (!this.peers.has(from)) this.forgotten(from); return;
      case 'need': {
        // a guest lost some ticks on the way: send them again, or a fresh copy if they're too old
        if (!this.peers.has(from)) { this.forgotten(from); return; }
        if (typeof m.t !== 'number') return;
        const now = this.sim.state().tick;
        if (m.t >= now) return;
        if (!this.sent.has(m.t)) { this.sendState(from, true); return; }
        for (let t = m.t; t < now && t < m.t + 200; t++) { const c = this.sent.get(t); if (c) this.net.send({ k: 'b', t, c } satisfies Wire, from); }
        return;
      }
      case 'emote': {
        const p = this.peers.get(from);
        if (!p || !EMOTE_OK.test(m.e)) return;
        this.hooks.emote?.(p.user, m.e);
        for (const id of this.peers.keys()) if (id !== from) this.net.send({ k: 'emote', by: p.user, e: m.e } satisfies Wire, id);
        return;
      }
      case 'chat': {
        // a guest said something: stamped with their name here (not theirs to choose), and passed round
        const p = this.peers.get(from), t = chatText(m.text);
        if (!p || !t) return;
        const c: ChatMsg = { by: p.user, at: typeof m.at === 'number' && Number.isFinite(m.at) ? m.at : Date.now(), text: t };
        this.hooks.chat?.(c);
        for (const id of this.peers.keys()) if (id !== from) this.net.send({ k: 'chat', ...c } satisfies Wire, id);
        return;
      }
      case 'walk': case 'bonk': {
        const p = this.peers.get(from);
        if (!p || !footOk(m)) return;
        const f = { ...m, by: p.user } as FootMsg;
        this.hooks.foot?.(f);
        for (const id of this.peers.keys()) if (id !== from) this.net.send(f satisfies Wire, id);
        return;
      }
      case 'bye': this.dropPeer(from); return;
      case 'host': {
        // two hosts of one farm (opened at once, or one woke up from sleep): the stronger keeps it
        if (m.user === this.me && from === this.net.selfId) return;
        if (claimWins(m, { user: this.me, at: this.since, n: this.peers.size })) this.hooks.yield?.(m.user);
        else this.claim(from);
        return;
      }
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
  /** A phone that plays on as our guest, but we let it go (a blip on the line): tell it, so it says hello again. */
  private forgotten(from: PeerId) {
    if (this.admitting.has(from) || this.pulling.has(from)) return;
    this.net.send({ k: 'drop' } satisfies Wire, from);
  }
  private admitPeer(from: PeerId, user: string) {
    // one seat per farmer: an older connection of the same user is dropped
    for (const [id, p] of this.peers) if (p.user === user) this.peers.delete(id);
    this.peers.set(from, { user });
    this.heardAt.set(from, this.now());
    this.seenSeq.delete(user);                                           // a new connection numbers its actions afresh
    this.expect.delete(user);
    this.sendState(from);
    const log = this.hooks.chatLog?.().slice(-CHAT_LOG);
    if (log?.length) this.net.send({ k: 'chatlog', m: log } satisfies Wire, from);
    this.onlineChanged();
  }
  private sendState(to: PeerId, resync = false) {
    const s = this.sim.state();
    const info = this.hooks.saveInfo();
    this.net.send({ k: 'state', tick: s.tick, json: JSON.stringify(s), rev: info.rev, lineage: info.lineage, host: this.me, resync, build: this.build } satisfies Wire, to);
  }
  private dropPeer(id: PeerId) {
    const p = this.peers.get(id);
    this.heardAt.delete(id);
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
  private retired = false;
  private lastBundle = Date.now();
  private lastAlive = 0;
  private lastNeed = 0;
  private lastResync = 0;
  private lastRejoin = 0;
  /** the host that let us go for going quiet (we rejoin it) */
  private droppedBy: PeerId | null = null;
  /** the host's user name (from its state message) */
  hostUser = '';
  /** probing (opening a farm): others looking for the farm too, and when we started */
  private probers = new Map<PeerId, { user: string; at: number }>();
  private readonly probeAt = Date.now();
  private probeTimer: ReturnType<typeof setInterval> | null = null;
  private heard = false;
  /** another phone that says it runs this farm (not our host), and when we heard it */
  private otherHost: { id: PeerId; at: number } | null = null;
  users: string[] = [];
  constructor(private net: Transport, private sim: NetSim | null, readonly me: string, private hello: Hello, private hooks: GuestHooks, readonly code: string,
    opts: { probe?: number } = {}) {
    net.onMessage((m: Wire, from) => { if (!this.retired) this.onMessage(m, from); });
    net.onPeer(id => {
      if (this.retired) return;
      if (!this.host) this.net.send(this.hello, id);
      if (this.probeTimer) this.net.send({ k: 'probe', user: this.me, at: this.probeAt } satisfies Wire, id);
    }, id => {
      if (this.retired) return;
      this.probers.delete(id);
      if (id === this.host) this.lostHost();
    });
    this.net.send(hello);
    this.helloTimer = setInterval(() => { if (!this.host) this.net.send(this.hello); }, 1500);
    // opening a farm: if nobody answers within `probe` ms (and nobody who looked first is still looking), run it ourselves
    if (opts.probe !== undefined && hooks.alone) {
      const quiet = opts.probe;
      this.net.send({ k: 'probe', user: this.me, at: this.probeAt } satisfies Wire);
      this.probeTimer = setInterval(() => {
        if (this.started || this.heard) { this.stopProbe(); return; }
        if (Date.now() - this.probeAt < quiet) return;
        const first = [...this.probers.values()].every(p => p.at > this.probeAt || (p.at === this.probeAt && p.user > this.me));
        if (first) { this.stopProbe(); this.hooks.alone!(); }
      }, 250);
    }
  }
  private stopProbe() { if (this.probeTimer) { clearInterval(this.probeTimer); this.probeTimer = null; } }
  /** Connected to a host that is running the farm. */
  get connected() { return !!this.host; }
  get transport() { return this.net; }
  /** Stop being a guest without leaving the room (we are taking the farm over on this transport). */
  retire(): Transport {
    this.retired = true;
    this.stopProbe();
    if (this.helloTimer) { clearInterval(this.helloTimer); this.helloTimer = null; }
    for (const w of this.waiters.values()) w.done('The farm is changing hands — try again');
    this.waiters.clear();
    return this.net;
  }
  /** The host is gone: keep our copy, look for (or become) the next one. */
  private lostHost() {
    if (!this.host) return;
    const old = this.hostUser;
    // a host that only went quiet is told we moved on
    this.net.send({ k: 'bye', user: this.me } satisfies Wire, this.host);
    const was = this.host;
    this.host = null;
    this.bundles.clear(); this.hashes.clear();
    for (const w of this.waiters.values()) w.done('Reconnecting…');
    this.waiters.clear();
    // another phone runs the farm already (two hosts settled on one): join it straight away
    if (this.hostNearby && this.otherHost!.id !== was) this.net.send(this.hello, this.otherHost!.id);
    this.hooks.hostLost(old);
  }
  /** Another phone said lately that it runs this farm: no need to take it over, join that one. */
  get hostNearby() { return !!this.otherHost && Date.now() - this.otherHost.at < 8000; }
  /** The game is ready to run the farm (after start()). */
  attach(sim: NetSim) { this.sim = sim; for (const [c, old] of this.heardChat.splice(0)) this.hearChat(c, old); }
  /** Chat lines that came before the game was ready to show them (the newcomer's history comes with the farm). */
  private heardChat: [ChatMsg, boolean][] = [];
  private hearChat(c: ChatMsg, old: boolean) {
    if (!this.sim || !this.hooks.chat) { if (this.heardChat.length < CHAT_LOG * 2) this.heardChat.push([c, old]); return; }
    this.hooks.chat(c, old);
  }

  submit(c: Command): Promise<string | null> {
    const seq = ++this.seq;
    return new Promise(done => {
      this.waiters.set(seq, { done, c, at: Date.now() });
      if (this.host) this.net.send({ k: 'cmd', seq, c } satisfies Wire, this.host);
      else done('Not connected to the host');
    });
  }

  /** Run the ticks we have bundles for; catches up faster when behind. */
  pump(ms: number, tickMs = TICK_MS_NET, now = Date.now()): number {
    if (!this.sim || !this.started || this.retired) return 0;
    if (this.host && now - this.lastBundle > HOST_STALL_MS) { this.lostHost(); return 0; }
    if (!this.host) return 0;
    if (now - this.lastAlive >= ALIVE_MS) { this.lastAlive = now; this.net.send({ k: 'alive' } satisfies Wire, this.host); }
    // an action the farm hasn't done yet may have been lost on the way: send it again (the host does it once only)
    for (const [seq, w] of this.waiters) {
      if (!w.c || w.c.type === 'pose' || now - (w.at ?? now) < RESEND_MS) continue;
      w.at = now;
      // still nothing after many tries: it was likely done during a fresh copy of the farm, which shows the truth
      if ((w.tries = (w.tries ?? 0) + 1) > 8) { this.waiters.delete(seq); w.done(null); continue; }
      this.net.send({ k: 'cmd', seq, c: w.c } satisfies Wire, this.host);
    }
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
      else {
        const stuck = now - this.waitingSince;
        // a tick lost on the way (a poor link drops a message now and then): ask for it again, then for a fresh copy
        if (stuck > NEED_MS && now - this.lastNeed > NEED_MS) { this.lastNeed = now; this.net.send({ k: 'need', t: this.sim.state().tick } satisfies Wire, this.host); }
        if (stuck > RESYNC_MS && now - this.lastResync > RESYNC_MS) { this.lastResync = now; this.syncing = true; this.net.send({ k: 'resync' } satisfies Wire, this.host); }
        if (stuck > REJOIN_MS && now - this.lastRejoin > REJOIN_MS) { this.lastRejoin = now; this.net.send(this.hello, this.host); }
        if (stuck > STUCK_MS) { this.waitingSince = 0; this.lostHost(); return 0; }
        if (!this.isWaiting && stuck > 2500) { this.isWaiting = true; this.hooks.waiting?.(true); }
      }
    } else this.waitingSince = 0;
    // a resync answer that never came: allow another
    if (this.syncing && now - this.lastResync > RESYNC_MS * 2) this.syncing = false;
    if (n && this.isWaiting) { this.isWaiting = false; this.waitingSince = 0; this.hooks.waiting?.(false); }
    return n;
  }
  get alpha() { return Math.min(1, this.acc / TICK_MS_NET); }

  emote(e: string) { if (this.host) this.net.send({ k: 'emote', by: this.me, e } satisfies Wire, this.host); this.hooks.emote?.(this.me, e); }
  /** Say something to everyone on the farm (through the host). */
  chat(text: string) {
    const t = chatText(text); if (!t) return;
    const m: ChatMsg = { by: this.me, at: Date.now(), text: t };
    if (this.host) this.net.send({ k: 'chat', ...m } satisfies Wire, this.host);
    this.hooks.chat?.(m);
  }
  foot(m: FootMsg) { if (this.host && this.connected) this.net.send({ ...m, by: this.me } satisfies Wire, this.host); }
  /** Send our own copy to the host (it asked with pull). */
  sendMirror(json: string, rev: number, lineage: [number, string][]) { if (this.host) this.net.send({ k: 'mirror', json, rev, lineage } satisfies Wire, this.host); }

  close() {
    this.retire();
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
        this.syncing = true; this.lastResync = Date.now();
        this.hooks.syncing?.();
        this.net.send({ k: 'resync' } satisfies Wire, this.host);
      }
    }
  }

  private onMessage(m: Wire, from: PeerId) {
    switch (m.k) {
      case 'state': {
        // only from our host, or from whoever runs the farm now when we have none
        if (this.host && from !== this.host) return;
        // a host on another version of the game: its farm would run by other rules here — don't join it
        if (!this.started && this.hello.build && m.build !== this.hello.build) {
          if (newerBuild(m.build, this.hello.build)) this.hooks.denied(`${UPDATE}${m.host}’s game is newer (v${m.build}) than yours (v${this.hello.build}). Update to join the farm.`);
          else this.hooks.denied(`${m.host}’s game is older (v${m.build ?? 'older'}) than yours (v${this.hello.build}). Ask ${m.host} to refresh the game, then try again.`);
          this.net.send({ k: 'bye', user: this.me } satisfies Wire, from);
          this.retire();
          return;
        }
        const s = JSON.parse(m.json) as GameState;
        const fresh = this.host !== from, sameHost = from === this.droppedBy;
        this.droppedBy = null;
        this.host = from;
        if (this.otherHost?.id === from) this.otherHost = null;            // that's our host now, not another one
        this.hostUser = m.host;
        this.lastBundle = Date.now();
        this.stopProbe();
        if (fresh) { this.bundles.clear(); this.hashes.clear(); }
        for (const t of [...this.bundles.keys()]) if (t < m.tick) this.bundles.delete(t);
        for (const t of [...this.hashes.keys()]) if (t <= m.tick) this.hashes.delete(t);
        this.syncing = false;
        if (!this.started) {
          this.started = true;
          this.hooks.start(s, m);
        } else {
          this.sim?.setState(s);
          if (fresh && !sameHost) this.hooks.hostFound?.(m.host);
        }
        return;
      }
      case 'deny': if (!this.started) { if (this.helloTimer) clearInterval(this.helloTimer); this.stopProbe(); this.hooks.denied(m.reason); } return;
      case 'b': if (from === this.host) { this.bundles.set(m.t, m.c); this.lastBundle = Date.now(); } return;
      case 'h': if (from === this.host) this.hashes.set(m.t, m.h); return;
      case 'saved': if (from === this.host) this.hooks.saved?.(m.rev, m.lineage); return;
      case 'emote': this.hooks.emote?.(m.by, m.e); return;
      case 'chat': { if (from !== this.host) return; const c = { by: m.by, at: m.at, text: m.text }; if (chatOk(c)) this.hearChat(c, false); return; }
      case 'chatlog': if (from === this.host && Array.isArray(m.m)) for (const c of m.m.slice(-CHAT_LOG)) if (chatOk(c)) this.hearChat({ by: c.by, at: c.at, text: c.text }, true); return;
      case 'walk': case 'bonk': if (from === this.host && footOk(m)) this.hooks.foot?.(m); return;
      case 'bye': this.probers.delete(from); if (from === this.host) this.lostHost(); return;
      case 'drop': {
        // the host let us go while we were quiet (asleep, hidden): same host, so just say hello again for a fresh copy
        if (from !== this.host) return;
        this.host = null; this.droppedBy = from;
        this.bundles.clear(); this.hashes.clear();
        for (const w of this.waiters.values()) w.done('Reconnecting…');
        this.waiters.clear();
        this.net.send(this.hello, from);
        return;
      }
      case 'host':
        this.heard = true; this.stopProbe();
        if (from !== this.host) this.otherHost = { id: from, at: Date.now() };
        if (!this.host) this.net.send(this.hello, from);
        return;
      case 'probe': if (m.user !== this.me) this.probers.set(from, { user: m.user, at: m.at }); return;
      case 'pull': if (!this.started || from === this.host) { this.host = from; this.hooks.pull?.(m.farmId); } return;
      default: return;
    }
  }
}

export type Session = HostSession | GuestSession;
