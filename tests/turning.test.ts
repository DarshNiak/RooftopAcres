// Hand driving and hired drivers turn on the same circle (user report after M6: auto drive
// turned much tighter than a player can steer). Both use turnRadius(model) at full lock,
// widened by tyre grip at speed.
import { describe, expect, it } from 'vitest';
import { createFarm, type GameState, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drive } from '../src/sim/vehicles';
import { pivotOffset, turnRadius } from '../src/data/machines';
import { drainEvents } from '../src/sim/events';

const ME = 'yumpri';
const heading = (v: Vehicle) => Math.atan2(v.dir.y, v.dir.x);

/** Radius of the circle driven: path length / heading change, over a steady part of the turn. */
function measure(s: GameState, v: Vehicle, tick: () => void): number {
  for (let i = 0; i < 15; i++) tick(); // settle (steering lag, speed)
  let len = 0, turned = 0, h = heading(v), p = { ...v.pos };
  for (let i = 0; i < 400 && turned < 1.2; i++) {
    tick();
    len += Math.hypot(v.pos.x - p.x, v.pos.y - p.y); p = { ...v.pos };
    let d = heading(v) - h; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
    turned += Math.abs(d); h = heading(v);
  }
  drainEvents();
  expect(turned).toBeGreaterThan(1);
  return len / turned;
}

function inField() {
  const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
  const t = s.vehicles.find(v => v.model === 't_rusty')!;
  const f = s.fields.find(f => f.num === 9)!; // a big field, nothing in the way
  t.pos = { x: f.rect.x + f.rect.w / 2, y: f.rect.y + f.rect.h / 2 }; t.dir = { x: 1, y: 0 };
  return { s, t };
}

describe('turning circle: hand driving = hired driver', () => {
  it('Old Rusty at full lock turns on the same circle either way', () => {
    const r = turnRadius('t_rusty');
    const a = inField();
    expect(step(a.s, [{ type: 'enterDrive', by: ME, vehicle: a.t.id }])).toEqual([null]);
    step(a.s, [{ type: 'drive', by: ME, vehicle: a.t.id, steer: 100, throttle: 45 }]);
    const hand = measure(a.s, a.t, () => step(a.s));

    const b = inField();
    const t = b.t;
    // a headland turn point far behind: the driver steers full lock all the way round
    t.path = [{ x: t.pos.x - 30, y: t.pos.y + 1, s: 3 }, { x: t.pos.x - 60, y: t.pos.y + 1, s: 3 }];
    t.pathIdx = 0; t.speed = 3;
    const auto = measure(b.s, t, () => drive(b.s, t, 0.1));

    console.log(`turning radius: hand ${hand.toFixed(2)} m, hired ${auto.toFixed(2)} m, full lock ${r.toFixed(2)} m`);
    expect(Math.abs(hand - r) / r).toBeLessThan(0.08);
    expect(Math.abs(auto - r) / r).toBeLessThan(0.08);
  });

  it('a hired driver can still reach a point beside it (backs up instead of circling)', () => {
    const { s, t } = inField();
    t.path = [{ x: t.pos.x + 1, y: t.pos.y + 3, s: 1 }];
    t.pathIdx = 0;
    let n = 0, backed = false;
    while (!drive(s, t, 0.1) && n < 600) { n++; backed ||= t.speed < 0; }
    expect(n).toBeLessThan(600);
    expect(backed).toBe(true);
  });
});

describe('turning about the axle that does not steer (user report: reversing felt unnatural)', () => {
  // the rear axle of a tractor rolls straight along its heading (no sideways slide); the nose
  // swings. Backing up with full lock, the tail follows its rear wheels and the nose swings wide.
  const sideways = (throttle: number) => {
    const a = inField();
    const t = a.t;
    expect(step(a.s, [{ type: 'enterDrive', by: ME, vehicle: t.id }])).toEqual([null]);
    step(a.s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 100, throttle }]);
    const po = pivotOffset(t.model);
    for (let i = 0; i < 20; i++) step(a.s);
    let rearSide = 0, frontSide = 0, along = 0;
    for (let i = 0; i < 60; i++) {
      const r0 = { x: t.pos.x + t.dir.x * po, y: t.pos.y + t.dir.y * po }, f0 = { x: t.pos.x - t.dir.x * po, y: t.pos.y - t.dir.y * po };
      const d = { ...t.dir };
      step(a.s);
      const r1 = { x: t.pos.x + t.dir.x * po, y: t.pos.y + t.dir.y * po }, f1 = { x: t.pos.x - t.dir.x * po, y: t.pos.y - t.dir.y * po };
      rearSide += Math.abs(-(r1.x - r0.x) * d.y + (r1.y - r0.y) * d.x);
      frontSide += Math.abs(-(f1.x - f0.x) * d.y + (f1.y - f0.y) * d.x);
      along += (r1.x - r0.x) * d.x + (r1.y - r0.y) * d.y;
    }
    drainEvents();
    return { rearSide, frontSide, along };
  };
  it('forward: the rear axle rolls, the nose swings', () => {
    const m = sideways(45);
    expect(m.along).toBeGreaterThan(1);
    expect(m.rearSide).toBeLessThan(m.frontSide * 0.25);
  });
  it('reverse: the tail follows its rear wheels, the nose swings wide', () => {
    const m = sideways(-60);
    expect(m.along).toBeLessThan(-1);
    expect(m.rearSide).toBeLessThan(m.frontSide * 0.25);
  });
});
