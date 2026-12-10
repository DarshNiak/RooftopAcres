import { describe, expect, it } from 'vitest';
import { FIELDS, MAP_SIZE, PASTURES, POIS, ROADS, fieldPrice, inRiver, onRoad, rectsOverlap } from '../src/data/map';
import { createFarm } from '../src/sim/state';
import { step } from '../src/sim/tick';

describe('Willowbrook Valley map', () => {
  it('has 26 fields F1..F26 with the PRD starter sizes', () => {
    expect(FIELDS.map(f => f.num)).toEqual(Array.from({ length: 26 }, (_, i) => i + 1));
    expect(FIELDS[0].rect).toMatchObject({ w: 48, h: 32 });
    expect(FIELDS[1].rect).toMatchObject({ w: 64, h: 32 });
    expect(FIELDS.filter(f => f.startOwned).map(f => f.num)).toEqual([1, 2]);
    const areas = FIELDS.map(f => f.rect.w * f.rect.h);
    expect(Math.min(...areas)).toBe(48 * 32);
    expect(Math.max(...areas)).toBe(192 * 128);
  });
  it('fields sit on the 2 m coverage grid, inside the map, without overlaps', () => {
    for (const f of FIELDS) {
      const { x, y, w, h } = f.rect;
      for (const v of [x, y, w, h]) expect(v % 2).toBe(0);
      expect(x).toBeGreaterThanOrEqual(0); expect(y).toBeGreaterThanOrEqual(0);
      expect(x + w).toBeLessThanOrEqual(MAP_SIZE); expect(y + h).toBeLessThanOrEqual(MAP_SIZE);
      expect(f.soil).toBeGreaterThanOrEqual(-0.05); expect(f.soil).toBeLessThanOrEqual(0.10);
    }
    const others = [...FIELDS.map(f => ({ id: 'F' + f.num, r: f.rect })), ...POIS.map(p => ({ id: p.id, r: p.rect })), ...PASTURES.map(p => ({ id: p.id, r: p.rect }))];
    for (let i = 0; i < others.length; i++) for (let j = i + 1; j < others.length; j++) {
      expect(rectsOverlap(others[i].r, others[j].r, 4), `${others[i].id} vs ${others[j].id}`).toBe(false);
    }
  });
  it('no field touches a road or the river', () => {
    for (const f of FIELDS) {
      const { x, y, w, h } = f.rect;
      for (let yy = y; yy <= y + h; yy += 2) for (let xx = x; xx <= x + w; xx += 2) {
        expect(onRoad(xx, yy), `F${f.num} on road at ${xx},${yy}`).toBe(false);
        expect(inRiver(xx, yy), `F${f.num} in river at ${xx},${yy}`).toBe(false);
      }
    }
    expect(ROADS.length).toBeGreaterThan(3);
  });
  it('field price follows area × 2.6 × (1 + soil), rounded to 100', () => {
    expect(fieldPrice({ rect: { x: 0, y: 0, w: 64, h: 48 }, soil: 0 })).toBe(8000);
    for (const f of FIELDS) expect(fieldPrice(f) % 100).toBe(0);
  });
});

describe('new farm & clock', () => {
  it('creates a standard farm per §9.1', () => {
    const s = createFarm({ farmId: 'x', name: 'Test', owner: 'me' });
    expect(s.money).toBe(6000); expect(s.loan).toBe(10000);
    expect(s.fields.filter(f => f.owned).map(f => f.num)).toEqual([1, 2]);
    expect(s.clock).toEqual({ day: 1, minute: 360 });
  });
  it('1 game day = 12 real minutes = 7200 ticks', () => {
    const s = createFarm({ farmId: 'x', name: 'Test', owner: 'me' });
    for (let i = 0; i < 7200; i++) step(s);
    expect(s.clock).toEqual({ day: 2, minute: 360 });
  });
  it('is deterministic: same seed → same farm', () => {
    expect(JSON.stringify(createFarm({ farmId: 'a', name: 'n', owner: 'me', seed: 5 }))).toBe(JSON.stringify(createFarm({ farmId: 'a', name: 'n', owner: 'me', seed: 5 })));
  });
});
