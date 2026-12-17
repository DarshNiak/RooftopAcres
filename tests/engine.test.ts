import { describe, expect, it } from 'vitest';
import { createFarm, type GameState, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { attach, pullImplement } from '../src/sim/vehicles';
import { STRAIN_BLOW } from '../src/sim/engine';

// Gearbox and engine blow-out (sim/engine.ts): N revs only, L is slow and strong, a plough dragged in D blows the engine.
const ME = 'yumpri';
function setup(hitched = true) {
  const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
  const f = s.fields.find(f => f.num === 1)!;
  Object.assign(f, { cells: undefined, state: 'STUBBLE', crop: null, growth: 0 });
  const t = s.vehicles.find(v => v.model === 't_rusty')!, p = s.vehicles.find(v => v.model === 'p_small')!;
  step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
  // in the middle of Field 1, facing along it
  t.pos = { x: f.rect.x + 10, y: f.rect.y + f.rect.h / 2 }; t.dir = { x: 1, y: 0 }; t.speed = 0;
  if (hitched) { attach(s, t, p); pullImplement(s, t); }
  drainEvents();
  return { s, t, p, f };
}
const drive = (s: GameState, t: Vehicle, ticks: number, throttle = 100) => {
  step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle }]);
  for (let i = 1; i < ticks && t.drive; i++) step(s);
};

describe('gears and the engine', () => {
  it('N: the pedal revs the engine but the machine stays put', () => {
    const { s, t } = setup(false);
    expect(step(s, [{ type: 'gear', by: ME, vehicle: t.id, gear: 'N' }])[0]).toBeNull();
    const x0 = t.pos.x;
    drive(s, t, 50);
    expect(t.pos.x).toBe(x0);
    expect(t.drive!.throttle).toBe(100);
    expect(step(s, [{ type: 'gear', by: ME, vehicle: t.id, gear: 'X' as 'D' }])[0]).toMatch(/gear/);
  });
  it('L: slower top speed than D, but more pull', () => {
    const a = setup(false), b = setup(false);
    step(b.s, [{ type: 'gear', by: ME, vehicle: b.t.id, gear: 'L' }]);
    for (const x of [a, b]) x.t.pos = { x: 490, y: 500 };                  // open ground on field 12
    drive(a.s, a.t, 15); drive(b.s, b.t, 15);
    expect(b.t.speed).toBeGreaterThan(a.t.speed * 0.95);                 // more torque off the line
    drive(a.s, a.t, 90); drive(b.s, b.t, 90);
    expect(b.t.speed).toBeLessThan(a.t.speed * 0.75);                    // but a low top speed
  });
  it('L: the plough down holds the tractor below its plough-up speed (about 20 → 16–18 km/h for Old Rusty)', () => {
    const up = setup(), down = setup();
    for (const x of [up, down]) { x.t.pos = { x: 490, y: 500 }; pullImplement(x.s, x.t); step(x.s, [{ type: 'gear', by: ME, vehicle: x.t.id, gear: 'L' }]); }
    step(down.s, [{ type: 'lowerTool', by: ME, vehicle: down.t.id, down: true }]);
    drive(up.s, up.t, 120); drive(down.s, down.t, 120);
    const kmh = (v: Vehicle) => v.speed * 3.6;
    expect(kmh(down.t)).toBeLessThan(kmh(up.t));
    expect(kmh(up.t)).toBeGreaterThan(17); expect(kmh(up.t)).toBeLessThan(21);
    expect(kmh(down.t)).toBeGreaterThan(14); expect(kmh(down.t)).toBeLessThan(18);
  });
  it('a plough dragged in D lugs the engine until it blows out; the driver is thrown out; fixing it puts it back', () => {
    const { s, t, p } = setup();
    step(s, [{ type: 'lowerTool', by: ME, vehicle: t.id, down: true }]);
    drive(s, t, 20);
    expect(t.strain).toBeGreaterThan(0);
    expect(drainEvents().some(e => e.k === 'strain')).toBe(true);
    drive(s, t, STRAIN_BLOW * 10 + 20);
    expect(t.engineOut).toBeTruthy();
    expect(t.drive).toBeUndefined();
    expect(p.lowered).toBe(false);
    expect(drainEvents().filter(e => e.k === 'engineOut')).toEqual([{ k: 'engineOut', vehicle: t.id, driver: ME }]);
    expect(step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }])[0]).toMatch(/engine/);
    expect(step(s, [{ type: 'repair', by: ME, vehicle: t.id }])[0]).toBeNull();
    expect(t.engineOut).toBeUndefined();
    expect(step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }])[0]).toBeNull();
  });
  it('in L the plough pulls all day without hurting the engine; easing off in D cools it down', () => {
    const { s, t, f } = setup();
    step(s, [{ type: 'lowerTool', by: ME, vehicle: t.id, down: true }, { type: 'gear', by: ME, vehicle: t.id, gear: 'L' }]);
    t.pos.x -= 8;
    drive(s, t, STRAIN_BLOW * 10 + 15);                                   // longer than it takes D to blow
    expect(t.engineOut).toBeUndefined();
    expect(t.strain).toBeUndefined();
    expect(t.speed).toBeGreaterThan(2);
    // a short lug in D, then lift off: the strain fades
    step(s, [{ type: 'gear', by: ME, vehicle: t.id, gear: 'D' }]);
    t.pos = { x: f.rect.x + 10, y: t.pos.y }; t.speed = 0; pullImplement(s, t); // back in the field, from a standstill: D can't drag it away
    drive(s, t, 20);
    expect(t.strain).toBeGreaterThan(0);
    drive(s, t, 40, 0);
    expect(t.strain).toBeUndefined();
  });
  it('a friend’s machine (poses) blows on every copy too', () => {
    const { s, t } = setup();
    step(s, [{ type: 'lowerTool', by: ME, vehicle: t.id, down: true }]);
    for (let i = 0; i < STRAIN_BLOW * 10 + 5 && t.drive; i++)
      step(s, [{ type: 'pose', by: ME, vehicle: t.id, p: [t.pos.x + 0.1, t.pos.y, 1, 0, 1, 0, 0, 0, 100, 0] }]);
    expect(t.engineOut).toBeTruthy();
  });
});
