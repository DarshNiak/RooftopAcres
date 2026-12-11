import { describe, expect, it } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { hashState } from '../src/sim/hash';
import { MemoryHub } from '../src/net/transport';
import { GuestSession, HostSession, NET_VERSION, type Hello, type NetSim } from '../src/net/session';
import type { Command } from '../src/sim/commands';
import { Predictor } from '../src/net/predict';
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
    hostLeft: () => events.push('hostLeft'),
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
    expect(q.events).toContain('hostLeft');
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
    const sent: Command[] = [];
    const pred = new Predictor(FRIEND, c => sent.push(c), () => 0);
    pred.setInput(0, 60);
    let ahead = 0;
    for (let i = 0; i < 40; i++) {
      pred.update(s, 100);
      // the farm hears about each move five steps late
      step(s, sent.length > 5 ? [sent.shift()!] : []);
      drainEvents();
      const job = s.jobs.find(j => j.fieldId === f1.id);
      const vj = pred.view(s).jobs.find(j => j.fieldId === f1.id);
      if (job && vj) ahead = Math.max(ahead, vj.mask.filter(Boolean).length - job.covered);
    }
    pred.setInput(0, 0);
    expect(ahead).toBeGreaterThan(5);
    while (sent.length) { step(s, [sent.shift()!]); drainEvents(); }
    const job = s.jobs.find(j => j.fieldId === f1.id)!;
    expect(job.covered).toBeGreaterThan(30);
    // nothing painted that the farm didn't work
    const vj = pred.view(s).jobs.find(j => j.id === job.id)!;
    expect(vj.mask.join('')).toBe(job.mask.join(''));
  });
});
