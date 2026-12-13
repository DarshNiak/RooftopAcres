// M5.9 player-driven progression (§1b): no level locks, loans from farm value,
// pinned goals + suggestions, farm-shaped daily tasks & orders, milestones as history.
import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, createFarm, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { LOAN_FLOOR, maxLoan } from '../src/sim/economy';
import { planJob } from '../src/sim/jobs';
import { goalLeft, suggestGoals } from '../src/sim/goals';
import { newDay, farmSize } from '../src/sim/daily';
import { refillOrders } from '../src/sim/deliveries';
import { checkMilestones, milestoneCoins, noteStat } from '../src/sim/milestones';
import { addXp, repMul } from '../src/sim/progression';
import { drainEvents } from '../src/sim/events';
import { migrate } from '../src/save/migrate';
import { MACHINES } from '../src/data/machines';

const ME = 'yumpri';
const farm = (): GameState => createFarm({ farmId: 'f', name: 'T', owner: ME });
const field = (s: GameState, n: number) => s.fields.find(f => f.num === n)!;

describe('no level locks (§1b)', () => {
  it('a brand-new farm may sow any seeder crop and hire drivers', () => {
    const s = farm();
    const f1 = field(s, 1);
    f1.state = 'CULTIVATED';
    for (const crop of ['corn', 'sunflower', 'soybean', 'canola'] as const) {
      const p = planJob(s, 'sow', f1.id, crop);
      expect(p.ok, crop).toBe(true);
      expect(p.wage).toBeGreaterThan(0);
    }
    expect(planJob(s, 'sow', f1.id, 'potato').error).toMatch(/planter/);
  });

  it('reputation never gates anything, it only sweetens daily rewards (≤ +30%)', () => {
    const s = farm();
    expect(repMul(s)).toBe(1);
    addXp(s, 1e6);
    const ev = drainEvents();
    expect(ev.some(e => e.k === 'reputation')).toBe(true);
    expect(repMul(s)).toBe(1.3);
  });
});

describe('loans follow the farm, not a level (§9.4)', () => {
  it('starts at the floor and grows with land, machines and income', () => {
    const s = farm();
    expect(maxLoan(s)).toBe(LOAN_FLOOR);
    s.money = 1e6;
    for (const n of [3, 4, 7, 8]) step(s, [{ type: 'buyField', by: ME, fieldId: field(s, n).id }]);
    step(s, [{ type: 'buyMachine', by: ME, model: 'h_mid' }]);
    const withAssets = maxLoan(s);
    expect(withAssets).toBeGreaterThan(LOAN_FLOOR);
    expect(withAssets % 5000).toBe(0);
    // a good week of selling lifts it further
    s.finance.days.push({ day: s.clock.day, cats: { sales: 20000 } });
    expect(maxLoan(s)).toBe(withAssets + 40000);
    // old income drops out after six days
    s.clock.day += 6;
    expect(maxLoan(s)).toBe(withAssets);
  });

  it('refuses past the limit with a farm-value message', () => {
    const s = farm();
    const r = step(s, [{ type: 'loan', by: ME, amount: 1e6 }])[0];
    expect(r).toMatch(/against this farm/);
    expect(r).not.toMatch(/level/i);
  });
});

describe('goals (§1b)', () => {
  it('pins a machine, counts down, and clears itself when bought', () => {
    const s = farm();
    s.money = 10000;
    expect(step(s, [{ type: 'setGoal', by: ME, goal: { kind: 'machine', model: 'h_small' } }])).toEqual([null]);
    expect(goalLeft(s, s.goals[ME])).toBe(MACHINES.h_small.price - 10000);
    s.money = MACHINES.h_small.price;
    expect(goalLeft(s, s.goals[ME])).toBe(0);
    drainEvents();
    step(s, [{ type: 'buyMachine', by: ME, model: 'h_small' }]);
    expect(s.goals[ME]).toBeUndefined();
    expect(drainEvents().some(e => e.k === 'goal' && e.done)).toBe(true);
  });

  it('pins fields and savings targets, refuses nonsense, and can be cleared', () => {
    const s = farm();
    expect(step(s, [{ type: 'setGoal', by: ME, goal: { kind: 'field', fieldId: field(s, 1).id } }])[0]).toMatch(/already ours/);
    expect(step(s, [{ type: 'setGoal', by: ME, goal: { kind: 'save', amount: 5 } }])[0]).toMatch(/savings/);
    expect(step(s, [{ type: 'setGoal', by: ME, goal: { kind: 'save', amount: 50000 } }])).toEqual([null]);
    expect(step(s, [{ type: 'setGoal', by: ME, goal: null }])).toEqual([null]);
    expect(s.goals[ME]).toBeUndefined();
  });

  it('suggests what this farm lacks and reacts to what it buys', () => {
    const s = farm();
    s.vehicles = s.vehicles.filter(v => v.model !== 'h_starter'); // a farm that sold its old combine
    const first = suggestGoals(s, ME);
    expect(first.length).toBe(3);
    expect(first[0].goal).toEqual({ kind: 'machine', model: 'h_small' }); // no harvester yet: Bill takes 25%
    s.money = 1e6;
    step(s, [{ type: 'buyMachine', by: ME, model: 'h_small' }]);
    const after = suggestGoals(s, ME);
    expect(after.some(x => x.goal.kind === 'machine' && MACHINES[x.goal.model].kind === 'harvester')).toBe(false);
    // a pinned goal is not suggested again
    step(s, [{ type: 'setGoal', by: ME, goal: after[0].goal }]);
    expect(suggestGoals(s, ME).some(x => JSON.stringify(x.goal) === JSON.stringify(after[0].goal))).toBe(false);
  });
});

