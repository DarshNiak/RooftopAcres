// The whole farming loop in one go (fast, no browser): plough → sow → grow →
// harvest → sell, with hired drivers from Level 1 (M5.1A) and Bill for the harvest.
import { describe, expect, it } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { DRIVER_LEVEL, driverWage, planJob } from '../src/sim/jobs';
import { drainEvents } from '../src/sim/events';

const ME = 'yumpri';
const field = (s: GameState, n: number) => s.fields.find(f => f.num === n)!;
function run(s: GameState, until: () => boolean, max: number): number {
  let n = 0;
  while (!until() && n < max) { step(s); n++; }
  drainEvents();
  return n;
}

describe('full loop on a new farm (Level 1)', () => {
  it('hired drivers work from Level 1 and charge a wage', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    expect(s.progression.level).toBe(1);
    expect(DRIVER_LEVEL).toBe(1);
    const p = planJob(s, 'plough', field(s, 1).id);
    expect(p.ok).toBe(true);
    expect(p.wage).toBe(driverWage(p.eta));
    expect(p.cost).toBe(p.runCost + p.seedCost + p.wage!);
  });

  it('plough → sow → grow → harvest → sell turns into coins', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    const f1 = field(s, 1);
    const money0 = s.money;

    expect(step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: f1.id }])).toEqual([null]);
    run(s, () => !s.jobs.length, 8000);
    expect(f1.state).toBe('PLOUGHED');

    expect(step(s, [{ type: 'startJob', by: ME, kind: 'sow', fieldId: f1.id, crop: 'wheat' }])).toEqual([null]);
    run(s, () => !s.jobs.length, 8000);
    expect(f1.state).toBe('SOWN');
    expect(f1.crop).toBe('wheat');

    // wheat takes 3 game days (7 200 ticks each)
    const grow = run(s, () => f1.state === 'READY', 4 * 7200);
    expect(f1.state).toBe('READY');
    expect(grow).toBeGreaterThan(2 * 7200);

    expect(step(s, [{ type: 'hireContractor', by: ME, fieldId: f1.id }])).toEqual([null]);
    run(s, () => !s.jobs.length, 12000);
    expect(f1.state).toBe('STUBBLE');
    const got = s.storage.wheat ?? 0;
    expect(got).toBeGreaterThan(1000);

    const before = s.money;
    expect(step(s, [{ type: 'sell', by: ME, good: 'wheat', litres: got }])).toEqual([null]);
    run(s, () => !s.trucks.length, 3000);
    expect(s.trucks).toHaveLength(0);
    expect(s.money - before).toBeGreaterThan(1000);
    expect(s.progression.xp + s.progression.level * 1000).toBeGreaterThan(1000); // earned XP along the way
    console.log(`loop: spent ${money0 - before}, sold for ${s.money - before}`);
  }, 20000);
});
