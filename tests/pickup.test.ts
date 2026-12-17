// The Koyota Haulux pickup (v0.61): a 2.8 L turbo diesel on a torque curve, a six-speed automatic with a torque
// converter and lock-up, rear-wheel drive in D (2H) and all four in L (4L low range), car tyres, air drag, a governor
// at 100 km/h — and a 1 000 L tub that loads, tips, delivers and takes the combine's pipe like a trailer.
import { describe, expect, it } from 'vitest';
import { createFarm, type GameState, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { MACHINES } from '../src/data/machines';
import { gearLabel, specOf, torqueAt } from '../src/sim/drivetrain';
import { massOf, PICKUP, pickupDriven } from '../src/sim/physics';
import { drivePose, topSpeed } from '../src/sim/manual';
import { SILO_SPOT } from '../src/sim/jobs';
import { POIS } from '../src/data/map';
import type { Command } from '../src/sim/commands';

const ME = 'yumpri';
const ok = (s: GameState, c: Command) => expect(step(s, [c])).toEqual([null]);
const ROAD = { x: 460, y: 300 };

/** A farm with a Haulux bought, parked on the road facing along it. */
function withPickup(): { s: GameState; p: Vehicle } {
  const s = createFarm({ farmId: 'p', name: 'P', owner: ME });
  s.money = 1e6;
  ok(s, { type: 'buyMachine', by: ME, model: 'ut_haulux' });
  const p = s.vehicles.find(v => v.model === 'ut_haulux')!;
  p.pos = { ...ROAD }; p.dir = { x: 0, y: 1 };
  drainEvents();
  return { s, p };
}

/** Floor it (or hold `throttle`%) for `secs`, kept on the same spot of ground; when it passed 100 km/h, which gears it used. */
function drive(s: GameState, p: Vehicle, secs: number, throttle = 100, at = ROAD) {
  ok(s, { type: 'drive', by: ME, vehicle: p.id, steer: 0, throttle });
  const gears: string[] = []; let t100 = -1, lug = 0;
  for (let i = 0; i < secs * 10 && p.drive; i++) {
    p.pos = { ...at };
    step(s);
    const e = p.drive?.eng;
    if (!e) continue;
    const g = gearLabel(e, p.drive!.gear ?? 'D', false);
    if (gears[gears.length - 1] !== g) gears.push(g);
    if (t100 < 0 && p.speed * 3.6 >= 99) t100 = (i + 1) / 10;
    if (e.lug > lug) lug = e.lug;
  }
  return { kmh: p.speed * 3.6, t100, gears, lug, eng: p.drive?.eng };
}

/** The pickup on field 1, worked to `state`, in gear `gear`. */
function onField(state: string, gear: 'D' | 'L', litres = 0) {
  const { s, p } = withPickup();
  const f = s.fields.find(f => f.num === 1)!;
  Object.assign(f, { cells: undefined, state, crop: null, growth: 0 });
  const at = { x: f.rect.x + f.rect.w / 2, y: f.rect.y + f.rect.h / 2 };
  p.pos = { ...at }; p.dir = { x: 1, y: 0 };
  if (litres) p.tank = { good: 'wheat', litres };
  ok(s, { type: 'enterDrive', by: ME, vehicle: p.id });
  ok(s, { type: 'gear', by: ME, vehicle: p.id, gear });
  return { s, p, at };
}

describe('Koyota Haulux: engine and gearbox', () => {
  it('is a 201 hp, 500 Nm diesel with a 1 000 L tub (≈750 kg of grain, inside its tonne of payload)', () => {
    const d = MACHINES.ut_haulux;
    expect(d).toMatchObject({ kind: 'pickup', hp: 201, capacity: 1000, roadSpeed: 27.8 });
    const sp = specOf('ut_haulux');
    // the torque plateau and the rated point: 500 Nm from 1 600 to 2 800 rpm, 150 kW (201 hp) at 3 400
    expect(torqueAt(sp, 1600)).toBeCloseTo(500, 0);
    expect(torqueAt(sp, 2200)).toBeCloseTo(500, 0);
    expect(torqueAt(sp, 2800)).toBeCloseTo(500, 0);
    const kw = torqueAt(sp, 3400) * 3400 * 2 * Math.PI / 60 / 1000;
    expect(kw / 0.7457).toBeGreaterThan(198); expect(kw / 0.7457).toBeLessThan(204);
    // off boost at idle it has little; past the limiter nothing
    expect(torqueAt(sp, 800)).toBeLessThan(260);
    expect(torqueAt(sp, 4400)).toBe(0);
    expect(sp.road).toHaveLength(6);
    expect(sp.tc).toBeDefined();
    expect(massOf({ ...withPickup().p, tank: { good: 'wheat', litres: 1000 } }) - PICKUP.kerb).toBe(750);
  });

  it('0–100 km/h in about 11 s on the road, up through all six gears in order, then held at 100 by the governor', () => {
    const { s, p } = withPickup();
    ok(s, { type: 'enterDrive', by: ME, vehicle: p.id });
    const r = drive(s, p, 40);
    expect(r.t100).toBeGreaterThan(9); expect(r.t100).toBeLessThan(13.5);
    expect(r.gears.slice(0, 6)).toEqual(['D1', 'D2', 'D3', 'D4', 'D5', 'D6']);
    expect(r.kmh).toBeGreaterThan(99); expect(r.kmh).toBeLessThan(100.5);
    expect(r.eng!.gi).toBe(5);
  });

  it('cruising at 80 it sits in 6th with the converter locked, the diesel barely turning over', () => {
    const { s, p } = withPickup();
    ok(s, { type: 'enterDrive', by: ME, vehicle: p.id });
    const r = drive(s, p, 40, 80);
    expect(r.kmh).toBeGreaterThan(78); expect(r.kmh).toBeLessThan(81);
    expect(gearLabel(r.eng, 'D', false)).toBe('D6');
    expect(r.eng!.slip).toBe(false);
    expect(r.eng!.rpm).toBeGreaterThan(1100); expect(r.eng!.rpm).toBeLessThan(1500);
  });

  it('a tonne-less tub still costs time: 0–100 laden is slower than empty', () => {
    const a = withPickup(); ok(a.s, { type: 'enterDrive', by: ME, vehicle: a.p.id });
    const b = withPickup(); b.p.tank = { good: 'wheat', litres: 1000 }; ok(b.s, { type: 'enterDrive', by: ME, vehicle: b.p.id });
    const empty = drive(a.s, a.p, 30).t100, laden = drive(b.s, b.p, 30).t100;
    expect(laden).toBeGreaterThan(empty + 1.5);
  });
});

describe('Koyota Haulux: 2H, 4L and where the weight sits', () => {
  it('in 2H only the rear wheels drive: most of a load in the tub, and accelerating, put weight on them', () => {
    const { p } = withPickup();
    const empty = pickupDriven(p, false, 0);
    expect(empty).toBeCloseTo(PICKUP.kerb * PICKUP.rear, 5);
    expect(pickupDriven(p, false, 3)).toBeGreaterThan(empty);                    // squat: weight moves back
    p.tank = { good: 'wheat', litres: 1000 };
    expect(pickupDriven(p, false, 0) - empty).toBeCloseTo(750 * PICKUP.bedRear, 5);
    expect(pickupDriven(p, true, 0)).toBe(massOf(p));                           // 4L: every wheel pulls
  });

  it('on fresh ploughing an empty one in 2H spins its rear wheels and bogs; in 4L it pulls away', () => {
    const two = onField('PLOUGHED', 'D'), four = onField('PLOUGHED', 'L');
    const r2 = drive(two.s, two.p, 30, 100, two.at), r4 = drive(four.s, four.p, 30, 100, four.at);
    expect(r2.kmh).toBeLessThan(25);
    expect(r2.lug).toBeGreaterThan(0);
    expect(r4.kmh).toBeGreaterThan(36);
    expect(r4.kmh).toBeLessThanOrEqual(40.1);                                   // low range tops out at 40
  });

  it('…and a full tub over the rear axle gives 2H the grip it lacked empty', () => {
    const empty = onField('PLOUGHED', 'D'), laden = onField('PLOUGHED', 'D', 1000);
    expect(drive(laden.s, laden.p, 30, 100, laden.at).kmh).toBeGreaterThan(drive(empty.s, empty.p, 30, 100, empty.at).kmh + 10);
  });

  it('top speed follows the ground under it: 100 on tarmac, 70 on grass, 40 in low range', () => {
    const { s, p } = withPickup();
    ok(s, { type: 'enterDrive', by: ME, vehicle: p.id });
    expect(topSpeed(s, p)).toBeCloseTo(27.8, 5);
    ok(s, { type: 'gear', by: ME, vehicle: p.id, gear: 'L' });
    expect(topSpeed(s, p)).toBeCloseTo(11.1, 5);
    ok(s, { type: 'gear', by: ME, vehicle: p.id, gear: 'D' });
    p.pos = { x: 5, y: 5 };
    expect(topSpeed(s, p)).toBeCloseTo(27.8 * 0.7, 5);
  });
});

describe('Koyota Haulux: the tub is its own trailer', () => {
  it('loads at the silo up to 1 000 L (the silo keeps the rest), tips back in, and drives orders to town', () => {
    const { s, p } = withPickup();
    expect(p.tank?.litres ?? 0).toBe(0);                                      // bought empty (like a trailer)
    ok(s, { type: 'enterDrive', by: ME, vehicle: p.id });
    s.storage.wheat = 3000;
    p.pos = { ...SILO_SPOT }; step(s);
    ok(s, { type: 'loadTrailer', by: ME, vehicle: p.id, good: 'wheat' });
    for (let i = 0; i < 60 && p.loading; i++) step(s);
    expect(p.tank).toEqual({ good: 'wheat', litres: 1000 });
    expect(s.storage.wheat).toBe(2000);
    // tip it back into the silo
    ok(s, { type: 'tipTrailer', by: ME, vehicle: p.id });
    for (let i = 0; i < 60 && p.tipping; i++) step(s);
    expect(p.tank!.litres).toBe(0);
    expect(s.storage.wheat).toBe(3000);
    // load again and sell in town
    ok(s, { type: 'loadTrailer', by: ME, vehicle: p.id, good: 'wheat' });
    for (let i = 0; i < 60 && p.loading; i++) step(s);
    const town = POIS.find(q => q.id === 'town')!.rect;
    p.pos = { x: town.x + 20, y: town.y - 2 }; step(s);
    drainEvents();
    const m0 = s.money;
    ok(s, { type: 'deliver', by: ME, vehicle: p.id });
    expect(drainEvents().some(e => e.k === 'delivered')).toBe(true);
    expect(s.money).toBeGreaterThan(m0);
    expect(p.tank!.litres).toBe(0);
  });

  it('the combine’s pipe pours into the tub alongside, up to what it holds', () => {
    const { s, p } = withPickup();
    const h = s.vehicles.find(v => v.model === 'h_starter')!;
    h.pos = { x: 700, y: 600 }; h.dir = { x: 1, y: 0 };
    // the tub (1.8 m behind the pickup's centre) right beside the combine
    p.pos = { x: 701.8, y: 606 }; p.dir = { x: 1, y: 0 };
    ok(s, { type: 'enterDrive', by: ME, vehicle: h.id });
    h.tank = { good: 'wheat', litres: 3000 };
    ok(s, { type: 'pipe', by: ME, vehicle: h.id, on: true });
    for (let i = 0; i < 60; i++) step(s);
    expect(p.tank).toEqual({ good: 'wheat', litres: 1000 });
    expect(h.tank.litres).toBe(2000);
    drainEvents();
  });
});

describe('Koyota Haulux: what it is and isn’t', () => {
  it('a guest’s pose at full speed passes the anti-cheat check; faster than any machine can go does not', () => {
    const { s, p } = withPickup();
    ok(s, { type: 'enterDrive', by: ME, vehicle: p.id });
    const pose = (v: number) => [p.pos.x, p.pos.y + v * 0.1, 0, 1, v, 0, 0, 0, 100, 0];
    expect(drivePose(s, ME, p.id, pose(27.8))).toBeNull();
    expect(drivePose(s, ME, p.id, pose(31))).toBe('Bad pose');
  });

  it('you drive it yourself: it can’t hitch tools and hired hands won’t take it', () => {
    const { s, p } = withPickup();
    expect(step(s, [{ type: 'autoDrive', by: ME, vehicle: p.id }])[0]).toMatch(/Hired hands/);
    ok(s, { type: 'enterDrive', by: ME, vehicle: p.id });
    expect(step(s, [{ type: 'hitch', by: ME, vehicle: p.id }])[0]).toMatch(/Only tractors/);
  });
});
