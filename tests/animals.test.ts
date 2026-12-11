import { milestoneCoins } from '../src/sim/milestones';
import { describe, expect, it } from 'vitest';
import { createFarm, FORMAT_VERSION, type GameState } from '../src/sim/state';
import { apply } from '../src/sim/commands';
import { step } from '../src/sim/tick';
import { catchUp } from '../src/sim/catchup';
import { drainEvents } from '../src/sim/events';
import { penOf, happyMul } from '../src/sim/animals';
import { hashState } from '../src/sim/hash';
import { migrate } from '../src/save/migrate';

const ME = 'yumpri';
function farm(money = 200000): GameState {
  const s = createFarm({ farmId: 'a', name: 'A', owner: ME }); s.money = money; s.loan = 0; return s;
}
const run = (s: GameState, cmd: any) => apply(s, { by: ME, ...cmd });
/** advance to the next 06:00 */
function morning(s: GameState) {
  s.clock.minute = 359.9;
  for (let i = 0; i < 6; i++) step(s, []);
  drainEvents();
}

describe('animals (M9)', () => {
  it('a farm starts with none, and nothing else changes', () => {
    const s = farm();
    expect(s.animals).toBeUndefined();
    morning(s);
    expect(s.animals).toBeUndefined();
  });
  it('building a pen and buying animals costs coins and respects capacity', () => {
    const s = farm(); const m0 = s.money;
    expect(run(s, { type: 'buyAnimals', animal: 'chicken', n: 1 })).toMatch(/pen first/);
    expect(run(s, { type: 'buyPen', animal: 'chicken' })).toBeNull();
    expect(s.money - milestoneCoins(s)).toBe(m0 - 9000);
    expect(run(s, { type: 'buyPen', animal: 'chicken' })).toMatch(/already/);
    expect(run(s, { type: 'buyAnimals', animal: 'chicken', n: 21 })).toMatch(/room for 20/);
    expect(run(s, { type: 'buyAnimals', animal: 'chicken', n: 10 })).toBeNull();
    expect(penOf(s, 'chicken')!.count).toBe(10);
    expect(run(s, { type: 'upgradePen', animal: 'chicken' })).toBeNull();
    expect(run(s, { type: 'buyAnimals', animal: 'chicken', n: 40 })).toBeNull();      // tier 1 = 50
    expect(penOf(s, 'chicken')!.count).toBe(50);
    expect(run(farm(100), { type: 'buyPen', animal: 'cow' })).toMatch(/coins/);
  });
  it('fed animals make product each morning; unfed ones make none and nothing dies', () => {
    const s = farm(); s.storage.wheat = 500;
    run(s, { type: 'buyPen', animal: 'chicken' }); run(s, { type: 'buyAnimals', animal: 'chicken', n: 10 });
    morning(s);                                              // no food yet
    const p = penOf(s, 'chicken')!;
    expect(p.basket).toBe(0); expect(p.count).toBe(10);
    expect(run(s, { type: 'feedPen', animal: 'chicken' })).toBeNull();
    expect(p.trough).toBe(20);                               // 4 days × 10 × 0.5 L
    expect(s.storage.wheat).toBe(480);
    expect(run(s, { type: 'feedPen', animal: 'chicken' })).toMatch(/full/);
    morning(s);
    expect(p.trough).toBe(15);
    expect(p.basket).toBeGreaterThan(8); expect(p.basket).toBeLessThan(12);
    expect(run(s, { type: 'collectPens' })).toBeNull();
    expect(s.animals!.stock.egg).toBeGreaterThan(8);
    expect(run(s, { type: 'collectPens' })).toMatch(/Nothing/);
    const coins = s.money;
    expect(run(s, { type: 'sellProduct', product: 'egg' })).toBeNull();
    expect(s.money).toBeGreaterThan(coins);
    expect(s.animals!.stock.egg).toBeLessThan(1);
  });
  it('feeding takes grain from the silo only, and says so when there is none', () => {
    const s = farm(); run(s, { type: 'buyPen', animal: 'sheep' }); run(s, { type: 'buyAnimals', animal: 'sheep', n: 2 });
    expect(run(s, { type: 'feedPen', animal: 'sheep' })).toMatch(/No grain/);
    s.storage.canola = 999; expect(run(s, { type: 'feedPen', animal: 'sheep' })).toMatch(/No grain/);   // canola is not feed
  });
  it('petting once a day, naming, and happiness', () => {
    const s = farm(); run(s, { type: 'buyPen', animal: 'cow' }); run(s, { type: 'buyAnimals', animal: 'cow', n: 3 });
    const p = penOf(s, 'cow')!, h = p.happy, xp = s.progression.xp;
    expect(run(s, { type: 'petAnimal', animal: 'cow', slot: 0 })).toBeNull();
    expect(run(s, { type: 'petAnimal', animal: 'cow', slot: 0 })).toMatch(/Already/);
    expect(run(s, { type: 'petAnimal', animal: 'cow', slot: 5 })).toMatch(/No such/);
    expect(p.happy).toBe(h + 1); expect(s.progression.xp).toBe(xp + 1);
    expect(run(s, { type: 'nameAnimal', animal: 'cow', slot: 1, name: 'Bessie' })).toBeNull();
    expect(run(s, { type: 'nameAnimal', animal: 'cow', slot: 1, name: '<b>' })).toMatch(/Names/);
    expect(p.names[1]).toEqual({ name: 'Bessie', by: ME });
    expect(happyMul(0)).toBeCloseTo(0.7); expect(happyMul(100)).toBeCloseTo(1.1);
  });
  it('the offline catch-up feeds the pens for each morning crossed (food runs out, output stops)', () => {
    const s = farm(); s.storage.wheat = 2000;
    run(s, { type: 'buyPen', animal: 'pig' }); run(s, { type: 'buyAnimals', animal: 'pig', n: 6 });
    run(s, { type: 'feedPen', animal: 'pig' });             // 4 days × 24 L
    const p = penOf(s, 'pig')!;
    catchUp(s, ME, 3 * 3_600_000);                           // 3 game days away
    expect(p.trough).toBeLessThan(96); expect(p.basket).toBeGreaterThan(0);
  });
  it('old saves load without animals, and the state hash is stable', () => {
    const s = farm(); const old: any = JSON.parse(JSON.stringify(s)); old.formatVersion = 8;
    const m = migrate(old); expect(m.formatVersion).toBe(FORMAT_VERSION); expect(m.animals).toBeUndefined();
    const a = farm(), b = farm();
    for (const x of [a, b]) { run(x, { type: 'buyPen', animal: 'sheep' }); run(x, { type: 'buyAnimals', animal: 'sheep', n: 3 }); morning(x); }
    expect(hashState(a)).toBe(hashState(b));
  });
});

