import { describe, expect, it } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { dailyUpkeep, maxLoan, resale } from '../src/sim/economy';
import { drainEvents } from '../src/sim/events';
import { MACHINES } from '../src/data/machines';
import { nextUnlock, unlocksAt } from '../src/data/unlocks';
import { machineHit } from '../src/sim/collide';

const ME = 'yumpri';
const farm = (): GameState => createFarm({ farmId: 'f', name: 'T', owner: ME });

describe('economy (§9, M5)', () => {
  it('buys a machine into a free farmyard spot and sells it back for half', () => {
    const s = farm();
    s.progression.level = 2;
    s.money = 30000;
    expect(step(s, [{ type: 'buyMachine', by: ME, model: 'c_small' }])).toEqual([null]);
    const c = s.vehicles.find(v => v.model === 'c_small')!;
    expect(s.money).toBe(30000 - MACHINES.c_small.price);
    expect(c.home).toBeDefined();
    // parked somewhere free: nothing overlaps it
    expect(machineHit(s, c, c.pos, c.dir)).toBe(false);
    expect(step(s, [{ type: 'sellMachine', by: ME, vehicle: c.id }])).toEqual([null]);
    expect(s.money).toBe(30000 - MACHINES.c_small.price + resale('c_small'));
    expect(s.vehicles.some(v => v.model === 'c_small')).toBe(false);
  });

  it('refuses locked or unaffordable machines', () => {
    const s = farm();
    expect(step(s, [{ type: 'buyMachine', by: ME, model: 't_mid' }])[0]).toMatch(/Level 5/);
    s.progression.level = 5;
    s.money = 100;
    expect(step(s, [{ type: 'buyMachine', by: ME, model: 't_mid' }])[0]).toMatch(/Needs/);
    expect(step(s, [{ type: 'buyMachine', by: ME, model: 'h_contract' }])[0]).toMatch(/Not for sale/);
  });

  it('several new machines never share a parking spot', () => {
    const s = farm();
    s.progression.level = 20; s.money = 1e7;
    const models = ['t_small', 't_mid', 'c_small', 'c_mid', 'f_small', 's_mid', 'tr_mid', 'h_small'];
    for (const m of models) expect(step(s, [{ type: 'buyMachine', by: ME, model: m }])).toEqual([null]);
    for (const v of s.vehicles) expect(machineHit(s, v, v.pos, v.dir), v.model).toBe(false);
  });

  it('buys land that is unlocked', () => {
    const s = farm();
    const f3 = s.fields.find(f => f.num === 3)!, f7 = s.fields.find(f => f.num === 7)!;
    s.money = 100000;
    expect(step(s, [{ type: 'buyField', by: ME, fieldId: f7.id }])[0]).toMatch(/Level 3/);
    expect(step(s, [{ type: 'buyField', by: ME, fieldId: f3.id }])).toEqual([null]);
    expect(f3.owned).toBe(true);
    expect(s.money).toBe(100000 - f3.price);
    expect(step(s, [{ type: 'buyField', by: ME, fieldId: f3.id }])[0]).toMatch(/already/);
  });

  it('loans in steps of 5 000 up to the level limit', () => {
    const s = farm();
    const m0 = s.money, l0 = s.loan;
    expect(step(s, [{ type: 'loan', by: ME, amount: 5000 }])).toEqual([null]);
    expect(s.loan).toBe(l0 + 5000);
    expect(s.money).toBe(m0 + 5000);
    expect(step(s, [{ type: 'loan', by: ME, amount: maxLoan(s) }])[0]).toMatch(/lends up to/);
    expect(step(s, [{ type: 'loan', by: ME, amount: -5000 }])).toEqual([null]);
    expect(s.loan).toBe(l0);
  });

  it('charges upkeep every morning and interest each season, never blocking play (P6)', () => {
    const s = farm();
    const u = dailyUpkeep(s);
    expect(u.machines).toBe(10); // Old Rusty only: the starter tools cost nothing
    const m0 = s.money;
    // run to 06:00 on day 2
    let ticks = 0;
    while (!(s.clock.day === 2 && s.clock.minute >= 360) && ticks < 20000) { step(s); ticks++; }
    expect(s.money).toBe(m0 - u.machines - u.fields);
    expect(drainEvents().some(e => e.k === 'bills')).toBe(true);
    // jump to the morning of day 7 (first day of summer): interest 1% of the loan
    s.clock.day = 7; s.clock.minute = 359.8;
    const m1 = s.money;
    step(s);
    expect(m1 - s.money).toBe(u.machines + u.fields + Math.round(s.loan * 0.01));
    expect(s.finance.days.length).toBeGreaterThan(0);
  }, 20000);
});

describe('unlocks (§15.2)', () => {
  it('every early level has something to look forward to', () => {
    for (let l = 2; l <= 12; l++) expect(unlocksAt(l).length, `level ${l}`).toBeGreaterThan(0);
    expect(nextUnlock(1)!.level).toBe(2);
    expect(unlocksAt(2).some(u => u.id === 'drivers')).toBe(false); // hired drivers from the start (M5.1A)
  });
});
