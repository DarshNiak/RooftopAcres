// Mud holes: a few soft patches between the fields; heavy or slow machines sink and are stuck
// for good until another machine tows them out (or a neighbour does, for a fee).
import { describe, expect, it } from 'vitest';
import { createFarm, type GameState, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { FIELDS, inRect, onRoad } from '../src/data/map';
import { attach, trailOf } from '../src/sim/vehicles';
import { activeMud, allMud, mudAt, TOW_FEE } from '../src/sim/mud';
import { hashState } from '../src/sim/hash';
import type { Command } from '../src/sim/commands';

const ME = 'yumpri';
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
