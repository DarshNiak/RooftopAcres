import { describe, expect, it } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { hashState } from '../src/sim/hash';
import { MemoryHub } from '../src/net/transport';
import { GuestSession, HostSession, NET_VERSION, type Hello, type NetSim } from '../src/net/session';
import type { Command } from '../src/sim/commands';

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
});
