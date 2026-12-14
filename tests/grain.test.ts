// Grain volume: tanks, trailers and hoppers hold so much; the combine's pipe; tipping; seed &
// fertiliser hoppers; fertilising; the farm's own old combine; heavy loads drag on the tractor.
import { breakdown } from '../src/sim/cells';
import { describe, expect, it } from 'vitest';
import { createFarm, FORMAT_VERSION, type GameState, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { MACHINES, FERT_PRICE } from '../src/data/machines';
import { attach, trailOf } from '../src/sim/vehicles';
import { SILO_SPOT, expectedYield, startJob } from '../src/sim/jobs';
import { migrate } from '../src/save/migrate';
import type { Command } from '../src/sim/commands';

const ME = 'yumpri';
const farm = () => createFarm({ farmId: 'g', name: 'G', owner: ME });
const byModel = (s: GameState, m: string) => s.vehicles.find(v => v.model === m)!;
const field = (s: GameState, n: number) => s.fields.find(f => f.num === n)!;
const run = (s: GameState, n: number, cmds: () => Command[] = () => []) => { for (let i = 0; i < n; i++) step(s, cmds()); };
const ok = (s: GameState, c: Command) => expect(step(s, [c])).toEqual([null]);

/** Hitch `i` behind tractor `t`, the way a player backs up to it. */
function hitch(s: GameState, t: Vehicle, i: Vehicle) {
  const off = trailOf(t.model, i.model);
  t.pos = { x: i.pos.x + i.dir.x * off, y: i.pos.y + i.dir.y * off };
  t.dir = { ...i.dir };
  attach(s, t, i);
}

describe('grain volume', () => {
  it('a new farm owns an old combine (Bill is still for hire) and its seeder comes full', () => {
    const s = farm();
    const h = byModel(s, 'h_starter');
    expect(h.kind).toBe('harvester');
    expect(h.tank).toEqual({ litres: 0 });
    expect(MACHINES.h_starter.price).toBe(0);
    expect(byModel(s, 's_small').tank!.litres).toBe(MACHINES.s_small.hopper);
    const f2 = field(s, 2);
    Object.assign(f2, { cells: undefined, state: 'READY', growth: 1 });
    expect(step(s, [{ type: 'hireContractor', by: ME, fieldId: f2.id }])).toEqual([null]);
  });

  it('old saves get the combine and full hoppers', () => {
    const s: any = JSON.parse(JSON.stringify(farm()));
    s.vehicles = s.vehicles.filter((v: Vehicle) => v.model !== 'h_starter');
    for (const v of s.vehicles) if (MACHINES[v.model].hopper) delete v.tank;
    s.formatVersion = 13;
    const m = migrate(s);
    expect(m.formatVersion).toBe(FORMAT_VERSION);
    expect(m.vehicles.filter(v => v.model === 'h_starter')).toHaveLength(1);
    expect(byModel(m, 's_small').tank!.litres).toBe(MACHINES.s_small.hopper);
    // a farm that already has a harvester gets no second one
    const again: any = JSON.parse(JSON.stringify(m)); again.formatVersion = 13;
    expect(migrate(again).vehicles.filter(v => v.kind === 'harvester')).toHaveLength(1);
  });

  it('a full combine stops cutting until grain comes out', () => {
    const s = farm(), h = byModel(s, 'h_starter'), f2 = field(s, 2);
    Object.assign(f2, { cells: undefined, state: 'READY', growth: 1 });
    h.pos = { x: f2.rect.x + 6, y: f2.rect.y + 6 }; h.dir = { x: 1, y: 0 };
    ok(s, { type: 'enterDrive', by: ME, vehicle: h.id });
    ok(s, { type: 'lowerTool', by: ME, vehicle: h.id, down: true });
    ok(s, { type: 'toolPower', by: ME, vehicle: h.id, on: true });
    h.tank = { good: 'wheat', litres: MACHINES.h_starter.tank! - 20 };
    drainEvents();
    run(s, 60, () => [{ type: 'drive', by: ME, vehicle: h.id, steer: 0, throttle: 60 }]);
    expect(drainEvents().some(e => e.k === 'full')).toBe(true);
    const cut = breakdown(f2).find(b => b.state === 'STUBBLE')?.n ?? 0;
    expect(cut).toBeGreaterThan(0);
    run(s, 30, () => [{ type: 'drive', by: ME, vehicle: h.id, steer: 0, throttle: 60 }]);
    expect(breakdown(f2).find(b => b.state === 'STUBBLE')?.n ?? 0).toBe(cut);
    expect(h.tank.litres).toBeLessThanOrEqual(MACHINES.h_starter.tank!);
    drainEvents();
  });

  it('the pipe pours into a trailer alongside — up to what the trailer holds — and the combine can keep going', () => {
    const s = farm(), h = byModel(s, 'h_starter'), tr = byModel(s, 'tr_small');
    h.pos = { x: 700, y: 600 }; h.dir = { x: 1, y: 0 };
    tr.pos = { x: 700, y: 606 }; tr.dir = { x: 1, y: 0 };
    ok(s, { type: 'enterDrive', by: ME, vehicle: h.id });
    expect(step(s, [{ type: 'pipe', by: ME, vehicle: h.id, on: true }])[0]).toMatch(/empty/);
    h.tank = { good: 'wheat', litres: 3000 };
    tr.tank = { good: 'wheat', litres: 4500 };
    ok(s, { type: 'pipe', by: ME, vehicle: h.id, on: true });
    run(s, 80);
    // the trailer took what it could hold (6 000 L), the rest stays in the combine
    expect(tr.tank.litres).toBe(MACHINES.tr_small.capacity);
    expect(h.tank.litres).toBe(3000 - 1500);
    // a different grain doesn't go in on top
    tr.tank = { good: 'barley', litres: 100 };
    run(s, 20);
    expect(tr.tank.litres).toBe(100);
    // nothing alongside and far from the silo: the pipe can't be swung out
    tr.pos = { x: 900, y: 900 };
    expect(step(s, [{ type: 'pipe', by: ME, vehicle: h.id, on: false }, { type: 'pipe', by: ME, vehicle: h.id, on: true }])[1]).toMatch(/beside a trailer/);
    drainEvents();
  });

  it('the pipe empties into the silo, and only when you ask', () => {
    const s = farm(), h = byModel(s, 'h_starter');
    h.pos = { ...SILO_SPOT }; h.dir = { x: 1, y: 0 };
    h.tank = { good: 'wheat', litres: 2000 };
    ok(s, { type: 'enterDrive', by: ME, vehicle: h.id });
    run(s, 30);
    expect(h.tank.litres).toBe(2000); // no longer automatic
    ok(s, { type: 'pipe', by: ME, vehicle: h.id, on: true });
    run(s, 70);
    expect(h.tank.litres).toBe(0);
    expect(s.storage.wheat).toBe(2000);
    expect(h.pipe).toBeUndefined();
    drainEvents();
  });

  it('a trailer tips its load into the silo', () => {
    const s = farm(), t = byModel(s, 't_rusty'), tr = byModel(s, 'tr_small');
    tr.pos = { x: SILO_SPOT.x + 4, y: SILO_SPOT.y }; tr.dir = { x: 1, y: 0 };
    hitch(s, t, tr);
    tr.tank = { good: 'wheat', litres: 5000 };
    ok(s, { type: 'enterDrive', by: ME, vehicle: t.id });
    ok(s, { type: 'tipTrailer', by: ME, vehicle: t.id });
    run(s, 50);
    expect(s.storage.wheat).toBe(5000);
    expect(tr.tank.litres).toBe(0);
    expect(tr.tipping).toBeUndefined();
    drainEvents();
  });

  it('sowing uses the seed hopper; empty, it stops; filling at the silo is free', () => {
    const s = farm(), t = byModel(s, 't_rusty'), sd = byModel(s, 's_small'), f1 = field(s, 1);
    Object.assign(f1, { cells: undefined, state: 'CULTIVATED', crop: null });
    sd.pos = { x: f1.rect.x + 4, y: f1.rect.y + 8 }; sd.dir = { x: 1, y: 0 };
    hitch(s, t, sd);
    t.pos = { x: t.pos.x, y: t.pos.y }; // the tractor is in front, on the field
    ok(s, { type: 'enterDrive', by: ME, vehicle: t.id });
    ok(s, { type: 'lowerTool', by: ME, vehicle: t.id, down: true });
    ok(s, { type: 'toolPower', by: ME, vehicle: t.id, on: true });
    const full = MACHINES.s_small.hopper!;
    run(s, 25, () => [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: 50 }]);
    const sown = () => (f1.cells ?? []).filter(c => (c & 3) === 3).length;
    expect(sown()).toBeGreaterThan(0);
    expect(sd.tank!.litres).toBeLessThan(full);
    expect(full - sd.tank!.litres).toBeCloseTo(sown() * 0.02, 5);
    // run dry: no more cells, and a hint to fill up
    sd.tank!.litres = 0;
    drainEvents();
    const covered = sown();
    run(s, 15, () => [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: 50 }]);
    expect(sown()).toBe(covered);
    expect(drainEvents().some(e => e.k === 'error' && /out of seed/.test(e.text))).toBe(true);
    // in the yard: fill up, no charge
    expect(step(s, [{ type: 'refill', by: ME, vehicle: t.id }])[0]).toMatch(/silo/);
    t.pos = { ...SILO_SPOT }; t.speed = 0;
    const m0 = s.money;
    ok(s, { type: 'refill', by: ME, vehicle: t.id });
    expect(sd.tank!.litres).toBe(MACHINES.s_small.hopper);
    expect(s.money).toBe(m0);
    drainEvents();
  });

  it('fertiliser is bought by the litre and a fertilised field yields 30% more', () => {
    const s = farm(), t = byModel(s, 't_rusty'), f1 = field(s, 1);
    s.money = 100000;
    ok(s, { type: 'buyMachine', by: ME, model: 'f_small' });
    const sp = byModel(s, 'f_small');
    expect(sp.tank!.litres).toBe(MACHINES.f_small.hopper);
    // fill up at the silo: pays for what goes in
    sp.tank!.litres = 40;
    sp.pos = { x: SILO_SPOT.x + 3, y: SILO_SPOT.y }; sp.dir = { x: 1, y: 0 };
    hitch(s, t, sp);
    ok(s, { type: 'enterDrive', by: ME, vehicle: t.id });
    const m0 = s.money;
    ok(s, { type: 'refill', by: ME, vehicle: t.id });
    expect(sp.tank!.litres).toBe(MACHINES.f_small.hopper);
    expect(m0 - s.money).toBe((MACHINES.f_small.hopper! - 40) * FERT_PRICE);
    ok(s, { type: 'exitDrive', by: ME, vehicle: t.id });
    // a hired hand spreads it on a sown field
    Object.assign(f1, { cells: undefined, state: 'SOWN', crop: 'wheat', growth: 0, fertilised: false });
    const before = expectedYield(f1);
    expect(startJob(s, ME, 'fertilise', f1.id)).toBeNull();
    let n = 0;
    while (s.jobs.length && n++ < 20000) step(s);
    expect(f1.fertilised).toBe(true);
    expect(f1.state === 'SOWN' || f1.state.startsWith('GROW')).toBe(true); // the crop stays
    expect(expectedYield(f1) / before).toBeCloseTo(1.3, 5);
    expect(startJob(s, ME, 'fertilise', f1.id)).toMatch(/.+/); // once per crop
    drainEvents();
  });

  it('a full trailer drags on the tractor (the combine carries its own tank)', () => {
    const go = (litres: number) => {
      const s = farm(), t = byModel(s, 't_rusty'), tr = byModel(s, 'tr_small');
      const f4 = field(s, 4); // bare stubble: soil under the tyres
      tr.pos = { x: f4.rect.x + 20, y: f4.rect.y + 30 }; tr.dir = { x: 1, y: 0 };
      hitch(s, t, tr);
      tr.tank = { good: 'wheat', litres };
      step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
      const x0 = t.pos.x;
      run(s, 40, () => [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: 100 }]);
      drainEvents();
      return t.pos.x - x0;
    };
    const empty = go(0), loaded = go(6000);
    expect(loaded).toBeLessThan(empty * 0.9);
  });
});
