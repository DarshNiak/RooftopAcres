import { describe, expect, it } from 'vitest';
import { createFarm, type GameState, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { CRASH_SPEED, whoBreaks } from '../src/sim/wreck';

// Crashes (sim/wreck.ts): the machine a front hits falls apart; head to head, both; repaired on foot.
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
  it('driving front-first into a machine’s side wrecks the one that was hit, not the one that hit', () => {
    const { s, a, b } = setup({ x: 1, y: 0 });
    ram(s, a);
    expect(b.wreck).toBeTruthy();
    expect(a.wreck).toBeUndefined();
    expect(a.drive?.by).toBe(ME);                                         // still in the cab
    expect(drainEvents().filter(e => e.k === 'wreck')).toEqual([{ k: 'wreck', vehicle: b.id, by: ME }]);
  });
  it('head to head, both fall apart; the driver is out and repairs it on foot', () => {
    const { s, a, b } = setup({ x: 0, y: 1 });
    ram(s, a);
    expect(a.wreck).toBeTruthy();
    expect(b.wreck).toBeTruthy();
    expect(a.drive).toBeUndefined();
    expect(drainEvents().filter(e => e.k === 'wreck').map(e => (e as { vehicle: number }).vehicle).sort()).toEqual([a.id, b.id].sort());
    // in bits: can't drive it, no hired driver takes it
    expect(step(s, [{ type: 'enterDrive', by: ME, vehicle: a.id }])[0]).toMatch(/repair/);
    // a farmer walks up and repairs it: back to normal
    expect(step(s, [{ type: 'repair', by: ME, vehicle: a.id }])[0]).toBeNull();
    expect(a.wreck).toBeUndefined();
    expect(step(s, [{ type: 'enterDrive', by: ME, vehicle: a.id }])[0]).toBeNull();
  });

  it('a gentle nudge breaks nothing', () => {
    const { s, a, b } = setup({ x: 1, y: 0 });
    a.pos = { x: 540, y: 503.4 };
    ram(s, a, 40, 15);
    expect(a.wreck).toBeUndefined(); expect(b.wreck).toBeUndefined();
  });
  it('who breaks: the one a front hits', () => {
    const { s, a, b } = setup({ x: 0, y: 1 });
    a.dir = { x: 0, y: 1 };                                               // a's back into b's nose: a breaks
    expect(whoBreaks(s, a, b, CRASH_SPEED + 1)).toEqual([a]);
    expect(whoBreaks(s, a, b, CRASH_SPEED - 1)).toEqual([]);
    b.dir = { x: 1, y: 0 };                                               // a's back into b's side: nobody's front — b, driven into
    expect(whoBreaks(s, a, b, CRASH_SPEED + 1)).toEqual([b]);
    a.dir = { x: 0, y: -1 };                                              // a's nose into b's side: b
    expect(whoBreaks(s, a, b, CRASH_SPEED + 1)).toEqual([b]);
  });
});

describe('crashes in co-op', () => {
  it('a friend’s pose that ran into a machine at speed wrecks it on every copy', () => {
    const { s, a, b } = setup({ x: 1, y: 0 });
    a.pos = { x: 540, y: 503.2 }; a.speed = 6;
    // [x, y, dirX, dirY, speed, slip, steerA, steer, throttle, bump, implX, implY, implDirX, implDirY, struck]
    const r = step(s, [{ type: 'pose', by: ME, vehicle: a.id, p: [540, 503.3, 0, -1, -1, 0, 0, 0, 100, 6, 0, 0, 0, 0, b.id] }]);
    expect(r[0]).toBeNull();
    expect(b.wreck).toBeTruthy();                                         // its nose hit b's side
    expect(a.wreck).toBeUndefined();
    // a far-away machine named in a pose is ignored
    const t = setup({ x: 1, y: 0 });
    t.b.pos = { x: 300, y: 300 };
    step(t.s, [{ type: 'pose', by: ME, vehicle: t.a.id, p: [540, 519.9, 0, -1, 5, 0, 0, 0, 100, 6, 0, 0, 0, 0, t.b.id] }]);
    expect(t.a.wreck).toBeUndefined(); expect(t.b.wreck).toBeUndefined();
  });
});
