// Mud holes: a few soft patches between the fields; heavy or slow machines sink and are stuck
// for good until another machine tows them out (or a neighbour does, for a fee).
import { describe, expect, it } from 'vitest';
import { createFarm, type GameState, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { FIELDS, inRect, onRoad } from '../src/data/map';
import { attach, trailOf } from '../src/sim/vehicles';
import { activeMud, allMud, clearOfMud, mudAt, TOW_CLEAR, TOW_FEE } from '../src/sim/mud';
import { MACHINES } from '../src/data/machines';
import { Predictor } from '../src/net/predict';
import { hashState } from '../src/sim/hash';
import type { Command } from '../src/sim/commands';

const ME = 'yumpri', FRIEND = 'vortex';
const farm = (id = 'mudfarm') => createFarm({ farmId: id, name: 'M', owner: ME });
const byModel = (s: GameState, m: string) => s.vehicles.find(v => v.model === m)!;
const run = (s: GameState, n: number, cmds: () => Command[] = () => []) => { for (let i = 0; i < n; i++) step(s, cmds()); };
const gas = (v: Vehicle, throttle = 100): Command[] => [{ type: 'drive', by: ME, vehicle: v.id, steer: 0, throttle }];

/** Park a machine a few metres short of a dry-day hole, facing straight into it. */
function lineUp(s: GameState, v: Vehicle, back = 12) {
  const p = activeMud(s)[0];
  v.pos = { x: p.x - back, y: p.y }; v.dir = { x: 1, y: 0 }; v.speed = 0;
  return p;
}
function hitch(s: GameState, t: Vehicle, i: Vehicle) {
  const off = trailOf(t.model, i.model);
  i.pos = { x: t.pos.x - t.dir.x * off, y: t.pos.y - t.dir.y * off }; i.dir = { ...t.dir };
  attach(s, t, i);
}

describe('mud holes', () => {
  it('a handful of holes on the grass between fields, the same on every phone of a farm', () => {
    const a = allMud('mudfarm'), b = allMud('otherfarm');
    expect(a.length).toBe(12);
    expect(a.filter(p => p.wet)).toHaveLength(4);
    expect(JSON.stringify(allMud('mudfarm'))).toBe(JSON.stringify(a));
    expect(JSON.stringify(b)).not.toBe(JSON.stringify(a));
    for (const p of a) {
      expect(onRoad(p.x, p.y, p.r)).toBe(false);
      expect(FIELDS.some(f => inRect(p.x, p.y, f.rect, p.r * 0.5))).toBe(false);
    }
    // dry days: only the 8 lasting holes
    const s = farm();
    expect(activeMud(s)).toHaveLength(8);
  });

  it('a heavy rig that crawls in sinks and is stuck for good: gas only spins the wheels', () => {
    const s = farm(), t = byModel(s, 't_rusty'), tr = byModel(s, 'tr_small');
    const p = lineUp(s, t);
    hitch(s, t, tr);
    tr.tank = { good: 'wheat', litres: 6000 };
    step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
    run(s, 200, () => gas(t));
    expect(t.mud?.stuck).toBe(true);
    expect(drainEvents().some(e => e.k === 'stuck')).toBe(true);
    // no way out by itself: forward, reverse, low gear, emptying the trailer
    const at = { ...t.pos };
    run(s, 50, () => gas(t));
    step(s, [{ type: 'gear', by: ME, vehicle: t.id, gear: 'L' }]);
    run(s, 50, () => gas(t, -100));
    tr.tank = { litres: 0 };
    run(s, 50, () => gas(t));
    expect(t.pos).toEqual(at);
    expect(t.mud?.stuck).toBe(true);
    expect(mudAt(s, t.pos.x, t.pos.y) ?? mudAt(s, tr.pos.x, tr.pos.y)).toBeTruthy();
    void p;
    // and no hired driver will take it
    expect(step(s, [{ type: 'autoDrive', by: ME, vehicle: t.id }])[0]).toMatch(/stuck/);
  });

  it('a light, empty tractor at a steady pace slogs through', () => {
    const s = farm(), t = byModel(s, 't_rusty');
    const p = lineUp(s, t, 25);
    step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
    run(s, 160, () => gas(t));
    expect(t.pos.x).toBeGreaterThan(p.x + p.r);
    expect(t.mud?.stuck ?? false).toBe(false);
  });

  it('a strong enough tractor tows it out; a weak one just strains on the rope', () => {
    const s = farm(), t = byModel(s, 't_rusty');
    const p = lineUp(s, t, 0);
    t.mud = { depth: 1, stuck: true };
    // the farm's old combine is too heavy for Old Rusty, but Rusty is light enough for most tractors
    s.money = 1e6;
    step(s, [{ type: 'buyMachine', by: ME, model: 't_small' }]);
    const helper = byModel(s, 't_small');
    helper.pos = { x: p.x + 9, y: p.y }; helper.dir = { x: 1, y: 0 };
    step(s, [{ type: 'enterDrive', by: ME, vehicle: helper.id }]);
    expect(step(s, [{ type: 'tow', by: ME, vehicle: helper.id, on: true }])).toEqual([null]);
    expect(helper.tow?.to).toBe(t.id);
    run(s, 400, () => gas(helper));
    expect(t.mud).toBeUndefined();
    expect(helper.tow).toBeUndefined();
    expect(mudAt(s, t.pos.x, t.pos.y)).toBeUndefined();
    // dragged well clear, not left on the rim to roll straight back in
    expect(Math.hypot(t.pos.x - p.x, t.pos.y - p.y)).toBeGreaterThanOrEqual(p.r + MACHINES[t.model].length / 2 + TOW_CLEAR - 0.01);
    expect(clearOfMud(s, t)).toBe(true);
    expect(drainEvents().some(e => e.k === 'towedOut' && e.coins === 0)).toBe(true);

    // the other way round: Rusty can't shift the old combine
    const h = byModel(s, 'h_starter');
    h.pos = { x: p.x, y: p.y }; h.dir = { x: 1, y: 0 }; h.mud = { depth: 1, stuck: true };
    step(s, [{ type: 'exitDrive', by: ME, vehicle: helper.id }]);
    t.pos = { x: p.x + 11, y: p.y }; t.dir = { x: 1, y: 0 };
    step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
    expect(step(s, [{ type: 'tow', by: ME, vehicle: t.id, on: true }])).toEqual([null]);
    const at = { ...h.pos };
    run(s, 100, () => gas(t));
    expect(h.pos).toEqual(at);
    expect(h.mud?.stuck).toBe(true);
    drainEvents();
  });

  it('a friend sitting in the stuck machine (its moves come from their phone) is still dragged all the way out', () => {
    const s = farm(), t = byModel(s, 't_rusty');
    s.members.push(FRIEND);
    const p = lineUp(s, t, 0);
    s.money = 1e6;
    step(s, [{ type: 'buyMachine', by: ME, model: 't_small' }]);
    const helper = byModel(s, 't_small');
    helper.pos = { x: p.x + 9, y: p.y }; helper.dir = { x: 1, y: 0 };
    expect(step(s, [{ type: 'enterDrive', by: FRIEND, vehicle: t.id }, { type: 'enterDrive', by: ME, vehicle: helper.id }])).toEqual([null, null]);
    t.mud = { depth: 1, stuck: true };
    expect(step(s, [{ type: 'tow', by: ME, vehicle: helper.id, on: true }])).toEqual([null]);
    // the friend's phone keeps saying "still here, on the gas" from where it got stuck
    const stale = [t.pos.x, t.pos.y, 1, 0, 0, 0, 0, 0, 100, 0];
    const results: (string | null)[] = [];
    for (let i = 0; i < 400 && t.mud; i++) results.push(...step(s, [...gas(helper), { type: 'pose', by: FRIEND, vehicle: t.id, p: stale }]));
    expect(results.every(r => r === null)).toBe(true);
    expect(t.mud).toBeUndefined();
    expect(clearOfMud(s, t)).toBe(true);
    expect(Math.hypot(t.pos.x - p.x, t.pos.y - p.y)).toBeGreaterThan(p.r + 3);
    // free again: the friend's next pose from where the farm left it is taken as given
    const next = [t.pos.x + 0.1, t.pos.y, 1, 0, 1, 0, 0, 0, 100, 0];
    expect(step(s, [{ type: 'pose', by: FRIEND, vehicle: t.id, p: next }])).toEqual([null]);
    expect(t.pos.x).toBeCloseTo(next[0], 5);
    drainEvents();
  });

  it('on a friend\'s phone, a machine on a tow rope is drawn and sent where the farm has dragged it', () => {
    const s = farm(), t = byModel(s, 't_rusty');
    s.members.push(FRIEND);
    lineUp(s, t, 0);
    step(s, [{ type: 'enterDrive', by: FRIEND, vehicle: t.id }]);
    t.mud = { depth: 0, stuck: false, towed: true };
    const sent: Command[] = [];
    const pred = new Predictor(FRIEND, c => sent.push(c), () => 0);
    pred.setInput(0, 100);
    pred.update(s, 100);
    t.pos = { x: t.pos.x + 2, y: t.pos.y };   // the rope pulled it on the farm
    pred.update(s, 100);
    const last = sent[sent.length - 1] as Extract<Command, { type: 'pose' }>;
    expect([last.p[0], last.p[1]]).toEqual([t.pos.x, t.pos.y]);
    expect(pred.view(s).vehicles.find(v => v.id === t.id)!.pos).toEqual(t.pos);
    expect(pred.local(t.id)).toBeNull();
  });

  it('pulled out backwards with its driver helping (reverse), it comes away from the hole, not back in', () => {
    // both ways round in a live session: the friend in the stuck cab, or the friend on the rope
    for (const friendStuck of [true, false]) {
      const s = farm(), t = byModel(s, 't_rusty');
      s.members.push(FRIEND);
      const p = lineUp(s, t, 0);   // facing into the hole (+x)
      s.money = 1e6;
      step(s, [{ type: 'buyMachine', by: ME, model: 't_small' }]);
      const helper = byModel(s, 't_small');
      helper.pos = { x: p.x - 9, y: p.y }; helper.dir = { x: -1, y: 0 };   // behind it, facing away
      const [stuckBy, towBy] = friendStuck ? [FRIEND, ME] : [ME, FRIEND];
      expect(step(s, [{ type: 'enterDrive', by: stuckBy, vehicle: t.id }, { type: 'enterDrive', by: towBy, vehicle: helper.id }])).toEqual([null, null]);
      t.mud = { depth: 1, stuck: true };
      expect(step(s, [{ type: 'tow', by: towBy, vehicle: helper.id, on: true }])).toEqual([null]);
      const sent: Command[] = [];
      const pred = new Predictor(FRIEND, c => sent.push(c), () => 0);
      // whoever is in the stuck cab helps the way the rope pulls (reverse) the whole time, and the tower drives on
      pred.setInput(0, friendStuck ? -100 : 100);
      const tick = () => {
        pred.update(s, 100);
        const cmds = sent.splice(0);
        step(s, [...cmds, ...(friendStuck ? gas(helper) : gas(t, -100))]);
      };
      let out = -1;
      for (let i = 0; i < 600 && out < 0; i++) { tick(); if (!t.mud) out = i; }
      expect(out).toBeGreaterThanOrEqual(0);
      expect(clearOfMud(s, t)).toBe(true);
      for (let i = 0; i < 80; i++) tick();   // 8 more seconds, still on the gas
      expect(t.mud?.stuck ?? false).toBe(false);
      expect(t.pos.x).toBeLessThan(p.x - p.r);   // came away on the side it was pulled to
      drainEvents();
    }
  });

  it('a rope that comes off half way leaves the machine stuck again (a rope or a neighbour can still free it), never frozen', () => {
    const s = farm(), t = byModel(s, 't_rusty');
    const p = lineUp(s, t, 0);
    t.mud = { depth: 1, stuck: true };
    s.money = 1e6;
    step(s, [{ type: 'buyMachine', by: ME, model: 't_small' }]);
    const helper = byModel(s, 't_small');
    helper.pos = { x: p.x + 9, y: p.y }; helper.dir = { x: 1, y: 0 };
    step(s, [{ type: 'enterDrive', by: ME, vehicle: helper.id }]);
    step(s, [{ type: 'tow', by: ME, vehicle: helper.id, on: true }]);
    for (let i = 0; i < 400 && !t.mud?.towed; i++) step(s, gas(helper));
    expect(t.mud?.towed).toBe(true);
    // the tower's driver gets out mid-pull
    step(s, [{ type: 'exitDrive', by: ME, vehicle: helper.id }]);
    expect(t.mud).toEqual({ depth: 1, stuck: true });
    expect(step(s, [{ type: 'callTow', by: ME, vehicle: t.id }])).toEqual([null]);
    expect(t.mud).toBeUndefined();

    // untied on firm ground (dragged past the rim, not yet clear): it's simply free
    const u = farm('mudfarm'), r = byModel(u, 't_rusty');
    const q = lineUp(u, r, 0);
    r.pos = { x: q.x + q.r + 0.5, y: q.y };
    r.mud = { depth: 0, stuck: false, towed: true };
    step(u);
    expect(r.mud).toBeUndefined();
    drainEvents();
  });

  it('a neighbour pulls you out for a fee, even when money is short', () => {
    const s = farm(), t = byModel(s, 't_rusty');
    lineUp(s, t, 0);
    t.mud = { depth: 1, stuck: true };
    s.money = 100;
    expect(step(s, [{ type: 'callTow', by: ME, vehicle: t.id }])).toEqual([null]);
    expect(s.money).toBe(100 - TOW_FEE);
    expect(t.mud).toBeUndefined();
    expect(mudAt(s, t.pos.x, t.pos.y)).toBeUndefined();
    expect(step(s, [{ type: 'callTow', by: ME, vehicle: t.id }])[0]).toMatch(/isn’t stuck/);
    drainEvents();
  });

  it('hired drivers never get stuck, and two copies stay identical through a tow', () => {
    const s = farm(), t = byModel(s, 't_rusty');
    lineUp(s, t, 0);
    // no one in the cab: the hole does nothing
    run(s, 50);
    expect(t.mud).toBeUndefined();
    const a = farm('twin'), b = farm('twin');
    for (const x of [a, b]) {
      const r = byModel(x, 't_rusty'); lineUp(x, r, 6); x.money = 1e6;
      const tr = byModel(x, 'tr_small'); hitch(x, r, tr); tr.tank = { good: 'wheat', litres: 6000 };
      step(x, [{ type: 'enterDrive', by: ME, vehicle: r.id }]);
      run(x, 120, () => gas(r));
    }
    expect(hashState(a)).toBe(hashState(b));
    drainEvents();
  });
});
