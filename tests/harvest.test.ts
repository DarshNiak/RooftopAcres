import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, createFarm, type GameState, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { expectedYield, planJob } from '../src/sim/jobs';
import { hashState } from '../src/sim/hash';
import { drainEvents, type SimEvent } from '../src/sim/events';
import { dailyMarket, price, store } from '../src/sim/market';
import { stageFor } from '../src/sim/growth';
import { xpToNext } from '../src/sim/progression';
import { migrate } from '../src/save/migrate';
import { GOOD_IDS } from '../src/data/goods';
import { milestoneCoins } from '../src/sim/milestones';
/** money without milestone rewards (checked on their own in progression.test) */
const net = (s: GameState) => s.money - milestoneCoins(s);

const ME = 'yumpri';
const farm = () => createFarm({ farmId: 'f', name: 'T', owner: ME });
const field = (s: GameState, n: number) => s.fields.find(f => f.num === n)!;

function run(s: GameState, until: (s: GameState) => boolean, max: number, ev?: SimEvent[]): number {
  let n = 0;
  while (!until(s) && n < max) { step(s); n++; const e = drainEvents(); ev?.push(...e); }
  return n;
}

describe('growth (§5.3)', () => {
  it('stages follow the growth value', () => {
    const f = { ...field(farm(), 1), crop: 'wheat' as const };
    expect(stageFor({ ...f, growth: 0 })).toBe('SOWN');
    expect(stageFor({ ...f, growth: 0.1 })).toBe('GROW1');
    expect(stageFor({ ...f, growth: 0.3 })).toBe('GROW2');
    expect(stageFor({ ...f, growth: 0.7 })).toBe('GROW3');
    expect(stageFor({ ...f, growth: 1 })).toBe('READY');
    expect(stageFor({ ...f, crop: 'grass', growth: 0.6 })).toBe('GRASS_MID');
  });
  it('wheat sown on day 1 is ready after 3 game days (36 real minutes) and waits forever', () => {
    const s = farm();
    const f1 = field(s, 1);
    Object.assign(f1, { cells: undefined, state: 'SOWN', crop: 'wheat', growth: 0 });
    const ticks = run(s, () => f1.state === 'READY', 25000);
    // rain days (M14) grow 10% faster, so it can be a little quicker than 36 minutes
    expect(ticks / 10 / 60).toBeGreaterThan(32.5);
    expect(ticks / 10 / 60).toBeLessThan(37);
    run(s, () => false, 3000);
    expect(f1.state).toBe('READY');
  });
  it('the starter wheat on F2 ripens within a few minutes', () => {
    const s = farm();
    const ticks = run(s, () => field(s, 2).state === 'READY', 5000);
    expect(ticks / 10).toBeLessThan(150);
  });
});

describe('market (§9.2)', () => {
  it('has 24 days of history and moves once a day, within the trend clamp', () => {
    const s = farm();
    for (const g of GOOD_IDS) expect(s.market.history[g]).toHaveLength(24);
    for (let d = 0; d < 60; d++) dailyMarket(s);
    for (const g of GOOD_IDS) {
      expect(s.market.history[g]).toHaveLength(24);
      expect(s.market.trend[g]).toBeGreaterThanOrEqual(0.75);
      expect(s.market.trend[g]).toBeLessThanOrEqual(1.3);
    }
  });
  it('a full silo quick-sells the overflow instead of losing it', () => {
    const s = farm();
    s.capacity.silo = 1000;
    const m0 = s.money;
    expect(store(s, 'wheat', 1500, ME)).toBe(1000);
    expect(s.storage.wheat).toBe(1000);
    expect(s.money).toBeGreaterThan(m0);
    drainEvents();
  });
});

