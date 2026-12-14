import { describe, expect, it } from 'vitest';
import { createFarm, FORMAT_VERSION, type GameState } from '../src/sim/state';
import { apply } from '../src/sim/commands';
import { step } from '../src/sim/tick';
import { catchUp } from '../src/sim/catchup';
import { crewOf, tickWorkers } from '../src/sim/workers';
import { dailyUpkeep } from '../src/sim/economy';
import { hashState } from '../src/sim/hash';
import { migrate } from '../src/save/migrate';
import { WORKER_WAGE } from '../src/data/workers';
import { price } from '../src/sim/market';
import { GOODS } from '../src/data/goods';

const ME = 'yumpri';
function farm(money = 500000): GameState { const s = createFarm({ farmId: 'w', name: 'W', owner: ME }); s.money = money; s.loan = 0; return s; }
const run = (s: GameState, cmd: any) => apply(s, { by: ME, ...cmd });
const owned = (s: GameState) => s.fields.find(f => f.owned)!;

import { MILESTONES } from '../src/data/milestones';

describe('hired hands (M11)', () => {
  it('milestone ids are unique', () => { const ids = MILESTONES.map(m => m.id); expect(new Set(ids).size).toBe(ids.length); });
  it('hire, wage, fire, limits; old saves load', () => {
    const s = farm();
    expect(s.crew).toBeUndefined(); expect(dailyUpkeep(s).crew).toBe(0);
    expect(run(s, { type: 'hireWorker' })).toBeNull();
    expect(crewOf(s)).toHaveLength(1);
    expect(dailyUpkeep(s).crew).toBe(WORKER_WAGE);
    for (let i = 0; i < 5; i++) run(s, { type: 'hireWorker' });
    expect(run(s, { type: 'hireWorker' })).toMatch(/room/);
    expect(new Set(crewOf(s).map(w => w.name)).size).toBe(6);
    expect(run(s, { type: 'fireWorker', worker: crewOf(s)[0].id })).toBeNull();
    expect(crewOf(s)).toHaveLength(5);
    const old: any = JSON.parse(JSON.stringify(farm())); old.formatVersion = 10;
    expect(migrate(old).formatVersion).toBe(FORMAT_VERSION);
  });
  it('routine rules are checked', () => {
    const s = farm(); run(s, { type: 'hireWorker' });
    const w = crewOf(s)[0], f = owned(s);
    expect(run(s, { type: 'addRoutine', worker: w.id, rule: { kind: 'field', field: f.id, crop: 'grass' } })).toMatch(/crop/);
    expect(run(s, { type: 'addRoutine', worker: w.id, rule: { kind: 'field', field: f.id, crop: 'wheat' } })).toBeNull();
    expect(run(s, { type: 'addRoutine', worker: w.id, rule: { kind: 'field', field: f.id, crop: 'wheat' } })).toMatch(/already/);
    expect(run(s, { type: 'addRoutine', worker: w.id, rule: { kind: 'animals' } })).toBeNull();
    expect(run(s, { type: 'addRoutine', worker: w.id, rule: { kind: 'goods' } })).toBeNull();
    expect(run(s, { type: 'addRoutine', worker: w.id, rule: { kind: 'sell', good: 'wheat', pct: 100, keep: 0 } })).toMatch(/3 routines/);
    expect(run(s, { type: 'removeRoutine', worker: w.id, routine: w.routines[2].id })).toBeNull();
    expect(w.routines).toHaveLength(2);
  });
  it('a field routine harvests when ready, then ploughs and sows again by itself', () => {
    const s = farm(); const f = owned(s);
    run(s, { type: 'hireWorker' });
    run(s, { type: 'addRoutine', worker: crewOf(s)[0].id, rule: { kind: 'field', field: f.id, crop: 'wheat' } });
    f.cells = undefined; f.state = 'READY'; f.crop = 'wheat'; f.growth = 1;
    expect(tickWorkers(s)).toBe(1);
    expect(s.jobs.some(j => j.fieldId === f.id && j.kind === 'harvest')).toBe(true);
    expect(tickWorkers(s)).toBe(0);                          // busy on that job
    for (let i = 0; i < 20000 && f.state !== 'STUBBLE'; i++) step(s);
    expect(f.state).toBe('STUBBLE');
    for (let i = 0; i < 20000 && !/^(SOWN|GROW1)$/.test(f.state); i++) step(s);
    expect(f.state).toMatch(/^(SOWN|GROW1)$/);                            // plough/cultivate, then sow, no one touched anything
    expect(s.crew!.done).toBeGreaterThanOrEqual(3);
    expect(s.milestones!.some(m => m.id === 'first_routine')).toBe(true);
  });
  it('the morning round feeds, collects and sells; sell waits for a price', () => {
    const s = farm(); run(s, { type: 'hireWorker' });
    const w = crewOf(s)[0];
    run(s, { type: 'buyPen', animal: 'chicken' }); run(s, { type: 'buyAnimals', animal: 'chicken', n: 5 });
    s.storage.wheat = 9000;
    run(s, { type: 'addRoutine', worker: w.id, rule: { kind: 'animals' } });
    run(s, { type: 'addRoutine', worker: w.id, rule: { kind: 'goods' } });
    run(s, { type: 'addRoutine', worker: w.id, rule: { kind: 'sell', good: 'wheat', pct: 120, keep: 2000 } });
    s.market.trend.wheat = 0.8;
    const wheat0 = s.storage.wheat;
    s.clock.minute = 359.9;
    for (let i = 0; i < 3; i++) step(s);
    expect(s.animals!.pens[0].trough).toBeGreaterThan(0);    // fed
    expect(s.storage.wheat).toBeLessThan(wheat0);            // the hens ate, nothing sold at a poor price
    expect(w.routines[2].note).toMatch(/Waiting/);
    s.market.trend.wheat = 1.3;
    expect(price(s, 'wheat')).toBeGreaterThanOrEqual(Math.round(GOODS.wheat.base * 1.2));
    s.clock.day++; s.clock.minute = 359.9;
    const m0 = s.money;
    for (let i = 0; i < 3; i++) step(s);
    expect(s.storage.wheat).toBeLessThanOrEqual(2000);       // sold down to what we keep
    expect(s.money).toBeGreaterThan(m0 - 1000);
    expect(s.animals!.stock.egg ?? 0).toBe(0);               // eggs sold by the goods routine
    expect(w.routines[0].runs).toBeGreaterThan(0);
  });
  it('hands keep working while the farm is closed, and wages are charged', () => {
    const s = farm(); const f = owned(s); run(s, { type: 'hireWorker' });
    run(s, { type: 'addRoutine', worker: crewOf(s)[0].id, rule: { kind: 'field', field: f.id, crop: 'wheat' } });
    f.cells = undefined; f.state = 'READY'; f.crop = 'wheat'; f.growth = 1;
    const m0 = s.money;
    expect(catchUp(s, ME, 3_600_000)).toBeNull();
    expect(f.state === 'SOWN' || f.state.startsWith('GROW')).toBe(true);
    expect(s.crew!.paid).toBeGreaterThan(0);
    expect(s.money).not.toBe(m0);
  });
  it('is deterministic', () => {
    const mk = () => {
      const s = farm(); const f = owned(s); run(s, { type: 'hireWorker' });
      run(s, { type: 'addRoutine', worker: crewOf(s)[0].id, rule: { kind: 'field', field: f.id, crop: 'wheat' } });
      f.cells = undefined; f.state = 'READY'; f.crop = 'wheat'; f.growth = 1;
      for (let i = 0; i < 3000; i++) step(s);
      return hashState(s);
    };
    expect(mk()).toBe(mk());
  });
});
