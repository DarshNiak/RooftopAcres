import { DECOR, DECOR_BY_ID } from '../src/data/decor';
import { maxLoan } from '../src/sim/economy';
import { MADE } from '../src/data/production';
import { milestoneCoins } from '../src/sim/milestones';
import { describe, expect, it } from 'vitest';
import { createFarm, FORMAT_VERSION, type GameState } from '../src/sim/state';
import { apply } from '../src/sim/commands';
import { step } from '../src/sim/tick';
import { catchUp } from '../src/sim/catchup';
import { drainEvents } from '../src/sim/events';
import { plantOf, tickProduction, haveItem } from '../src/sim/production';
import { dailyUpkeep } from '../src/sim/economy';
import { hashState } from '../src/sim/hash';
import { migrate } from '../src/save/migrate';
import { PLANTS } from '../src/data/production';

const ME = 'yumpri';
function farm(money = 500000): GameState { const s = createFarm({ farmId: 'p', name: 'P', owner: ME }); s.money = money; s.loan = 0; return s; }
const run = (s: GameState, cmd: any) => apply(s, { by: ME, ...cmd });

describe('production (M10)', () => {
  it('buy a plant once; money and upkeep follow; old saves load', () => {
    const s = farm(); const m0 = s.money, u0 = dailyUpkeep(s).plants;
    expect(s.production).toBeUndefined(); expect(u0).toBe(0);
    expect(run(s, { type: 'buildPlant', plant: 'mill' })).toBeNull();
    expect(s.money).toBe(m0 - 48000 + 500);              // the first-building milestone pays 500
    expect(run(s, { type: 'buildPlant', plant: 'mill' })).toMatch(/already/);
    expect(dailyUpkeep(s).plants).toBe(60);
    expect(run(farm(100), { type: 'buildPlant', plant: 'dairy' })).toMatch(/coins/);
    const old: any = JSON.parse(JSON.stringify(farm())); old.formatVersion = 9;
    expect(migrate(old).formatVersion).toBe(FORMAT_VERSION);
  });
  it('a mill turns 1 000 L of wheat into 750 L of flour in an hour of game time, and waits when out of wheat', () => {
    const s = farm(); s.storage.wheat = 1500;
    run(s, { type: 'buildPlant', plant: 'mill' });
    tickProduction(s, 30);
    expect(s.storage.wheat).toBe(500); expect(plantOf(s, 'mill')!.cycle!.left).toBeCloseTo(30);
    tickProduction(s, 30);
    expect(haveItem(s, 'flour')).toBe(750);
    tickProduction(s, 120);                                 // only 500 L left: needs 1 000
    expect(haveItem(s, 'flour')).toBe(750);
    expect(plantOf(s, 'mill')!.waiting).toMatch(/Needs wheat/);
    s.storage.wheat = 1000; tickProduction(s, 60);
    expect(haveItem(s, 'flour')).toBe(1500);
    expect(plantOf(s, 'mill')!.made).toBe(2);
  });
  it('the upgrade doubles the speed; recipes can be switched off; auto-sell pays out', () => {
    const s = farm(); s.storage.wheat = 5000;
    run(s, { type: 'buildPlant', plant: 'mill' });
    const m = s.money;
    expect(run(s, { type: 'upgradePlant', plant: 'mill' })).toBeNull();
    expect(s.money).toBe(m - Math.round(48000 * 0.6));
    expect(run(s, { type: 'upgradePlant', plant: 'mill' })).toMatch(/Already/);
    tickProduction(s, 30);                                   // 30 min × 2 = one batch
    expect(haveItem(s, 'flour')).toBe(750);
    run(s, { type: 'setRecipe', plant: 'mill', recipe: 'flour', on: false });
    tickProduction(s, 120);
    expect(haveItem(s, 'flour')).toBe(750);
    expect(plantOf(s, 'mill')!.waiting).toMatch(/off/);
    run(s, { type: 'setRecipe', plant: 'mill', recipe: 'flour', on: true });
    run(s, { type: 'setAuto', plant: 'mill', auto: true });
    const coins = s.money - milestoneCoins(s); tickProduction(s, 30);
    expect(s.money - milestoneCoins(s)).toBe(coins + Math.round(750 * 2.8 * 0.95)); expect(haveItem(s, 'flour')).toBe(750);
    expect(run(s, { type: 'sellMade', item: 'flour' })).toBeNull();
    expect(haveItem(s, 'flour')).toBe(0);
    expect(run(s, { type: 'sellMade', item: 'flour' })).toMatch(/No flour/);
  });
  it('chains: bakery uses the mill’s flour and the animals’ eggs; recipes take turns', () => {
    const s = farm(); s.production = { plants: [], stock: { flour: 2000 }, sold: 0 };
    s.animals = { pens: [], stock: { egg: 100, milk: 200 }, named: 0 };
    run(s, { type: 'buildPlant', plant: 'bakery' });
    tickProduction(s, 90);
    expect(haveItem(s, 'bread')).toBe(40); expect(haveItem(s, 'flour')).toBe(1600); expect(haveItem(s, 'egg')).toBe(80);
    tickProduction(s, 120);                                  // cakes need sugar: none, so the bakery makes bread again
    expect(plantOf(s, 'bakery')!.waiting ?? '').not.toMatch(/bread/);
    expect(haveItem(s, 'bread')).toBeGreaterThanOrEqual(80);
    s.production.stock.sugar = 100; s.production.stock.flour = 1000;
    run(s, { type: 'setRecipe', plant: 'bakery', recipe: 'bread', on: false });
    tickProduction(s, 240);
    expect(haveItem(s, 'cake')).toBeGreaterThanOrEqual(20);
  });
  it('catch-up runs the buildings for the time away', () => {
    const s = farm(); s.storage.wheat = 100000; run(s, { type: 'buildPlant', plant: 'mill' });
    catchUp(s, ME, 2 * 3_600_000);                           // 2 hours away = 2 game days = 48 mill hours
    expect(plantOf(s, 'mill')!.made).toBeGreaterThanOrEqual(40);
    expect(haveItem(s, 'flour')).toBeGreaterThan(30000);
  });
  it('runs in the live tick and stays deterministic', () => {
    const a = farm(), b = farm();
    for (const x of [a, b]) { x.storage.wheat = 3000; run(x, { type: 'buildPlant', plant: 'mill' }); for (let i = 0; i < 800; i++) step(x, []); drainEvents(); }
    expect(hashState(a)).toBe(hashState(b));
    expect(plantOf(a, 'mill')!.made).toBe(2);                // 800 ticks × 0.2 min = 160 min ≈ 2 batches (60 min each) + a bit
    void PLANTS;
  });
});

