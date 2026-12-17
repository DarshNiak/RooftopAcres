import { describe, expect, it, vi } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { hashState } from '../src/sim/hash';
import { codeForFarm, MemoryHub } from '../src/net/transport';
import { CLAIM_TICKS, STUCK_MS, claimWins, footOk, GuestSession, HostSession, NET_VERSION, newerBuild, PEER_SILENT_MS, UPDATE, type FootMsg, type GuestHooks, type Hello, type NetSim } from '../src/net/session';
import type { Command } from '../src/sim/commands';
import { Predictor } from '../src/net/predict';
import type { Vehicle } from '../src/sim/state';
import { apply } from '../src/sim/commands';
import { attach } from '../src/sim/vehicles';

const OWNER = 'yumpri', FRIEND = 'vortex';

function farm(): GameState {
  const s = createFarm({ farmId: 'f1', name: 'Shared', owner: OWNER });
  s.members.push(FRIEND);
  return s;
}
/** A game's view of its sim: step + drain events (both copies live in one process here). */
function simOf(get: () => GameState, set: (s: GameState) => void): NetSim {
  return { state: get, setState: set, step: (cmds: Command[]) => { const r = step(get(), cmds); drainEvents(); return r; } };
}
const hello = (s: GameState, user = FRIEND): Hello => ({ k: 'hello', v: NET_VERSION, game: String(s.formatVersion), user, key: 'k', copies: [] });

function pair(opts: { admit?: (h: Hello) => string | null } = {}) {
  const hub = new MemoryHub();
  let hs = farm();
  const host = new HostSession(hub.join(), simOf(() => hs, s => { hs = s; }), OWNER, {
    admit: async h => opts.admit?.(h) ?? null,
    saveInfo: () => ({ rev: 3, lineage: [[3, OWNER]] }),
  }, 'ABCDE');
  let gs: GameState | null = null;
  const events: string[] = [];
  const guest = new GuestSession(hub.join(), null, FRIEND, hello(hs), {
    start: s => { gs = s; events.push('start'); },
    denied: r => events.push('denied:' + r),
    hostLost: old => events.push('hostLost:' + old),
  }, 'ABCDE');
  guest.attach(simOf(() => gs!, s => { gs = s; }));
  return { hub, host, guest, hs: () => hs, gs: () => gs, events };
}
/** Run both sides for n host ticks, delivering messages as they go. */
async function run(p: ReturnType<typeof pair>, n: number) {
  for (let i = 0; i < n; i++) {
    p.host.tick();
    p.hub.flush();
    await Promise.resolve();
    p.hub.flush();
    p.guest.pump(100);
  }
  for (let i = 0; i < 5; i++) { p.hub.flush(); await Promise.resolve(); p.guest.pump(100); }
}

