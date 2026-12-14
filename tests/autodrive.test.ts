import { describe, expect, it } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { apply } from '../src/sim/commands';
import { planJob } from '../src/sim/jobs';
import { drainEvents } from '../src/sim/events';

const ME = 'yumpri';
const farm = () => {
  const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
  Object.assign(s.fields[1], { state: 'STUBBLE', crop: null, growth: 0 });
  s.money = 50000;
  drainEvents();
  return s;
};
const f1 = (s: GameState) => s.fields.find(f => f.num === 1)!;
const rusty = (s: GameState) => s.vehicles.find(v => v.model === 't_rusty')!;
const plough = (s: GameState) => s.vehicles.find(v => v.model === 'p_small')!;
const seeder = (s: GameState) => s.vehicles.find(v => v.model === 's_small')!;
const run = (s: GameState, n: number, until: () => boolean) => { for (let i = 0; i < n && !until(); i++) step(s, []); return until(); };

describe('vehicle-first driving (M8.7)', () => {
  it('a hired driver never gets a tractor someone is driving by hand', () => {
    const s = farm(), t = rusty(s);
    expect(apply(s, { type: 'enterDrive', by: ME, vehicle: t.id })).toBeNull();
    const p = planJob(s, 'plough', f1(s).id);
    expect(p.ok).toBe(false);
    expect(p.error).toMatch(/busy/);
  });

  it('fetch a tool: the tractor drives itself to the plough and hitches it', () => {
    const s = farm(), t = rusty(s), p = plough(s);
    expect(apply(s, { type: 'fetchTool', by: ME, implement: p.id })).toBeNull();
    expect(t.errand?.implement).toBe(p.id);
    expect(run(s, 3000, () => t.implement === p.id && !t.errand)).toBe(true);
    expect(t.mode).toBe('parked');
    // swap: fetch the seeder, the plough goes back home first
    expect(apply(s, { type: 'fetchTool', by: ME, implement: seeder(s).id })).toBeNull();
    expect(t.errand?.phase).toBe('drop');
    expect(run(s, 3000, () => t.implement === seeder(s).id && !t.errand)).toBe(true);
    expect(p.attachedTo).toBeUndefined();
  });

  it('getting in the cab calls the errand off', () => {
    const s = farm(), t = rusty(s);
    apply(s, { type: 'fetchTool', by: ME, implement: plough(s).id });
    step(s, []);
    expect(apply(s, { type: 'enterDrive', by: ME, vehicle: t.id })).toBeNull();
    expect(t.errand).toBeUndefined();
  });

  it('resume auto from the cab: the hired driver carries on the field', () => {
    const s = farm(), t = rusty(s), p = plough(s), f = f1(s);
    apply(s, { type: 'fetchTool', by: ME, implement: p.id });
    run(s, 3000, () => t.implement === p.id && !t.errand);
    apply(s, { type: 'enterDrive', by: ME, vehicle: t.id });
    // not on a field yet
    expect(apply(s, { type: 'autoDrive', by: ME, vehicle: t.id })).toMatch(/field/);
    expect(t.drive?.by).toBe(ME);
    // put the tractor in the field: the worker takes it from here
    t.pos = { x: f.rect.x + f.rect.w / 2, y: f.rect.y + f.rect.h / 2 };
    p.pos = { x: t.pos.x - 4, y: t.pos.y };
    expect(apply(s, { type: 'autoDrive', by: ME, vehicle: t.id })).toBeNull();
    expect(t.drive).toBeUndefined();
    const job = s.jobs.find(j => j.tractor === t.id)!;
    expect(job.kind).toBe('plough');
    expect(job.phase).not.toBe('manual');
    expect(run(s, 20000, () => f.state === 'PLOUGHED')).toBe(true);
  });

  it('take it manual, then resume auto keeps the coverage', () => {
    const s = farm(), t = rusty(s), f = f1(s);
    expect(apply(s, { type: 'startJob', by: ME, kind: 'plough', fieldId: f.id })).toBeNull();
    const job = s.jobs[0];
    expect(run(s, 20000, () => job.covered > job.total * 0.2)).toBe(true);
    expect(apply(s, { type: 'enterDrive', by: ME, vehicle: t.id })).toBeNull();
    expect(s.jobs).toHaveLength(0); // yours now: what the driver did is in the field
    const done = (f.cells ?? []).filter(c => (c & 3) === 2).length;
    expect(done).toBeGreaterThan(f.rect.w * f.rect.h * 0.15);
    expect(apply(s, { type: 'autoDrive', by: ME, vehicle: t.id })).toBeNull();
    const j2 = s.jobs.find(j => j.tractor === t.id)!;
    expect(j2.covered).toBeGreaterThanOrEqual(done); // the ploughed part counts as done already
    expect(run(s, 20000, () => f.state === 'PLOUGHED')).toBe(true);
  });
});
