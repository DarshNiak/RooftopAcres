import { describe, expect, it } from 'vitest';
import { createFarm, type GameState, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { attach } from '../src/sim/vehicles';
import { bounce, lateral, longitudinal, rigOf, surfaceAt } from '../src/sim/physics';
import { MACHINES } from '../src/data/machines';

// M5.5: hand-driving physics. Everything runs through step(), so thousands of ticks take milliseconds.
const ME = 'yumpri';
const farm = () => createFarm({ farmId: 'f', name: 'T', owner: ME });
const get = (s: GameState, model: string) => s.vehicles.find(v => v.model === model)!;
const F12 = (s: GameState) => s.fields.find(f => f.num === 12)!; // 488..616 × 450..562, open ground

function drive(s: GameState, t: Vehicle, at: { x: number; y: number }, dir: { x: number; y: number }) {
  if (!t.drive) step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
  t.pos = { ...at }; t.dir = { ...dir }; t.speed = 0; t.slip = 0;
  const pulled = s.vehicles.find(v => v.id === t.implement);
  if (pulled) { pulled.pos = { x: at.x - dir.x * 5, y: at.y - dir.y * 5 }; pulled.dir = { ...dir }; }
  return (steer: number, throttle: number, ticks: number) => {
    step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer, throttle }]);
    for (let i = 1; i < ticks; i++) step(s);
  };
}
/** Ticks to reach a speed with the pedal down (max 600). */
function timeTo(s: GameState, t: Vehicle, speed: number) {
  step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: 100 }]);
  let n = 1;
  while (t.speed < speed && n < 600) { step(s); n++; }
  return n;
}
/** Metres travelled from `v0` to a stop with full brake. */
function stopDist(s: GameState, t: Vehicle) {
  const x0 = t.pos.x, y0 = t.pos.y;
  step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: -100 }]);
  while (t.speed > 0.01) step(s);
  return Math.hypot(t.pos.x - x0, t.pos.y - y0);
}
const ROAD = { x: 460, y: 300 }, SOUTH = { x: 0, y: 1 };

