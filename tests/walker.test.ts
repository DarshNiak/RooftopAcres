import { describe, expect, it } from 'vitest';
import { RUN_SPEED, WALK_SPEED, Walker, stickToWorld } from '../src/walk/walker';

const open = () => false;
const run = (w: Walker, secs: number, ix: number, iy: number, blocked = open) => { for (let t = 0; t < secs; t += 1 / 60) w.step(1 / 60, ix, iy, blocked); };

describe('walk mode: the farmer on foot', () => {
  it('a light push walks, a full push runs', () => {
    const a = new Walker(100, 100), b = new Walker(100, 100);
    run(a, 1, 0.5, 0); run(b, 1, 1, 0);
    expect(a.speed).toBeGreaterThan(WALK_SPEED * 0.6); expect(a.speed).toBeLessThanOrEqual(WALK_SPEED + 0.01);
    expect(b.speed).toBeGreaterThan(RUN_SPEED * 0.95); expect(b.speed).toBeLessThanOrEqual(RUN_SPEED + 0.01);
    expect(b.x).toBeGreaterThan(a.x);
  });
  it('stops when you let go, and turns to face where it goes', () => {
    const w = new Walker(100, 100, 0);
    run(w, 1, 0, 1);
    expect(w.face).toBeCloseTo(Math.PI / 2, 1);
    run(w, 1, 0, 0);
    expect(w.speed).toBeLessThan(0.05);
  });
  it('slides along a wall instead of sticking to it', () => {
    const wall = (x: number) => x > 105;
    const w = new Walker(104, 100);
    run(w, 1, 1, 1, (x) => wall(x));
    expect(w.x).toBeLessThanOrEqual(105);
    expect(w.y).toBeGreaterThan(102);                                     // kept going along it
  });
  it('jumps and lands', () => {
    const w = new Walker(100, 100);
    expect(w.jump()).toBe(true);
    expect(w.jump()).toBe(false);                                         // no double jump
    let top = 0, landed = 0;
    for (let t = 0; t < 1.2; t += 1 / 60) { w.step(1 / 60, 0, 0, open); top = Math.max(top, w.z); landed = Math.max(landed, w.landed); }
    expect(top).toBeGreaterThan(0.6); expect(w.grounded).toBe(true); expect(w.z).toBe(0); expect(landed).toBeGreaterThan(0.5);
  });
  it('is placed on a free spot near where it was asked', () => {
    const w = new Walker(0, 0);
    w.place(100, 100, (x, y) => Math.hypot(x - 100, y - 100) < 2);
    expect(Math.hypot(w.x - 100, w.y - 100)).toBeGreaterThanOrEqual(2);
    expect(Math.hypot(w.x - 100, w.y - 100)).toBeLessThan(4);
  });
  it('pushing the stick up moves up the screen, whichever way the camera faces', () => {
    for (const az of [Math.PI / 4, Math.PI * 3 / 4, -Math.PI / 4]) {
      const [x, y] = stickToWorld(0, 1, az);
      expect(x).toBeCloseTo(-Math.cos(az), 6); expect(y).toBeCloseTo(-Math.sin(az), 6);   // away from the camera
      const [rx, ry] = stickToWorld(1, 0, az);
      expect(rx * x + ry * y).toBeCloseTo(0, 6);                         // right is square to up
    }
  });
});
