import { describe, expect, it } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { driverWage, planJob } from '../src/sim/jobs';
import { hashState } from '../src/sim/hash';
import { laneOffsets, planLanes } from '../src/sim/lanes';
import { route } from '../src/sim/nav';
import { drainEvents } from '../src/sim/events';
import type { Command } from '../src/sim/commands';
import { milestoneCoins } from '../src/sim/milestones';
/** money without milestone rewards (checked on their own in progression.test) */
const net = (s: GameState) => s.money - milestoneCoins(s);

const ME = 'yumpri';
// F2 starts with ripe-ish wheat (M3); these tests want both starter fields as stubble
const farm = () => {
  const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
  Object.assign(s.fields[1], { state: 'STUBBLE', crop: null, growth: 0 });
  return s;
};
const f1 = (s: GameState) => s.fields.find(f => f.num === 1)!;

function runUntilIdle(s: GameState, maxTicks: number): number {
  let n = 0;
  while (s.jobs.length && n < maxTicks) { step(s); n++; }
  drainEvents();
  return n;
}

describe('lane planner', () => {
  it('lanes cover the short axis with 5% overlap', () => {
    for (const [short, w] of [[32, 3], [64, 4], [96, 7], [128, 12], [33, 3]]) {
      const o = laneOffsets(short, w);
      expect(o[0]).toBeCloseTo(w / 2);
      expect(o[o.length - 1]).toBeCloseTo(short - w / 2);
      for (let i = 1; i < o.length; i++) expect(o[i] - o[i - 1]).toBeLessThanOrEqual(w * 0.95 + 1e-9);
    }
  });
  it('plans a path that starts outside the field', () => {
    const p = planLanes({ x: 380, y: 760, w: 48, h: 32 }, 3, 3.5, { x: 500, y: 674 });
    expect(p.lanes).toBe(12);
    expect(p.path.length).toBeGreaterThan(50);
  });
});

describe('navigation', () => {
  it('routes from the farmyard to a field north of the river over the bridge', () => {
    const p = route({ x: 500, y: 674 }, { x: 250, y: 300 });
    expect(p.length).toBeGreaterThan(10);
    expect(p.some(q => q.s === 0)).toBe(true);
    expect(p[p.length - 1]).toMatchObject({ x: 250, y: 300 });
  });
});

describe('field jobs', () => {
  it('plans plough on F1 with Old Rusty + plough 3 m and prices it', () => {
    const s = farm();
    const plan = planJob(s, 'plough', f1(s).id);
    expect(plan.ok).toBe(true);
    expect(plan.tractor!.model).toBe('t_rusty');
    expect(plan.implement!.model).toBe('p_small');
    expect(plan.cost).toBe(Math.round(48 * 32 * 0.02) + driverWage(plan.eta));
    expect(plan.wage).toBe(driverWage(plan.eta));
    expect(plan.eta).toBeGreaterThan(120);
    expect(plan.eta).toBeLessThan(330);
    expect(planJob(s, 'sow', f1(s).id, 'wheat').error).toMatch(/Nothing to sow|Can.t sow/);
    expect(planJob(s, 'cultivate', f1(s).id).error).toMatch(/cultivator/);
  });

  it('ploughs F1, then sows wheat: the full loop by tap', () => {
    const s = farm();
    const money0 = s.money;
    const planned = planJob(s, 'plough', f1(s).id);
    expect(step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: f1(s).id }])).toEqual([null]);
    const ticks = runUntilIdle(s, 6000);
    expect(s.jobs).toHaveLength(0);
    expect(f1(s).state).toBe('PLOUGHED');
    expect(f1(s).ploughed).toBe(true);
    expect(f1(s).lastWorkedBy).toBe(ME);
    // design rule §7.3: roughly 1–4 minutes of real time incl. driving there
    expect(ticks / 10).toBeGreaterThan(60);
    expect(ticks / 10).toBeLessThan(330);
    expect(Math.abs(ticks / 10 - planned.eta)).toBeLessThan(planned.eta * 0.15); // ETA within 15%
    console.log('F1 plough with Old Rusty took', ticks / 10, 's; ETA was', planned.eta, 's');
    const rusty = s.vehicles.find(v => v.model === 't_rusty')!;
    expect(rusty.mode).toBe('parked');
    expect(rusty.lastDriver).toBe(ME);

    expect(step(s, [{ type: 'startJob', by: ME, kind: 'sow', fieldId: f1(s).id, crop: 'wheat' }])).toEqual([null]);
    runUntilIdle(s, 6000);
    expect(f1(s).state).toMatch(/^(SOWN|GROW1)$/);
    expect(f1(s).crop).toBe('wheat');
    expect(f1(s).sownBy).toBe(ME);
    // the plough went home and the seeder is attached now
    const plough = s.vehicles.find(v => v.model === 'p_small')!;
    expect(plough.attachedTo).toBeUndefined();
    expect(plough.pos).toEqual({ x: plough.home!.x, y: plough.home!.y });
    expect(s.vehicles.find(v => v.model === 's_small')!.attachedTo).toBe(rusty.id);
    expect(money0 - net(s)).toBeGreaterThan(31 + 23 + 123); // fuel + seed + two drivers' wages
  }, 20000);

  it('covers the field properly (hired work is never Perfect, §1a.4)', () => {
    const s = farm();
    step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: f1(s).id }]);
    let lastCovered = 0;
    for (let i = 0; i < 6000 && s.jobs.length; i++) {
      step(s);
      const j = s.jobs[0];
      if (j && j.phase === 'work') lastCovered = j.covered / j.total;
    }
    expect(lastCovered).toBeGreaterThan(0.97);
    expect(f1(s).perfect).toBe(false);
  }, 20000);

  it('rejects busy machines and cancel parks the tractor', () => {
    const s = farm();
    step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: f1(s).id }]);
    const f2 = s.fields.find(f => f.num === 2)!;
    expect(step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: f2.id }])[0]).toMatch(/busy/);
    for (let i = 0; i < 50; i++) step(s);
    expect(step(s, [{ type: 'cancelJob', by: ME, jobId: s.jobs[0].id }])).toEqual([null]);
    expect(s.jobs).toHaveLength(0);
    expect(s.vehicles[0].mode).toBe('parked');
    expect(f1(s).state).toBe('STUBBLE');
  });
});

describe('determinism with jobs (§29.2)', () => {
  const script = (s: GameState, t: number): Command[] =>
    t === 5 ? [{ type: 'startJob', by: ME, kind: 'plough', fieldId: s.fields[1].id }]
      : t === 2500 ? [{ type: 'startJob', by: ME, kind: 'sow', fieldId: s.fields[1].id, crop: 'barley' }] : [];
  it('same commands → same hashes; JSON round-trip mid-job continues identically', () => {
    const a = farm(), b = farm();
    const ha: number[] = [], hb: number[] = [];
    for (let t = 0; t < 2000; t++) { step(a, script(a, t)); step(b, script(b, t)); if (t % 100 === 0) { ha.push(hashState(a)); hb.push(hashState(b)); } }
    expect(ha).toEqual(hb);
    const c = JSON.parse(JSON.stringify(a)) as GameState;
    for (let t = 2000; t < 5000; t++) { step(a, script(a, t)); step(c, script(c, t)); }
    drainEvents();
    expect(hashState(c)).toBe(hashState(a));
    expect(a.fields[1].state).not.toBe('STUBBLE');
  }, 30000);
});
