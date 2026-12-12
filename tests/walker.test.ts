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

describe('the wooden-doll bump (src/walk/farmer3d)', () => {
  it('flies to bits, lies there, then clicks back together exactly as it was', async () => {
    const { Farmer3D, SCATTER_S, REJOIN_S } = await import('../src/walk/farmer3d');
    const f = new Farmer3D('#3A7BD5');
    f.update(0.016, 10, 20, 0, 0, 1, 0, 0, false, 0);
    f.root.updateMatrixWorld(true);
    const before = f.root.children.length;
    let clonks = 0, rejoined = 0, at: number[] = [];
    f.onClonk = () => clonks++; f.onRejoin = () => rejoined++; f.rejoinAt = (x, y) => { at = [x, y]; };
    expect(f.breakApart(3, 0)).toBe(true);
    expect(f.breakApart(3, 0)).toBe(false);                               // already in bits
    expect(f.broken).toBe(true);
    for (let t = 0; t < SCATTER_S + REJOIN_S + 0.1; t += 0.016) f.update(0.016, 10, 20, 0, 0, 1, 0, 0, false, 0);
    expect(f.broken).toBe(false);
    expect(clonks).toBeGreaterThan(2);
    expect(rejoined).toBe(1);
    expect(at[0]).toBeGreaterThan(10);                                    // knocked along +x, puts itself back together further on
    expect(f.root.children.length).toBe(before);                         // every bit back with its parent
    f.update(0.016, 10, 20, 0, 0, 1, 0, 0, false, 0);
    expect(f.root.position.x).toBe(10);
  });
});

describe('a machine’s body box (bumping into it on foot)', () => {
  it('covers the whole machine, nose to tail and mirror to mirror, wherever it faces', async () => {
    const { footprint, outsideFootprint } = await import('../src/render/models');
    const f = footprint('t_mid');
    expect(f.front).toBeGreaterThan(2.2);                                 // well past the old circle in the middle
    expect(f.back).toBeLessThan(-1.8);
    expect(f.half).toBeGreaterThan(1);
    const pos = { x: 100, y: 50 }, dir = { x: 0, y: 1 };                  // facing +y
    const nose = outsideFootprint('t_mid', pos, dir, 100, 50 + f.front + 0.5);
    expect(nose.d).toBeCloseTo(0.5, 5); expect(nose.ny).toBeCloseTo(1, 5);
    const side = outsideFootprint('t_mid', pos, dir, 100 + f.half + 1, 50);
    expect(side.d).toBeCloseTo(1, 5); expect(Math.abs(side.nx)).toBeCloseTo(1, 5);
    expect(outsideFootprint('t_mid', pos, dir, 100, 50.2).d).toBeLessThan(0);   // inside
    expect(footprint('h_small').front).toBeGreaterThan(4);                // the header counts
  });
});