describe('daily tasks & orders follow the farm (§1b)', () => {
  const kinds = (s: GameState, from: number, n: number) => {
    const out = new Set<string>();
    for (let d = from; d < from + n; d++) { s.daily = {}; newDay(s, ME, d, 1); for (const t of s.daily[ME].tasks) out.add(t.kind); }
    return out;
  };

  it('no harvester, no harvest task; buy one and it can come up', () => {
    const s = farm();
    s.vehicles = s.vehicles.filter(v => v.model !== 'h_starter'); // a farm that sold its old combine
    expect(kinds(s, 20000, 60).has('handHarvest')).toBe(false);
    s.money = 1e6;
    step(s, [{ type: 'buyMachine', by: ME, model: 'h_small' }]);
    expect(kinds(s, 20000, 60).has('handHarvest')).toBe(true);
  });

  it('task sizes scale with farm size, not reputation level', () => {
    const s = farm();
    newDay(s, ME, 20001, 1);
    const small = JSON.stringify(s.daily[ME].tasks.map(t => t.need));
    s.progression.level = 30; s.daily = {};
    newDay(s, ME, 20001, 1);
    expect(JSON.stringify(s.daily[ME].tasks.map(t => t.need))).toBe(small);
    for (const n of [3, 4, 7, 8, 9, 10]) field(s, n).owned = true;
    expect(farmSize(s)).toBeGreaterThan(2);
    s.daily = {};
    newDay(s, ME, 20001, 1);
    const big = s.daily[ME].tasks;
    const before = JSON.parse(small) as number[];
    big.forEach((t, i) => { if (t.kind === 'sellL' || t.kind === 'earn') expect(t.need).toBeGreaterThan(before[i]); });
  });

  it('orders ask for what the farm grows or stores', () => {
    const s = farm();
    for (const f of s.fields) if (f.owned) f.crop = 'sunflower';
    s.storage = {};
    s.orders = [];
    refillOrders(s);
    expect(s.orders.length).toBe(3);
    expect(s.orders.every(o => o.good === 'sunflower')).toBe(true);
  });
});

describe('milestones are history (§1b)', () => {
  it('first harvest is recorded once, pays a little, unlocks nothing', () => {
    const s = farm();
    drainEvents();
    const m0 = s.money;
    noteStat(s, ME, 'harvests');
    noteStat(s, ME, 'harvests');
    expect(s.milestones.filter(r => r.id === 'first_harvest')).toHaveLength(1);
    expect(s.money - m0).toBe(milestoneCoins(s));
    expect(drainEvents().filter(e => e.k === 'milestone')).toHaveLength(1);
  });

  it('size milestones come from the farm itself (10 ha worked, 5 fields)', () => {
    const s = farm();
    noteStat(s, ME, 'workedM2', 100_000);
    for (const n of [3, 4, 5]) field(s, n).owned = true;
    checkMilestones(s, ME);
    const ids = s.milestones.map(r => r.id);
    expect(ids).toContain('ha10');
    expect(ids).toContain('fields5');
    expect(ids).not.toContain('ha50');
  });

  it('a hand-ploughed field shows up in the stats and milestones', () => {
    const s = farm();
    const f1 = field(s, 1);
    step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: f1.id }]);
    let n = 0;
    while (s.jobs.length && n < 8000) { step(s); n++; }
    expect(s.stats.tilled).toBe(1);
    expect(s.stats.workedM2).toBe(f1.rect.w * f1.rect.h);
    expect(s.milestones.some(r => r.id === 'first_till')).toBe(true);
  }, 20000);
});

describe('save v4 → v5 (§19.5)', () => {
  it('drops field unlock levels and adds goals, stats and milestones', () => {
    const s = farm() as any;
    s.formatVersion = 4;
    for (const f of s.fields) f.unlockLevel = 3;
    delete s.goals; delete s.stats; delete s.milestones;
    field(s, 2).harvest = { crop: 'wheat', litres: 2000, by: ME, day: 1, perfect: false };
    const m = migrate(JSON.parse(JSON.stringify(s)));
    expect(m.formatVersion).toBe(FORMAT_VERSION);
    expect(m.fields.every(f => !('unlockLevel' in f))).toBe(true);
    expect(m.goals).toEqual({});
    expect(m.stats.harvests).toBe(1);
    // already-reached history is recorded quietly: no surprise rewards on load
    expect(m.milestones.map(r => r.id)).toContain('first_harvest');
    const money = m.money;
    checkMilestones(m, ME);
    expect(m.money).toBe(money);
  });
});