describe('lockstep co-op (§18.1)', () => {
  it('a friend joins, both play, and the two farms stay identical', async () => {
    const p = pair();
    await run(p, 3);
    expect(p.events).toEqual(['start']);
    expect(p.gs()!.tick).toBeGreaterThan(0);
    // the host knows who is online (the farm does too, via the online command)
    expect(p.host.users).toEqual([OWNER, FRIEND]);
    await run(p, 2);
    expect(p.hs().online).toEqual([OWNER, FRIEND]);
    // both farmers act: the host starts a job, the friend drives the tractor
    const f1 = p.hs().fields.find(f => f.num === 1)!;
    const r1 = p.host.submit({ type: 'startJob', by: OWNER, kind: 'plough', fieldId: f1.id });
    const harvester = p.hs().vehicles.find(v => v.model === 't_rusty')!;
    void harvester;
    const r2 = p.guest.submit({ type: 'note', by: FRIEND, text: 'On my way!' });
    await run(p, 400);
    expect(await r1).toBeNull();
    expect(await r2).toBeNull();
    expect(p.hs().presence.notes.some(n => n.by === FRIEND)).toBe(true);
    // identical copies, tick for tick
    expect(p.gs()!.tick).toBe(p.hs().tick);
    expect(hashState(p.gs()!)).toBe(hashState(p.hs()));
    expect(JSON.stringify(p.gs())).toBe(JSON.stringify(p.hs()));
  });

  it('a guest acts only as themself and cannot send host-only commands', async () => {
    const p = pair();
    await run(p, 3);
    const r = p.guest.submit({ type: 'note', by: OWNER, text: 'pretending' });
    await run(p, 3);
    expect(await r).toBeNull();
    expect(p.hs().presence.notes.at(-1)!.by).toBe(FRIEND);
    const money = p.hs().money;
    void p.guest.submit({ type: 'catchUp', by: FRIEND, awayMs: 3 * 3600e3 });
    await run(p, 3);
    expect(p.hs().money).toBe(money);
  });

  it('the host refuses farmers who are not on the farm', async () => {
    const p = pair({ admit: h => h.user === FRIEND ? 'Not on this farm' : null });
    await run(p, 3);
    expect(p.events).toEqual(['denied:Not on this farm']);
    expect(p.gs()).toBeNull();
  });

  it('a desync is noticed by the hash and healed with a fresh copy', async () => {
    const p = pair();
    await run(p, 3);
    // something goes wrong on the guest's copy
    p.gs()!.money += 777;
    await run(p, 60);
    expect(p.gs()!.money).toBe(p.hs().money);
    expect(JSON.stringify(p.gs())).toBe(JSON.stringify(p.hs()));
  });

  it('when the host leaves, the guest is told; when the guest leaves, its cab is freed', async () => {
    const p = pair();
    await run(p, 3);
    const t = p.hs().vehicles.find(v => v.model === 't_rusty')!;
    void p.guest.submit({ type: 'enterDrive', by: FRIEND, vehicle: t.id });
    await run(p, 3);
    expect(p.hs().vehicles.find(v => v.id === t.id)!.drive?.by).toBe(FRIEND);
    p.guest.close();
    p.hub.flush();
    await run(p, 3);
    expect(p.hs().online).toEqual([OWNER]);
    expect(p.hs().vehicles.find(v => v.id === t.id)!.drive).toBeUndefined();

    const q = pair();
    await run(q, 3);
    q.host.close();
    q.hub.flush();
    expect(q.events).toContain('hostLost:' + OWNER);
  });

  it('a guest drives on its own phone: no waiting, and both farms still match', async () => {
    const p = pair();
    await run(p, 3);
    const t = p.hs().vehicles.find(v => v.model === 't_rusty')!;
    void p.guest.submit({ type: 'enterDrive', by: FRIEND, vehicle: t.id });
    await run(p, 3);
    const pred = new Predictor(FRIEND, c => { void p.guest.submit(c); }, () => 0);
    pred.setInput(30, 100);
    const start = { ...t.pos };
    // a laggy network: messages get through only every 4th frame
    for (let i = 0; i < 120; i++) {
      pred.update(p.gs()!, 100);
      p.host.tick();
      if (i % 4 === 3) { p.hub.flush(); await Promise.resolve(); p.hub.flush(); }
      p.guest.pump(100);
      // what the driver sees moves every frame, whatever the network does
      if (i > 2) expect(pred.active).toBe(true);
    }
    const mine = pred.view(p.gs()!).vehicles.find(v => v.id === t.id)!;
    expect(Math.hypot(mine.pos.x - start.x, mine.pos.y - start.y)).toBeGreaterThan(10);
    pred.setInput(0, 0);
    for (let i = 0; i < 40; i++) { pred.update(p.gs()!, 100); await run(p, 1); }
    pred.stop();
    await run(p, 10);
    const ht = p.hs().vehicles.find(v => v.id === t.id)!;
    // the host took the friend's moves as given (no physics of its own on that machine)
    expect(ht.drive?.remote).toBe(true);
    expect(Math.hypot(ht.pos.x - start.x, ht.pos.y - start.y)).toBeGreaterThan(10);
    expect(ht.pos).toEqual(pred.view(p.gs()!).vehicles.find(v => v.id === t.id)!.pos);
    expect(p.gs()!.tick).toBe(p.hs().tick);
    expect(JSON.stringify(p.gs())).toBe(JSON.stringify(p.hs()));
    // a pose for someone else's machine, or a teleport, is refused
    const r = p.guest.submit({ type: 'pose', by: FRIEND, vehicle: t.id, p: [ht.pos.x + 50, ht.pos.y, 1, 0, 0, 0, 0, 0, 0, 0] });
    await run(p, 6);
    expect(await r).toBe('Bad pose');
  });

  it('a guest sees the soil it works at once, and it matches what the farm records', () => {
    const s = farm();
    const t = s.vehicles.find(v => v.model === 't_rusty')!, pl = s.vehicles.find(v => v.model === 'p_small')!;
    const f1 = s.fields.find(f => f.num === 1)!;
    t.pos = { x: f1.rect.x + 6, y: f1.rect.y + 16 }; t.dir = { x: 1, y: 0 };
    attach(s, t, pl);
    expect(apply(s, { type: 'enterDrive', by: FRIEND, vehicle: t.id })).toBeNull();
    pl.lowered = true;
    expect(apply(s, { type: 'gear', by: FRIEND, vehicle: t.id, gear: 'L' })).toBeNull(); // ploughing: the low range
    const sent: Command[] = [];
    const pred = new Predictor(FRIEND, c => sent.push(c), () => 0);
    pred.setGear('L');
    pred.setInput(0, 100);
    const ploughed = (f: { cells?: number[] }) => (f.cells ?? []).filter(c => (c & 3) === 2).length;
    let ahead = 0;
    for (let i = 0; i < 60; i++) { // (a plough takes a few seconds to get going)
      pred.update(s, 100);
      // the farm hears about each move five steps late
      step(s, sent.length > 5 ? [sent.shift()!] : []);
      drainEvents();
      const vf = pred.view(s).fields.find(f => f.num === 1)!;
      ahead = Math.max(ahead, ploughed(vf) - ploughed(f1));
    }
    pred.setInput(0, 0);
    expect(ahead).toBeGreaterThan(5);
    while (sent.length) { step(s, [sent.shift()!]); drainEvents(); }
    expect(ploughed(f1)).toBeGreaterThan(30);
    // nothing painted that the farm didn't work
    pred.update(s, 100);
    const vf = pred.view(s).fields.find(f => f.num === 1)!;
    expect(vf.cells!.join('')).toBe(f1.cells!.join(''));
  });

  it('a crash the friend drives into shows on their phone at once, and the farm breaks the same machine the same way', () => {
    const s = farm();
    const a = s.vehicles.find(v => v.model === 't_rusty')!;
    const b: Vehicle = { ...JSON.parse(JSON.stringify(a)), id: s.nextId++, model: 't_small', pos: { x: 540, y: 500 }, dir: { x: 1, y: 0 }, user: undefined, implement: undefined };
    s.vehicles.push(b);
    if (a.implement !== undefined) { const i = s.vehicles.find(v => v.id === a.implement)!; i.attachedTo = undefined; a.implement = undefined; }
    a.pos = { x: 540, y: 520 }; a.dir = { x: 0, y: -1 };                // facing b's side, 20 m away
    expect(apply(s, { type: 'enterDrive', by: FRIEND, vehicle: a.id })).toBeNull();
    const sent: Command[] = [];
    const pred = new Predictor(FRIEND, c => sent.push(c), () => 0);
    const seen: { at: number; hits: { id: number; nx: number; ny: number }[] }[] = [];
    let frame = 0, wreckedAt = -1;
    pred.onCrash = hits => seen.push({ at: frame, hits });
    pred.setInput(0, 100);
    for (; frame < 120 && wreckedAt < 0; frame++) {
      pred.update(s, 100);
      step(s, sent.length > 5 ? [sent.shift()!] : []);                   // the farm hears each move five steps late
      if (drainEvents().some(e => e.k === 'wreck')) wreckedAt = frame;
    }
    expect(seen).toHaveLength(1);
    expect(wreckedAt).toBeGreaterThan(seen[0].at);                        // the friend saw it first
    expect(seen[0].hits).toEqual([{ id: b.id, nx: b.wreck!.nx, ny: b.wreck!.ny }]);   // the same machine, flung the same way
    expect(a.wreck).toBeUndefined();
  });

  it('a friend who goes quiet in a cab (phone locked, app hidden) loses the seat: the cab is freed; they come back on their own', async () => {
    let clock = 1_000_000;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const p = pair();
      await run(p, 3);
      const t = p.hs().vehicles.find(v => v.model === 't_rusty')!;
      expect(await (async () => { const r = p.guest.submit({ type: 'enterDrive', by: FRIEND, vehicle: t.id }); await run(p, 4); return r; })()).toBeNull();
      expect(p.hs().vehicles.find(v => v.id === t.id)!.drive?.by).toBe(FRIEND);
      // still there: the heartbeat keeps the seat while the host's clock runs on
      for (let i = 0; i < 20; i++) { clock += 1000; await run(p, 1); }
      expect(p.host.users).toContain(FRIEND);
      // the friend's phone goes to sleep: nothing from it any more
      for (let i = 0; i < 4; i++) { clock += PEER_SILENT_MS / 3; p.host.tick(); }
      p.host.tick();
      expect(p.host.users).toEqual([OWNER]);
      expect(p.hs().vehicles.find(v => v.id === t.id)!.drive).toBeUndefined();   // no lock, no name tag
      expect(p.hs().online).toEqual([OWNER]);
      // the phone wakes: told it was let go, it says hello again and is back on the farm (out of the cab)
      await run(p, 6);
      expect(p.host.users).toEqual([OWNER, FRIEND]);
      expect(p.events).not.toContain('hostLost:' + OWNER);
      expect(JSON.stringify(p.gs())).toBe(JSON.stringify(p.hs()));
    } finally { spy.mockRestore(); }
  });

  it('on a bad long-distance link, lost ticks are asked for again and lost actions are resent, done once only', async () => {
    let clock = 1_000_000;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const p = pair();
      await run(p, 3);
      const t = p.hs().vehicles.find(v => v.model === 't_rusty')!;
      // lose the next three bundles to the friend, and the friend's first try at getting in
      let bundles = 30, cmds = 1;
      p.hub.lose = (m: any) => (m.k === 'b' && bundles-- > 0) || (m.k === 'cmd' && m.c?.type === 'enterDrive' && cmds-- > 0);
      const r = p.guest.submit({ type: 'enterDrive', by: FRIEND, vehicle: t.id });
      const notes = p.hs().presence.notes.length;
      void p.guest.submit({ type: 'note', by: FRIEND, text: 'once' });
      for (let i = 0; i < 80; i++) { clock += 100; await run(p, 1); }
      expect(await r).toBeNull();
      expect(p.hs().vehicles.find(v => v.id === t.id)!.drive?.by).toBe(FRIEND);
      // a repeat of an action that did arrive is not done twice
      expect(p.hs().presence.notes.length).toBe(notes + 1);
      expect(p.gs()!.tick).toBe(p.hs().tick);
      expect(JSON.stringify(p.gs())).toBe(JSON.stringify(p.hs()));
      // the host never got the friend's note twice even though the friend resent it while stuck
      p.hub.lose = undefined;
      for (let i = 0; i < 20; i++) { clock += 100; await run(p, 1); }
      expect(p.hs().presence.notes.filter(n => n.text === 'once').length).toBe(1);
    } finally { spy.mockRestore(); }
  });

  it('a guest the host let go without it hearing (a blip on the line) is told, says hello again and plays on', async () => {
    let clock = 1_000_000;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const p = pair();
      await run(p, 3);
      // the host forgets the friend, and its "you were let go" is lost on the way
      p.hub.lose = (m: any) => m.k === 'drop';
      (p.host as any).dropPeer([...(p.host as any).peers.keys()][0]);
      expect(p.host.users).toEqual([OWNER]);
      p.hub.lose = undefined;
      for (let i = 0; i < 60; i++) { clock += 100; await run(p, 1); }
      expect(p.host.users).toEqual([OWNER, FRIEND]);
      expect(p.events).not.toContain('hostLost:' + OWNER);
      expect(p.gs()!.tick).toBe(p.hs().tick);
      expect(JSON.stringify(p.gs())).toBe(JSON.stringify(p.hs()));
    } finally { spy.mockRestore(); }
  });

  it('a guest that never gets the tick it needs, however it asks, asks to join afresh, then gives up on that host', async () => {
    let clock = 1_000_000;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const p = pair();
      await run(p, 3);
      // ticks keep coming, but every answer to "send that again" (and every fresh copy) is lost
      let hellos = 0;
      p.hub.lose = (m: any) => { if (m.k === 'hello') hellos++; return m.k === 'state' || (m.k === 'b' && m.t === p.gs()!.tick); };
      for (let i = 0; i < 160; i++) { clock += 100; await run(p, 1); }
      expect(hellos).toBeGreaterThan(0);                       // asked to join again after REJOIN_MS
      for (let i = 0; i < STUCK_MS / 100; i++) { clock += 100; await run(p, 1); }
      expect(p.events).toContain('hostLost:' + OWNER);          // then looks for (or becomes) the farm's runner
    } finally { spy.mockRestore(); }
  });

  it('phones on different versions of the game are not let onto one farm (and the older one is told to update)', async () => {
    expect(newerBuild('0.39.10', '0.39.9')).toBe(true);
    expect(newerBuild('0.39.6', '0.39.7')).toBe(false);
    expect(newerBuild('0.39.6', undefined)).toBe(true);
    const tryJoin = async (hostBuild: string, guestBuild: string) => {
      const hub = new MemoryHub();
      let hs = farm();
      const host = new HostSession(hub.join(), simOf(() => hs, x => { hs = x; }), OWNER, { admit: async () => null, saveInfo: () => ({ rev: 1, lineage: [] }) }, 'ABCDE', { build: hostBuild });
      const got: string[] = [];
      let gs: GameState | null = null;
      const guest = new GuestSession(hub.join(), null, FRIEND, { ...hello(hs), build: guestBuild }, { start: x => { gs = x; got.push('start'); }, denied: r => got.push(r), hostLost: () => {} }, 'ABCDE');
      guest.attach(simOf(() => gs!, x => { gs = x; }));
      for (let i = 0; i < 5; i++) { host.tick(); hub.flush(); await Promise.resolve(); hub.flush(); }
      return got;
    };
    const old = await tryJoin('0.39.7', '0.39.6');
    expect(old).toHaveLength(1);
    expect(old[0].startsWith(UPDATE)).toBe(true);
    expect(old[0]).toContain('newer (v0.39.7)');
    const newer = await tryJoin('0.39.6', '0.39.7');
    expect(newer[0].startsWith(UPDATE)).toBe(false);
    expect(newer[0]).toContain(`Ask ${OWNER} to refresh`);
    expect(await tryJoin('0.39.7', '0.39.7')).toEqual(['start']);
  });

  it('two phones that both ended up running the farm (their first "I run it" got lost) find each other within seconds', () => {
    const hub = new MemoryHub();
    hub.lose = (m: any) => m.k === 'host';
    let a = farm(), b = farm();
    const yielded: string[] = [];
    const hooks = (who: string) => ({ admit: async () => null, saveInfo: () => ({ rev: 1, lineage: [] as [number, string][] }), yield: () => yielded.push(who) });
    const A = new HostSession(hub.join(), simOf(() => a, x => { a = x; }), OWNER, hooks(OWNER), 'ABCDE');
    const B = new HostSession(hub.join(), simOf(() => b, x => { b = x; }), FRIEND, hooks(FRIEND), 'ABCDE');
    hub.flush();
    expect(yielded).toEqual([]);
    // the link recovers: the next "I run this farm" gets through and one of them hands over
    hub.lose = undefined;
    for (let i = 0; i < CLAIM_TICKS + 1 && !yielded.length; i++) { A.tick(); B.tick(); hub.flush(); }
    // only one of them hands over (it reloads and joins the other)
    expect(new Set(yielded).size).toBe(1);
  });

  it('a guest does not mistake its own host for another phone running the farm (so it takes over at once when the host leaves)', async () => {
    const p = pair();
    // the host says it runs the farm before its copy reaches the friend (as on a real network)
    (p.host as unknown as { claim(): void }).claim();
    await run(p, CLAIM_TICKS * 2 + 2);
    expect(p.guest.connected).toBe(true);
    expect(p.guest.hostNearby).toBe(false);
  });

  it('a farm worked out its own code the same on every phone; joining with it makes you one of its farmers (only the host can add you)', async () => {
    expect(codeForFarm('farm-123')).toBe(codeForFarm('farm-123'));
    expect(codeForFarm('farm-123')).not.toBe(codeForFarm('farm-124'));
    expect(codeForFarm('farm-123')).toMatch(/^[A-HJ-NP-Z2-9]{5}$/);
    const p = pair();
    await run(p, 3);
    // a guest can't add anyone itself
    void p.guest.submit({ type: 'codeJoin', by: FRIEND, user: 'stranger' });
    await run(p, 3);
    expect(p.hs().members).not.toContain('stranger');
    // the host lets in someone who joined with the code
    const r1 = p.host.submit({ type: 'codeJoin', by: OWNER, user: 'Newbie' });
    await run(p, 3);
    expect(await r1).toBeNull();
    expect(p.hs().members).toContain('newbie');
    expect(p.gs()!.members).toContain('newbie');
    // already on the farm: nothing changes
    const n = p.hs().members.length;
    const r2 = p.host.submit({ type: 'codeJoin', by: OWNER, user: FRIEND });
    await run(p, 2);
    expect(await r2).toBeNull();
    expect(p.hs().members.length).toBe(n);
  });

  it('the host asks about a joining farmer once, however many times they say hello meanwhile', async () => {
    const hub = new MemoryHub();
    let hs = farm();
    let asked = 0, answer: (r: string | null) => void = () => {};
    const host = new HostSession(hub.join(), simOf(() => hs, x => { hs = x; }), OWNER, {
      admit: () => { asked++; return new Promise(r => { answer = r; }); }, saveInfo: () => ({ rev: 1, lineage: [] }),
    }, 'ABCDE');
    const t = hub.join();
    for (let i = 0; i < 4; i++) { t.send(hello(hs)); hub.flush(); await Promise.resolve(); }
    expect(asked).toBe(1);
    answer(null);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(host.users).toContain(FRIEND);
  });

  it('the farm check (hash) notices a copy where someone else sits in a cab', () => {
    const s = farm(), t = structuredClone(s);
    const v = t.vehicles.find(v => v.model === 't_rusty')!;
    v.drive = { by: OWNER, steer: 0, throttle: 0 };
    expect(hashState(t)).not.toBe(hashState(s));
    const u = structuredClone(s); u.online = [OWNER, FRIEND];
    expect(hashState(u)).not.toBe(hashState(s));
  });

  it('a new host (after a hand-over) frees the old host’s cab at once', () => {
    const hub = new MemoryHub();
    let s = farm();
    const t = s.vehicles.find(v => v.model === 't_rusty')!;
    expect(apply(s, { type: 'enterDrive', by: OWNER, vehicle: t.id })).toBeNull();
    s.online = [OWNER, FRIEND];
    // the owner's phone (the host) left; the friend runs the farm now, nobody else to wait for
    const h = new HostSession(hub.join(), simOf(() => s, x => { s = x; }), FRIEND, { admit: async () => null, saveInfo: () => ({ rev: 1, lineage: [[1, FRIEND]] }) }, 'ABCDE');
    h.tick();
    expect(s.vehicles.find(v => v.id === t.id)!.drive).toBeUndefined();
    expect(s.online).toEqual([FRIEND]);
  });

  it('the farm stays up when the host leaves: the next farmer runs it, others carry on with them', async () => {
    const THIRD = 'kiwi';
    const hub = new MemoryHub();
    const base = farm(); base.members.push(THIRD);
    let hs = JSON.parse(JSON.stringify(base)) as GameState;
    const admit = { admit: async () => null, saveInfo: () => ({ rev: 1, lineage: [[1, OWNER]] as [number, string][] }) };
    const host = new HostSession(hub.join(), simOf(() => hs, s => { hs = s; }), OWNER, admit, 'ABCDE');
    const mk = (user: string) => {
      const box: { s: GameState | null; lost: string[]; found: string[] } = { s: null, lost: [], found: [] };
      const hooks: GuestHooks = { start: s => { box.s = s; }, denied: () => {}, hostLost: o => box.lost.push(o), hostFound: u => box.found.push(u) };
      const g = new GuestSession(hub.join(), null, user, hello(hs, user), hooks, 'ABCDE');
      g.attach(simOf(() => box.s!, s => { box.s = s; }));
      return { g, box };
    };
    const a = mk(FRIEND), b = mk(THIRD);
    const all = async (n: number, hosts: () => HostSession[], guests: () => GuestSession[]) => {
      for (let i = 0; i < n; i++) {
        for (const h of hosts()) h.tick();
        for (let k = 0; k < 3; k++) { hub.flush(); await Promise.resolve(); }
        for (const g of guests()) g.pump(100);
      }
    };
    await all(10, () => [host], () => [a.g, b.g]);
    expect(hs.online).toEqual([OWNER, FRIEND, THIRD]);
    const t = hs.vehicles.find(v => v.model === 't_rusty')!;
    void b.g.submit({ type: 'enterDrive', by: THIRD, vehicle: t.id });
    await all(5, () => [host], () => [a.g, b.g]);
    // the host closes the game
    host.close();
    hub.flush();
    expect(a.box.lost).toEqual([OWNER]);
    expect(b.box.lost).toEqual([OWNER]);
    // the first farmer still online runs it from their copy (as main.ts does)
    const online = a.box.s!.online.filter(u => u !== OWNER);
    expect(online[0]).toBe(FRIEND);
    let ns = a.box.s!;
    const nh = new HostSession(a.g.retire(), simOf(() => ns, s => { ns = s; }), FRIEND, admit, 'ABCDE', { expect: online.filter(u => u !== FRIEND) });
    await all(3, () => [nh], () => [b.g]);
    expect(b.box.found).toEqual([FRIEND]);
    // nobody lost their cab in the hand-over
    expect(ns.vehicles.find(v => v.id === t.id)!.drive?.by).toBe(THIRD);
    void b.g.submit({ type: 'note', by: THIRD, text: 'still here' });
    await all(150, () => [nh], () => [b.g]);
    expect(ns.online).toEqual([FRIEND, THIRD]);
    expect(ns.presence.notes.some(n => n.by === THIRD)).toBe(true);
    for (let i = 0; i < 6; i++) { hub.flush(); await Promise.resolve(); b.g.pump(100); }
    expect(JSON.stringify(b.box.s)).toBe(JSON.stringify(ns));
    // and the farm is still at the same code: a returning farmer joins the new host
    const back = mk(OWNER);
    await all(5, () => [nh], () => [b.g, back.g]);
    expect(back.box.s?.tick).toBe(ns.tick);
    expect(nh.users).toContain(OWNER);
  });

  it('opening a farm nobody is on: run it; two hosts of one farm settle on one', async () => {
    const hub = new MemoryHub(true);
    const s = farm();
    let alone = 0;
    const hooks: GuestHooks = { start: () => {}, denied: () => {}, hostLost: () => {}, alone: () => { alone++; } };
    const g = new GuestSession(hub.join(), null, FRIEND, hello(s), hooks, 'ABCDE', { probe: 0 });
    await new Promise(r => setTimeout(r, 400));
    expect(alone).toBe(1);
    g.close();
    // the stronger claim keeps the farm: more farmers, then the earlier start
    expect(claimWins({ user: 'b', at: 5, n: 1 }, { user: 'a', at: 1, n: 0 })).toBe(true);
    expect(claimWins({ user: 'b', at: 1, n: 0 }, { user: 'a', at: 5, n: 0 })).toBe(true);
    expect(claimWins({ user: 'b', at: 1, n: 0 }, { user: 'a', at: 1, n: 0 })).toBe(false);
    let yieldedA = '', yieldedB = '';
    let sa = farm(), sb = farm();
    const A = new HostSession(hub.join(), simOf(() => sa, x => { sa = x; }), OWNER, { admit: async () => null, saveInfo: () => ({ rev: 1, lineage: [] }), yield: u => { yieldedA = u; } }, 'ABCDE');
    await new Promise(r => setTimeout(r, 5));
    const B = new HostSession(hub.join(), simOf(() => sb, x => { sb = x; }), FRIEND, { admit: async () => null, saveInfo: () => ({ rev: 1, lineage: [] }), yield: u => { yieldedB = u; } }, 'ABCDE');
    expect(yieldedB).toBe(OWNER);
    expect(yieldedA).toBe('');
    A.close(); B.close();
  });
});

