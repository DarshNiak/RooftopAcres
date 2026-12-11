import { describe, expect, it } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { SILO_SPOT } from '../src/sim/jobs';
import { trailOf } from '../src/sim/vehicles';
import { POIS } from '../src/data/map';
import { price } from '../src/sim/market';
import { milestoneCoins } from '../src/sim/milestones';
/** money without milestone rewards (checked on their own in progression.test) */
const net = (s: GameState) => s.money - milestoneCoins(s);

const ME = 'yumpri';

function setup() {
  const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
  const t = s.vehicles.find(v => v.model === 't_rusty')!, tr = s.vehicles.find(v => v.model === 'tr_small')!;
  step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
  const off = trailOf(t.model, tr.model);
  t.pos = { x: tr.pos.x + tr.dir.x * off, y: tr.pos.y + tr.dir.y * off }; t.dir = { ...tr.dir };
  expect(step(s, [{ type: 'hitch', by: ME, vehicle: t.id }])).toEqual([null]);
  return { s, t, tr };
}

describe('delivery runs (§1a.5)', () => {
  it('keeps one order each for the Mill, the Co-op and town', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    expect(s.orders.map(o => o.drop).sort()).toEqual(['coop', 'mill', 'town']);
  });

  it('load at the silo, drive to the order, deliver: order pay + smooth-driving tip', () => {
    const { s, t, tr } = setup();
    const o = s.orders.find(o => o.drop === 'mill')!;
    s.storage[o.good] = o.litres + 500;
    expect(step(s, [{ type: 'loadTrailer', by: ME, vehicle: t.id, good: o.good }])[0]).toMatch(/silo/);
    t.pos = { ...SILO_SPOT }; step(s);
    expect(step(s, [{ type: 'loadTrailer', by: ME, vehicle: t.id, good: o.good }])).toEqual([null]);
    // the grain flows in over a few seconds instead of appearing at once
    expect(tr.tank!.litres).toBe(120); expect(tr.loading).toBeDefined();
    step(s); expect(tr.tank!.litres).toBe(240);
    for (let i = 0; i < 80 && tr.loading; i++) step(s);
    expect(tr.loading).toBeUndefined();
    expect(tr.tank).toEqual({ good: o.good, litres: o.litres + 500 });
    expect(s.storage[o.good] ?? 0).toBe(0);
    expect(step(s, [{ type: 'deliver', by: ME, vehicle: t.id }])[0]).toMatch(/Drive to/);
    const mill = POIS.find(p => p.id === 'mill')!.rect;
    t.pos = { x: mill.x + 60, y: mill.y + 80 }; step(s);
    drainEvents();
    const m0 = net(s);
    expect(step(s, [{ type: 'deliver', by: ME, vehicle: t.id }])).toEqual([null]);
    const ev = drainEvents().find(e => e.k === 'delivered')!;
    expect(ev).toMatchObject({ k: 'delivered', stars: 3, order: o.who });
    const extra = Math.round(0.5 * price(s, o.good) * 1.05);
    const base = o.coins + extra;
    expect(net(s) - m0).toBe(base + Math.round(base * 0.15 / 10) * 10);
    expect(tr.tank!.litres).toBe(0);
    expect(s.orders.filter(x => x.drop === 'mill')).toHaveLength(1); // a new order took its place
    expect(s.orders.some(x => x.id === o.id)).toBe(false);
  });

  it('bumps on the way cost driving-score stars', () => {
    const { s, t, tr } = setup();
    s.storage.wheat = 3000;
    t.pos = { ...SILO_SPOT }; step(s);
    step(s, [{ type: 'loadTrailer', by: ME, vehicle: t.id, good: 'wheat' }]);
    for (let i = 0; i < 60 && tr.loading; i++) step(s);
    tr.trip!.bumps = 3;
    const town = POIS.find(p => p.id === 'town')!.rect;
    t.pos = { x: town.x + 20, y: town.y - 2 }; step(s);
    drainEvents();
    step(s, [{ type: 'deliver', by: ME, vehicle: t.id }]);
    expect(drainEvents().find(e => e.k === 'delivered')).toMatchObject({ stars: 1 });
  });
});

describe('loading takes time (grain flows in)', () => {
  it('stops with what is loaded when the tractor drives off, and a full trailer stops by itself', () => {
    const { s, t, tr } = setup();
    s.storage.wheat = 50_000;
    t.pos = { ...SILO_SPOT }; step(s);
    step(s, [{ type: 'loadTrailer', by: ME, vehicle: t.id, good: 'wheat' }]);
    expect(step(s, [{ type: 'loadTrailer', by: ME, vehicle: t.id, good: 'wheat' }])[0]).toMatch(/Already/);
    expect(step(s, [{ type: 'deliver', by: ME, vehicle: t.id }])[0]).toMatch(/loaded/);
    step(s); step(s);
    const part = tr.tank!.litres;
    expect(part).toBeGreaterThan(300); expect(part).toBeLessThan(6000);
    t.pos = { x: SILO_SPOT.x + 40, y: SILO_SPOT.y }; step(s);     // drove away mid-fill
    expect(tr.loading).toBeUndefined();
    expect(tr.tank!.litres).toBe(part);
    expect(s.storage.wheat).toBe(50_000 - part);
    t.pos = { ...SILO_SPOT }; step(s);
    step(s, [{ type: 'loadTrailer', by: ME, vehicle: t.id, good: 'wheat' }]);
    for (let i = 0; i < 100 && tr.loading; i++) step(s);
    expect(tr.tank!.litres).toBe(6000);                          // topped up to the trailer's capacity, silo keeps the rest
    expect(s.storage.wheat).toBe(44_000);
  });
});