describe('Farm Shop (M12)', () => {
  it('costs coins once and sells products at +10% instead of -5%', () => {
    const s = farm();
    run(s, { type: 'buildPlant', plant: 'mill' });
    s.production!.stock.flour = 100;
    const a = s.money - milestoneCoins(s);
    expect(run(s, { type: 'sellMade', item: 'flour' })).toBeNull();
    const plain = s.money - milestoneCoins(s) - a;
    expect(plain).toBe(Math.round(100 * MADE.flour.price * 0.95));
    s.production!.stock.flour = 100;
    expect(run(s, { type: 'buyFarmShop' })).toBeNull();
    expect(run(s, { type: 'buyFarmShop' })).toMatch(/already/);
    const b = s.money - milestoneCoins(s);
    expect(run(s, { type: 'sellMade', item: 'flour' })).toBeNull();
    expect(s.money - milestoneCoins(s) - b).toBe(Math.round(100 * MADE.flour.price * 1.05));
  });
});

describe('Farmhouse upgrades (M12)', () => {
  it('three tiers, each paid once in order; the bank counts half as farm worth', () => {
    const s = farm(); s.money = 600000;
    const l0 = maxLoan(s);
    expect(run(s, { type: 'upgradeHouse' })).toBeNull();
    expect(s.house).toBe(1);
    expect(run(s, { type: 'upgradeHouse' })).toBeNull();
    expect(run(s, { type: 'upgradeHouse' })).toBeNull();
    expect(run(s, { type: 'upgradeHouse' })).toMatch(/grand/);
    expect(s.house).toBe(3);
    expect(maxLoan(s)).toBeGreaterThan(l0);
    s.money = 10; expect(run({ ...s, house: 1 } as GameState, { type: 'upgradeHouse' })).toMatch(/Needs/);
  });
});

describe('Decorations (M12)', () => {
  it('each decoration is bought once, for its price, and counts for the Farm Book', () => {
    const s = farm();
    const a = s.money - milestoneCoins(s);
    expect(run(s, { type: 'buyDecor', id: 'flowers' })).toBeNull();
    expect(run(s, { type: 'buyDecor', id: 'flowers' })).toMatch(/already/);
    expect(run(s, { type: 'buyDecor', id: 'nope' })).toMatch(/Unknown/);
    expect(s.money - milestoneCoins(s)).toBe(a - DECOR_BY_ID.flowers.cost);
    expect(s.book?.some(r => r.id === 'decor_1')).toBe(true);
  });
  it('spots are unique and inside the farmyard', () => {
    expect(new Set(DECOR.map(d => `${d.x},${d.y}`)).size).toBe(DECOR.length);
    for (const d of DECOR) { expect(d.x).toBeGreaterThan(476); expect(d.x).toBeLessThan(600); expect(d.y).toBeGreaterThan(640); expect(d.y).toBeLessThan(790); }
  });
});