describe('hand-driving physics (M5.5)', () => {
  it('surfaces: road, grass, firm soil and loose worked soil', () => {
    const s = farm();
    expect(surfaceAt(s, 460, 500).kind).toBe('road');
    expect(surfaceAt(s, 440, 560).kind).toBe('grass');
    expect(surfaceAt(s, 520, 500).kind).toBe('soil');
    F12(s).state = 'PLOUGHED';
    expect(surfaceAt(s, 520, 500).kind).toBe('loose');
    const r = surfaceAt(s, 460, 500), l = surfaceAt(s, 520, 500);
    expect(l.crr).toBeGreaterThan(r.crr * 3); // loose soil drags far more than tarmac
    expect(l.mu).toBeLessThan(r.mu);
  });

  it('a heavy trailer: slower to get going, longer to stop', () => {
    const empty = farm(), full = farm();
    for (const s of [empty, full]) attach(s, get(s, 't_rusty'), get(s, 'tr_small'));
    get(full, 'tr_small').tank = { good: 'wheat', litres: 6000 };
    expect(rigOf(full, get(full, 't_rusty')).mass - rigOf(empty, get(empty, 't_rusty')).mass).toBe(4500);
    const times = [empty, full].map(s => { drive(s, get(s, 't_rusty'), ROAD, SOUTH); return timeTo(s, get(s, 't_rusty'), 7); });
    expect(times[1]).toBeGreaterThan(times[0] * 1.3);
    const stops = [empty, full].map(s => stopDist(s, get(s, 't_rusty')));
    expect(stops[1]).toBeGreaterThan(stops[0] * 1.2);
  });

  it('braking from road speed takes a few metres, not an instant stop', () => {
    const s = farm(), t = get(s, 't_rusty');
    drive(s, t, ROAD, SOUTH)(0, 100, 120);
    expect(t.speed).toBeCloseTo(MACHINES.t_rusty.roadSpeed!, 1);
    const d = stopDist(s, t);
    expect(d).toBeGreaterThan(3);
    expect(d).toBeLessThan(9);
  });

  it('a lowered plough pulls hard; more horsepower gets going quicker', () => {
    const s = farm(), t = get(s, 't_rusty'), p = get(s, 'p_small');
    F12(s).state = 'STUBBLE';
    attach(s, t, p);
    const at = { x: 500, y: 460 };
    drive(s, t, at, SOUTH);
    const up = timeTo(s, t, 4.5);
    drive(s, t, at, SOUTH);
    p.lowered = true;
    const down = timeTo(s, t, 4.5);
    expect(down).toBeGreaterThan(up);
    // the same plough behind a bigger tractor
    const s2 = farm(), big = { ...get(s2, 't_rusty'), id: 999, model: 't_mid' } as Vehicle;
    s2.vehicles.push(big);
    attach(s2, big, get(s2, 'p_small'));
    drive(s2, big, at, SOUTH);
    get(s2, 'p_small').lowered = true;
    expect(timeTo(s2, big, 4.5)).toBeLessThan(down);
  });

  it('coasting: loose ploughed soil stops you sooner than the road', () => {
    const dists = (['road', 'loose'] as const).map(kind => {
      const s = farm(), t = get(s, 't_rusty');
      F12(s).state = 'PLOUGHED';
      const at = kind === 'road' ? ROAD : { x: 500, y: 455 };
      const go = drive(s, t, at, SOUTH);
      t.speed = 5;
      go(0, 0, 1);
      const x0 = t.pos.y;
      while (t.speed > 0.01) step(s);
      return t.pos.y - x0;
    });
    expect(dists[1]).toBeLessThan(dists[0] * 0.8);
  });

  it('grip: the same steering at speed runs wider than slowly; slippery ground runs wider still', () => {
    // pure function: curvature actually held at 8 m/s vs 2 m/s, full lock on a 5.5 m radius
    const s = farm();
    const road = surfaceAt(s, 460, 500); F12(s).state = 'PLOUGHED'; const loose = surfaceAt(s, 520, 500);
    const k = 1 / 5.5;
    const yaw = (v: number, surf: typeof road) => lateral(v, 0, k, surf, 0.1).ang / (v * 0.1);
    expect(yaw(2, road)).toBeCloseTo(k, 6); // slow: the geometry decides
    expect(yaw(8, road)).toBeLessThan(k * 0.5); // fast: the tyres can't hold it, understeer
    expect(yaw(8, loose)).toBeLessThan(yaw(8, road));
    // through the sim: a full-lock turn on loose soil at work speed sweeps a wider arc than on firm soil
    const radius = (state: 'STUBBLE' | 'PLOUGHED') => {
      const s2 = farm(), t = get(s2, 't_rusty');
      F12(s2).state = state;
      const go = drive(s2, t, { x: 552, y: 470 }, SOUTH);
      go(100, 70, 1);
      t.steerA = 1;
      const d0 = { ...t.dir };
      for (let i = 0; i < 10; i++) { t.speed = 6; step(s2); } // same speed on both
      return 1 / Math.acos(d0.x * t.dir.x + d0.y * t.dir.y); // ∝ turn radius
    };
    expect(radius('PLOUGHED')).toBeGreaterThan(radius('STUBBLE'));
  });

  it('collisions: head-on bounces back a little; a graze slides along and barely counts', () => {
    const head = bounce(0, -8, { x: 0, y: 1 });
    expect(head.impact).toBe(8);
    expect(head.vy).toBeCloseTo(1.6, 6); // 20 % restitution
    expect(head.vx).toBe(0);
    // 15° graze along a wall: keeps most of its speed, small impact
    const graze = bounce(7.73, -2.07, { x: 0, y: 1 });
    expect(graze.impact).toBeCloseTo(2.07, 2);
    expect(graze.vx).toBeGreaterThan(7);
    // through the sim: drive at the shed's south wall (y = 666) at a shallow angle → slides along it
    const s = farm(), t = get(s, 't_rusty');
    const go = drive(s, t, { x: 478, y: 669.5 }, { x: 0.966, y: -0.259 });
    t.speed = 4;
    drainEvents();
    go(0, 50, 100);
    const bumps = drainEvents().filter(e => e.k === 'bump');
    expect(t.pos.y).toBeGreaterThan(666);
    expect(t.pos.x).toBeGreaterThan(490); // kept going along the wall
    expect(bumps.length).toBe(0); // a 15° graze at 4 m/s is not a crash
  });

  it('a crash into a wall head-on is a bump with the impact speed', () => {
    const s = farm(), t = get(s, 't_rusty');
    const go = drive(s, t, { x: 496, y: 690 }, { x: 0, y: -1 });
    drainEvents();
    go(0, 100, 150);
    const b = drainEvents().filter(e => e.k === 'bump');
    expect(b.length).toBeGreaterThan(0);
    expect((b[0] as { strength: number }).strength).toBeGreaterThan(4);
    expect(t.pos.y).toBeGreaterThan(666);
  });

  it('reversing a trailer on full lock folds it up to the drawbar stop, never into the tractor', () => {
    const s = farm(), t = get(s, 't_rusty'), tr = get(s, 'tr_small');
    attach(s, t, tr);
    const go = drive(s, t, ROAD, SOUTH);
    let sharpest = 1;
    go(100, -60, 1);
    for (let i = 0; i < 150; i++) { step(s); sharpest = Math.min(sharpest, t.dir.x * tr.dir.x + t.dir.y * tr.dir.y); }
    expect(sharpest).toBeLessThan(0.3); // it really jackknifes when reversing on lock
    expect(sharpest).toBeGreaterThan(0.16); // …but stops at ~80°
  });

  it('is cheap: 20 000 hand-driven ticks with a trailer in well under a second', () => {
    const s = farm(), t = get(s, 't_rusty');
    attach(s, t, get(s, 'tr_small'));
    const go = drive(s, t, ROAD, SOUTH);
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) go(i % 20 < 10 ? 30 : -30, 80, 100);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('longitudinal: never exceeds the governor speed, never reverses through a brake', () => {
    const rig = { mass: 5000, driven: 5000, braked: 5000, draft: 0, hp: 70, road: 8 };
    const road = surfaceAt(farm(), 460, 500);
    let v = 0;
    for (let i = 0; i < 200; i++) { v = longitudinal(v, 6, 0, rig, road, 0.1); expect(v).toBeLessThanOrEqual(6); }
    expect(v).toBeCloseTo(6, 6);
    for (let i = 0; i < 50; i++) { v = longitudinal(v, 0, 1, rig, road, 0.1); expect(v).toBeGreaterThanOrEqual(0); }
    expect(v).toBe(0);
  });
});