describe('animals: milestones, daily task, journal', () => {
  it('first animals and a name earn milestones; collecting counts for the daily task', () => {
    const s = farm(); s.storage.wheat = 100;
    s.daily[ME] = { date: 1, tasks: [{ kind: 'animals', need: 1, have: 0, coins: 100, xp: 10, done: false }], chest: 'locked', streak: 1, grace: false };
    run(s, { type: 'buyPen', animal: 'chicken' }); run(s, { type: 'buyAnimals', animal: 'chicken', n: 3 });
    expect(s.milestones.some(m => m.id === 'first_animals')).toBe(true);
    step(s, [{ type: 'nameAnimal', by: ME, animal: 'chicken', slot: 0, name: 'Clucky' }]); drainEvents();
    expect(s.milestones.some(m => m.id === 'first_name')).toBe(true);
    run(s, { type: 'feedPen', animal: 'chicken' }); morning(s);
    const m0 = s.money;
    expect(run(s, { type: 'collectPens' })).toBeNull();
    expect(s.daily[ME].tasks[0].done).toBe(true);
    expect(s.money).toBeGreaterThan(m0);
    expect(s.presence.log.some(e => e.k === 'animal' && e.d.what === 'name' && e.d.name === 'Clucky')).toBe(true);
  });
});
