// Tyre marks (render/tracks3d.ts): what each ground keeps of a tyre, and where none are left.
import { describe, expect, it } from 'vitest';
import { Scene } from 'three';
import { createFarm } from '../src/sim/state';
import { CAP, markAt, Tracks } from '../src/render/tracks3d';
import { inRect, onRoad, POIS, ROADS } from '../src/data/map';
import { mudAt } from '../src/sim/mud';
import type { GameState } from '../src/sim/state';
import { activeMud } from '../src/sim/mud';

const farm = () => createFarm({ farmId: 'trk', name: 'T', owner: 'yumpri' });
/** A stretch of open meadow 45 m long (x, x+45) at y: no road, field, yard or mud hole near it. */
function meadow(s: GameState): { x: number; y: number } {
  for (let y = 60; y < 1000; y += 7) for (let x = 40; x < 940; x += 9) {
    let ok = true;
    for (let d = 0; d <= 45 && ok; d += 1) for (const dy of [-3, 0, 3]) {
      const px = x + d, py = y + dy;
      if (onRoad(px, py, 1) || mudAt(s, px, py) || s.fields.some(f => inRect(px, py, f.rect, 1)) || POIS.some(p => inRect(px, py, p.rect, 1))) { ok = false; break; }
    }
    if (ok) return { x, y };
  }
  throw new Error('no meadow');
}
/** How many marks are showing (opacity in the colour buffer). */
const shown = (t: Tracks) => {
  const c = (t.mesh.geometry.attributes.color.array as Float32Array);
  let n = 0;
  for (let i = 0; i < CAP; i++) if (c[i * 16 + 3] > 0) n++;
  return n;
};

describe('tyre marks', () => {
  it('meadow, field soil (deepest when ploughed), yard gravel, snow; nothing on roads or in mud holes', () => {
    const s = farm();
    const f = s.fields.find(f => f.num === 1)!;
    const g0 = meadow(s);
    const grass = markAt(s, g0.x, g0.y, 0)!, yard = markAt(s, POIS[0].rect.x + 20, POIS[0].rect.y + 20, 0)!;
    Object.assign(f, { cells: undefined, state: 'STUBBLE' });
    const soil = markAt(s, f.rect.x + 5, f.rect.y + 5, 0)!;
    f.state = 'PLOUGHED';
    const loose = markAt(s, f.rect.x + 5, f.rect.y + 5, 0)!;
    expect([grass, yard, soil, loose].every(Boolean)).toBe(true);
    expect(new Set([grass, yard, soil, loose]).size).toBe(4);
    expect(loose.a).toBeGreaterThan(soil.a);
    expect(loose.life).toBeGreaterThan(grass.life);
    expect(markAt(s, g0.x, g0.y, 0.9)).not.toBe(grass);
    const [rx, ry] = ROADS[0].pts[0];
    expect(markAt(s, rx + 30, ry, 0)).toBeNull();
    const m = activeMud(s)[0];
    expect(markAt(s, m.x, m.y, 0)).toBeNull();
  });

  it('a machine driving leaves a line under each tyre; a jump starts a new line; a working plough leaves none of its own', () => {
    const s = farm(), t = new Tracks(new Scene()), g = meadow(s);
    const v = s.vehicles.find(v => v.model === 't_rusty')!;
    const tyres = [{ x: -1, z: 0.8, w: 0.4 }, { x: -1, z: -0.8, w: 0.4 }];
    const at = (x: number, now: number) => { t.lay(s, v, tyres, { x, y: g.y }, { x: 1, y: 0 }, now, 0); t.frame(now, true); };
    for (let i = 0; i <= 100; i++) at(g.x + i * 0.1, i * 16);   // 10 m on the meadow, a frame at a time
    const n = shown(t);
    expect(n).toBeGreaterThanOrEqual(2 * 9);
    expect(n).toBeLessThanOrEqual(2 * 11);
    // the quads lie under the tyres: 0.8 m either side of the line driven
    const p = t.mesh.geometry.attributes.position.array as Float32Array;
    const zs = new Set<number>(); for (let i = 0; i < n; i++) zs.add(Math.round((p[i * 12 + 2] + p[i * 12 + 5]) / 2 * 10) / 10);
    expect([...zs].sort((a, b) => a - b)).toEqual([g.y - 0.8, g.y + 0.8]);
    // a 40 m jump (a reload, a neighbour's tow): no streak across the map
    at(g.x + 40, 1700); at(g.x + 41.2, 1716);
    expect(shown(t)).toBe(n + 2);
    // a lowered tool behind it works the soil itself
    const pl = s.vehicles.find(x => x.model === 'p_small')!;
    pl.lowered = true;
    for (let i = 0; i < 10; i++) { t.lay(s, pl, tyres, { x: g.x + i, y: g.y }, { x: 1, y: 0 }, 1800 + i, 0); }
    t.frame(1820, true);
    expect(shown(t)).toBe(n + 2);
  });

  it('marks on the meadow are gone in about 20 s, and a new farm starts clean', () => {
    const s = farm(), t = new Tracks(new Scene()), g = meadow(s);
    const v = s.vehicles.find(v => v.model === 't_rusty')!;
    const tyres = [{ x: 0, z: 0, w: 0.4 }];
    for (let i = 0; i <= 10; i++) { t.lay(s, v, tyres, { x: g.x + i, y: g.y }, { x: 1, y: 0 }, 0, 0); }
    t.frame(0, true);
    expect(shown(t)).toBe(10);
    t.frame(9000, true);              // 9 s on: still there, still dark
    expect(shown(t)).toBe(10);
    t.frame(21000, true);             // 21 s on: a short trail, the meadow has sprung back
    expect(shown(t)).toBe(0);
    for (let i = 0; i <= 10; i++) { t.lay(s, v, tyres, { x: g.x + i, y: g.y }, { x: 1, y: 0 }, 1e6, 0); }
    t.frame(1e6, true);
    expect(shown(t)).toBe(10);
    const other = createFarm({ farmId: 'other', name: 'O', owner: 'yumpri' });
    t.lay(other, other.vehicles[0], tyres, { x: g.x, y: g.y }, { x: 1, y: 0 }, 1e6 + 1, 0);
    t.frame(1e6 + 300, true);
    expect(shown(t)).toBe(0);
  });
});