describe('farmers on foot in co-op (src/walk)', () => {
  it('a friend’s farmer reaches the host, and the host’s the friend, named by who really sent it; bad ones are dropped', async () => {
    const p = pair();
    await run(p, 3);
    const atHost: FootMsg[] = [], atGuest: FootMsg[] = [];
    (p.host as any).hooks.foot = (m: FootMsg) => atHost.push(m);
    (p.guest as any).hooks.foot = (m: FootMsg) => atGuest.push(m);
    const pose = [570, 668, 0, 1.2, 3, 0, 1, 0, 0, 0];
    // the friend claims to be the owner: the host names it by who really sent it
    p.guest.foot({ k: 'walk', by: OWNER, p: pose });
    p.guest.foot({ k: 'walk', by: FRIEND, p: [1, 2, 3] });                         // malformed
    p.guest.foot({ k: 'bonk', by: FRIEND, to: OWNER, vx: 2, vy: -1 });
    p.host.foot({ k: 'walk', by: OWNER, p: pose });
    await run(p, 2);
    expect(atHost).toEqual([{ k: 'walk', by: FRIEND, p: pose }, { k: 'bonk', by: FRIEND, to: OWNER, vx: 2, vy: -1 }]);
    expect(atGuest).toEqual([{ k: 'walk', by: OWNER, p: pose }]);
    // none of it touches the farm: both copies are still identical
    expect(JSON.stringify(p.gs())).toBe(JSON.stringify(p.hs()));
  });
  it('checks foot messages', () => {
    expect(footOk({ k: 'walk', by: 'a', p: [0, 0, 0, 0, 0, 0, 1, 0, 0, 0] })).toBe(true);
    expect(footOk({ k: 'walk', by: 'a', p: [0, 0, 0, 0, 0, 0, 1, 0, 0, NaN] })).toBe(false);
    expect(footOk({ k: 'bonk', by: 'a', to: 'b', vx: 1e3, vy: 0 })).toBe(false);
  });
});
