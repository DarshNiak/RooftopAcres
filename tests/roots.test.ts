import { describe, expect, it } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { apply } from '../src/sim/commands';
import { step } from '../src/sim/tick';
import { planJob } from '../src/sim/jobs';
import { drainEvents } from '../src/sim/events';

const ME = 'yumpri';
function farm(): GameState {
  const s = createFarm({ farmId: 'r', name: 'R', owner: ME });
  s.money = 900000; s.loan = 0;
  Object.assign(s.fields[0], { state: 'CULTIVATED', crop: null, growth: 0 });
  return s;
}
const run = (s: GameState, cmd: any) => apply(s, { by: ME, ...cmd });
const idle = (s: GameState, max = 30000) => { let n = 0; while (s.jobs.length && n < max) { step(s); n++; } drainEvents(); };

describe('root crops (M12)', () => {
  it('potatoes and beet need a planter, not a seeder', () => {
    const s = farm(); const f = s.fields[0];
    expect(planJob(s, 'sow', f.id, 'potato').error).toMatch(/planter/i);
    expect(planJob(s, 'sow', f.id, 'wheat').ok).toBe(true);
    expect(run(s, { type: 'buyMachine', model: 't_small' })).toBeNull();       // 90 hp pulls the 80 hp planter
    expect(run(s, { type: 'buyMachine', model: 'pl_small' })).toBeNull();
    expect(planJob(s, 'sow', f.id, 'sugarbeet').ok).toBe(true);
  });
  it('a grain combine cannot lift roots; a root lifter can; Bill can too', () => {
    const s = farm(); const f = s.fields[0];
    Object.assign(f, { state: 'READY', crop: 'potato', growth: 1 });
    run(s, { type: 'buyMachine', model: 'h_small' });
    expect(planJob(s, 'harvest', f.id).error).toMatch(/root harvester/i);
    expect(planJob(s, 'harvest', f.id, undefined, undefined, true).ok).toBe(true);
    expect(run(s, { type: 'buyMachine', model: 'h_root' })).toBeNull();
    const p = planJob(s, 'harvest', f.id);
    expect(p.ok).toBe(true);
    expect(s.vehicles.find(v => v.id === p.tractor!.id)!.model).toBe('h_root');
    // and the root lifter does not take wheat
    Object.assign(f, { state: 'READY', crop: 'wheat' });
    expect(planJob(s, 'harvest', f.id).tractor!.model).toBe('h_small');
  });
  it('sow, grow and lift potatoes end to end; milestone paid; goes to the root store', () => {
    const s = farm(); const f = s.fields[0];
    run(s, { type: 'buyMachine', model: 't_small' }); run(s, { type: 'buyMachine', model: 'pl_small' }); run(s, { type: 'buyMachine', model: 'h_root' });
    expect(run(s, { type: 'buyRootStore' })).toBeNull();
    expect(run(s, { type: 'startJob', kind: 'sow', fieldId: f.id, crop: 'potato' })).toBeNull();
    idle(s);
    expect(f.state).toBe('SOWN'); expect(f.crop).toBe('potato');
    Object.assign(f, { state: 'READY', growth: 1 });
    expect(run(s, { type: 'startJob', kind: 'harvest', fieldId: f.id })).toBeNull();
    idle(s);
    expect(f.state).toBe('STUBBLE');
    expect(s.storage.potato ?? 0).toBeGreaterThan(1000);
    expect(s.milestones!.some(m => m.id === 'first_potatoes')).toBe(true);
  });
  it('the root cellar is bought in three steps', () => {
    const s = farm();
    for (const c of [20000, 40000, 80000]) { const m = s.money; expect(run(s, { type: 'buyRootStore' })).toBeNull(); expect(m - s.money).toBe(c); }
    expect(s.capacity.root).toBe(90000);
    expect(run(s, { type: 'buyRootStore' })).toMatch(/biggest|big as/);
  });
});
