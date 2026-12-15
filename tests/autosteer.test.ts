// Straight-line assist (v0.49, src/ui/autosteer.ts) driven through the real hand-driving physics:
// from a sloppy start it settles on the nearest row and holds it, without weaving.
import { describe, expect, it } from 'vitest';
import { createFarm, type Vehicle } from '../src/sim/state';
import { moveDriven } from '../src/sim/manual';
import { pivotOffset, turnRadius } from '../src/data/machines';
import { laneOffsets } from '../src/sim/lanes';
import { straightLine, DEADZONE } from '../src/ui/autosteer';

function run(model: string, width: number, start: { off: number; deg: number }, secs = 25, every = 6) {
  const s = createFarm({ farmId: 'f', name: 'T', owner: 'ann' });
  const f = s.fields.find(f => f.num === 1)!, r = f.rect, alongX = r.w >= r.h;
  const lanes = laneOffsets(alongX ? r.h : r.w, width);
  const lane = lanes[Math.min(2, lanes.length - 1)];
  const v = (s.vehicles.find(x => x.model === model) ?? { ...s.vehicles[0], model, kind: model.startsWith('h_') ? 'harvester' : 'tractor' }) as Vehicle;
  if (!s.vehicles.includes(v)) { v.id = 999; s.vehicles.push(v); }
  delete v.implement;
  const th = start.deg * Math.PI / 180, po = pivotOffset(v.model);
  v.dir = alongX ? { x: Math.cos(th), y: Math.sin(th) } : { x: -Math.sin(th), y: Math.cos(th) };
  // the turning point sits off the row by `off`, near the start of the field
  const p = alongX ? { x: r.x + 8, y: r.y + lane + start.off } : { x: r.x + lane + start.off, y: r.y + 8 };
  v.pos = { x: p.x - v.dir.x * po, y: p.y - v.dir.y * po };
  v.drive = { by: 'ann', steer: 0, throttle: 0 }; v.speed = 0; v.steerA = 0;
  let holding = false, sent = 0, flips = 0, last = 0;
  const err: number[] = [];
  for (let t = 0; t < secs; t += 1 / 60) {
    // the UI: every ~0.1 s, in steps of 5 (as drive.ts sends it)
    if (Math.round(t * 60) % every === 0) {
      const o = straightLine({ pos: v.pos, dir: v.dir, speed: v.speed, pivot: po, turnR: turnRadius(v.model), rect: r, width, wheel: 0, holding });
      holding = o.holding;
      const q = Math.round((o.steer ?? 0) * 100);   // the assist sends whole percent (drive.ts)
      if (t > secs * 0.6 && Math.sign(q) !== Math.sign(last) && q !== 0 && last !== 0) flips++;
      if (q !== 0) last = q;
      sent = q;
    }
    v.drive.steer = sent; v.drive.throttle = 70;
    moveDriven(s, v, 1 / 60);
    const pp = { x: v.pos.x + v.dir.x * po, y: v.pos.y + v.dir.y * po };
    err.push(alongX ? pp.y - (r.y + lane) : pp.x - (r.x + lane));
  }
  const head = Math.abs(Math.atan2(alongX ? v.dir.y : -v.dir.x, alongX ? Math.abs(v.dir.x) : Math.abs(v.dir.y))) * 180 / Math.PI;
  return { end: err[err.length - 1], worst: Math.max(...err.slice(-300).map(Math.abs)), head, holding, flips, speed: v.speed };
}

describe('straight-line assist', () => {
  for (const [model, width] of [['t_rusty', 2.5], ['t_mid', 4], ['h_starter', 4]] as const) {
    it(`${model} settles on the row from 0.9 m and 10° off`, () => {
      const o = run(model, width, { off: 0.9, deg: 10 });
      expect(o.holding).toBe(true);
      expect(o.worst).toBeLessThan(0.15);
      expect(o.head).toBeLessThan(1);
      expect(o.speed).toBeGreaterThan(1);
    });
  }
  it('stays steady on a slow phone (the wheel updated only 4 times a second)', () => {
    const o = run('t_mid', 4, { off: 0.9, deg: 10 }, 25, 15);
    expect(o.worst).toBeLessThan(0.2);
    expect(o.head).toBeLessThan(1.5);
  });
  it('does not grab a row you are crossing, and lets go when you turn the wheel', () => {
    const base = { pos: { x: 0, y: 0 }, dir: { x: 0.7071, y: 0.7071 }, speed: 3, pivot: -1, turnR: 4, rect: { x: -10, y: -10, w: 60, h: 30 }, width: 3, wheel: 0, holding: false };
    expect(straightLine(base).steer).toBeNull();
    const near = { ...base, dir: { x: 1, y: 0 } };
    expect(straightLine(near).holding).toBe(true);
    expect(straightLine({ ...near, wheel: DEADZONE * 2, holding: true }).steer).toBeNull();
    expect(straightLine({ ...near, speed: -2, holding: true }).steer).toBeNull();
  });
});