describe('first harvest → coins (§9.7, M3 done-when)', () => {
  it('contractor harvests F2, grain lands in the silo, Valley Freight sells it, all in < 10 minutes', () => {
    const s = farm();
    s.vehicles = s.vehicles.filter(v => v.model !== 'h_starter'); // a farm that sold its old combine
    const money0 = net(s);
    const ev: SimEvent[] = [];
    let t = run(s, () => field(s, 2).state === 'READY', 5000, ev);
    const f2 = field(s, 2);
    const expected = expectedYield(f2);
    const plan = planJob(s, 'harvest', f2.id, undefined, undefined, true);
    expect(plan.ok).toBe(true);
    expect(planJob(s, 'harvest', f2.id).error).toMatch(/harvester/);
    expect(step(s, [{ type: 'hireContractor', by: ME, fieldId: f2.id }])).toEqual([null]);
    expect(s.vehicles.some(v => v.model === 'h_contract')).toBe(true);
    t += 1 + run(s, () => !s.jobs.length, 8000, ev);
    expect(s.jobs).toHaveLength(0);
    expect(s.vehicles.some(v => v.model === 'h_contract')).toBe(false);
    expect(f2.state).toBe('STUBBLE');
    const got = s.storage.wheat!;
    expect(got / (expected * 0.75)).toBeGreaterThan(0.94);
    expect(got / (expected * 0.75)).toBeLessThan(1.06);
    expect(f2.harvest?.litres).toBe(got);
    const h = ev.find(e => e.k === 'harvested');
    expect(h && h.k === 'harvested' && h.fee).toBeGreaterThan(0);
    // sell it all
    const coins = Math.round((got / 1000) * price(s, 'wheat') * 0.95);
    expect(step(s, [{ type: 'sell', by: ME, good: 'wheat', litres: got }])).toEqual([null]);
    expect(s.storage.wheat ?? 0).toBe(0);
    expect(s.trucks).toHaveLength(1);
    const truckTicks = run(s, () => !s.trucks.length, 2000, ev);
    t += 1 + truckTicks;
    expect(truckTicks / 10).toBeGreaterThan(15);
    expect(truckTicks / 10).toBeLessThan(45);
    expect(net(s) - money0).toBe(coins);
    expect(coins).toBeGreaterThan(1500);
    console.log(`first harvest → coins: ${(t / 600).toFixed(1)} min, ${got} L, +${coins} coins`);
    expect(t / 10).toBeLessThan(600);
    expect(s.vehicles.some(v => v.model === 'npc_truck')).toBe(false);
  }, 30000);

  it('selling more than we have is refused', () => {
    const s = farm();
    expect(step(s, [{ type: 'sell', by: ME, good: 'wheat', litres: 10 }])[0]).toMatch(/Only 0/);
  });
});

describe('own harvester (§7.5)', () => {
  function withHarvester() {
    const s = farm();
    const h: Vehicle = { id: s.nextId++, model: 'h_small', kind: 'harvester', pos: { x: 520, y: 660 }, dir: { x: -1, y: 0 }, speed: 0,
      mode: 'parked', path: [], pathIdx: 0, lowered: false, parkedTick: 0, dirt: 0 };
    s.vehicles.push(h);
    // a big ripe barley field: more than one 4 000 L tank
    const f6 = field(s, 6);
    Object.assign(f6, { cells: undefined, owned: true, state: 'READY', crop: 'barley', growth: 1, perfect: true, ploughed: true });
    return { s, h, f6 };
  }
  it('fills the tank, drives to the silo, unloads, comes back and finishes', () => {
    const { s, h, f6 } = withHarvester();
    const expected = expectedYield(f6);
    expect(expected).toBeGreaterThan(4000);
    const m0 = s.money;
    expect(step(s, [{ type: 'startJob', by: ME, kind: 'harvest', fieldId: f6.id }])).toEqual([null]);
    expect(s.money).toBe(m0 - Math.round(80 * 80 * 0.03) - s.jobs[0].cost + Math.round(80 * 80 * 0.03));
    const ev: SimEvent[] = [];
    const phases = new Set<string>();
    let n = 0;
    while (s.jobs.length && n < 30000) { step(s); n++; ev.push(...drainEvents()); if (s.jobs[0]) phases.add(s.jobs[0].phase); }
    expect(s.jobs).toHaveLength(0);
    expect(ev.some(e => e.k === 'full')).toBe(true);
    expect(['toSilo', 'unload', 'return'].every(p => phases.has(p))).toBe(true);
    expect(f6.state).toBe('STUBBLE');
    expect(s.storage.barley! / expected).toBeGreaterThan(0.94);
    expect(s.storage.barley! / expected).toBeLessThan(1.06);
    expect(h.tank!.litres).toBe(0);
    expect(h.mode).toBe('parked');
    expect(s.progression.xp + (s.progression.level > 1 ? xpToNext(1) : 0)).toBeGreaterThanOrEqual(Math.floor(6400 / 100));
  }, 30000);

  it('is deterministic and survives a JSON round-trip mid-harvest', () => {
    const a = withHarvester().s, b = withHarvester().s;
    const go = (s: GameState) => step(s, [{ type: 'startJob', by: ME, kind: 'harvest', fieldId: field(s, 6).id }]);
    go(a); go(b);
    for (let t = 0; t < 1500; t++) { step(a); step(b); }
    expect(hashState(a)).toBe(hashState(b));
    const c = JSON.parse(JSON.stringify(a)) as GameState;
    for (let t = 0; t < 3000; t++) { step(a); step(c); }
    drainEvents();
    expect(hashState(c)).toBe(hashState(a));
  }, 30000);
});

describe('progression (§15.1)', () => {
  it('xpToNext matches the PRD curve', () => {
    expect(xpToNext(1)).toBe(120);
    expect(xpToNext(5)).toBe(1576);
  });
});

describe('save migration v2 → v3', () => {
  it('adds storage, market and trucks to an M2 save', () => {
    const s = farm() as any;
    delete s.storage; delete s.capacity; delete s.market; delete s.trucks;
    s.formatVersion = 2;
    const m = migrate(s);
    expect(m.formatVersion).toBe(FORMAT_VERSION);
    expect(m.capacity.silo).toBe(40000);
    expect(m.market.history.wheat).toHaveLength(24);
    expect(m.trucks).toEqual([]);
  });
});
