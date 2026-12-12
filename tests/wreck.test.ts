import { describe, expect, it } from 'vitest';
import { createFarm, type GameState, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { CRASH_SPEED, whoBreaks } from '../src/sim/wreck';

// Crashes (sim/wreck.ts): the machine whose front hits falls apart; head to head, both; repaired on foot.
const ME = 'yumpri';
// open ground on field 12 (488..616 × 450..562)
function setup(otherDir: { x: number; y: number }) {
  const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
  const a = s.vehicles.find(v => v.model === 't_rusty')!;
  const b: Vehicle = { ...JSON.parse(JSON.stringify(a)), id: s.nextId++, model: 't_small', pos: { x: 540, y: 500 }, dir: otherDir, user: undefined };
  s.vehicles.push(b);
  step(s, [{ type: 'enterDrive', by: ME, vehicle: a.id }]);
  a.pos = { x: 540, y: 520 }; a.dir = { x: 0, y: -1 }; a.speed = 0; a.slip = 0;   // facing b, 20 m away
  drainEvents();
  return { s, a, b };
}
const ram = (s: GameState, a: Vehicle, ticks = 120, throttle = 100) => {
  step(s, [{ type: 'drive', by: ME, vehicle: a.id, steer: 0, throttle }]);
  for (let i = 1; i < ticks && a.drive; i++) step(s);
};

describe('crashes: machines fall apart', () => {
  it('driving front-first into a machine’s side wrecks only the one that hit; the driver is out', () => {
    const { s, a, b } = setup({ x: 1, y: 0 });
    ram(s, a);
    expect(a.wreck).toBeTruthy();
    expect(b.wreck).toBeUndefined();
    expect(a.drive).toBeUndefined();
    const ev = drainEvents().filter(e => e.k === 'wreck');
    expect(ev).toEqual([{ k: 'wreck', vehicle: a.id, driver: ME }]);
    // in bits: can't drive it, no hired driver takes it
    expect(step(s, [{ type: 'enterDrive', by: ME, vehicle: a.id }])[0]).toMatch(/repair/);
    // a farmer walks up and repairs it: back to normal
    expect(step(s, [{ type: 'repair', by: ME, vehicle: a.id }])[0]).toBeNull();
    expect(a.wreck).toBeUndefined();
    expect(step(s, [{ type: 'enterDrive', by: ME, vehicle: a.id }])[0]).toBeNull();
  });
  it('head to head, both fall apart', () => {
    const { s, a, b } = setup({ x: 0, y: 1 });
    ram(s, a);
    expect(a.wreck).toBeTruthy();
    expect(b.wreck).toBeTruthy();
  });
  it('a gentle nudge breaks nothing', () => {
    const { s, a, b } = setup({ x: 1, y: 0 });
    a.pos = { x: 540, y: 503.4 };
    ram(s, a, 40, 15);
    expect(a.wreck).toBeUndefined(); expect(b.wreck).toBeUndefined();
  });
  it('who breaks: backing into a machine’s front breaks the one backing, not the parked one', () => {
    const { s, a, b } = setup({ x: 0, y: 1 });
    a.dir = { x: 0, y: 1 }; a.speed = -5;                                 // a faces away, reversing into b's nose
    expect(whoBreaks(s, a, b, CRASH_SPEED + 1)).toEqual([a]);
    expect(whoBreaks(s, a, b, CRASH_SPEED - 1)).toEqual([]);
  });
});

describe('crashes in co-op', () => {
  it('a friend’s pose that ran into a machine at speed wrecks it on every copy', () => {
    const { s, a, b } = setup({ x: 1, y: 0 });
    a.pos = { x: 540, y: 503.2 }; a.speed = 6;
    // [x, y, dirX, dirY, speed, slip, steerA, steer, throttle, bump, implX, implY, implDirX, implDirY, struck]
    const r = step(s, [{ type: 'pose', by: ME, vehicle: a.id, p: [540, 503.3, 0, -1, -1, 0, 0, 0, 100, 6, 0, 0, 0, 0, b.id] }]);
    expect(r[0]).toBeNull();
    expect(a.wreck).toBeTruthy();
    expect(b.wreck).toBeUndefined();
    expect(a.drive).toBeUndefined();
    // a far-away machine named in a pose is ignored
    const t = setup({ x: 1, y: 0 });
    t.b.pos = { x: 300, y: 300 };
    step(t.s, [{ type: 'pose', by: ME, vehicle: t.a.id, p: [540, 519.9, 0, -1, 5, 0, 0, 0, 100, 6, 0, 0, 0, 0, t.b.id] }]);
    expect(t.a.wreck).toBeUndefined();
  });
});
