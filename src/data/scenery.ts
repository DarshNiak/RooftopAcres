// Scenery shared by the sim (collisions) and the renderer: seeded trees, buildings, fences.
import { FIELDS, MAP_SEED, MAP_SIZE, PASTURES, PONDS, POIS, TILE, WINDMILL, inRect, inRiver, onRoad, type Rect } from './map';
import { hash2 } from '../sim/rng';
import { PLANT_SPOTS } from './production';

// ------------------------------------------------------------------ trees
export interface Tree { x: number; y: number; type: number; size: number }

export function generateTrees(): Tree[] {
  const trees: Tree[] = [];
  const blocked: Rect[] = [
    ...FIELDS.map(f => f.rect), ...POIS.map(p => p.rect), ...PASTURES.map(p => p.rect), ...PLANT_SPOTS,
    ...PONDS.map(p => ({ x: p.x - p.rx, y: p.y - p.ry, w: p.rx * 2, h: p.ry * 2 })),
  ];
  const nearField = (x: number, y: number) => FIELDS.some(f => inRect(x, y, f.rect, 7));
  for (let ty = 0; ty < MAP_SIZE / TILE; ty++) {
    for (let tx = 0; tx < MAP_SIZE / TILE; tx++) {
      const x = tx * TILE + 1 + hash2(tx, ty, MAP_SEED + 1) * (TILE - 2);
      const y = ty * TILE + 1 + hash2(tx, ty, MAP_SEED + 2) * (TILE - 2);
      let density = 0.05;
      if (y < 34) density = 0.9; // forest strip
      else if (x < 14 || x > MAP_SIZE - 14 || y > MAP_SIZE - 10) density = 0.5; // valley rim
      else if (nearField(x, y)) density = 0.18; // hedgerow trees
      if (hash2(tx, ty, MAP_SEED + 3) > density) continue;
      if (blocked.some(r => inRect(x, y, r, 2.5))) continue;
      // trees right in front (south/east) of a field would hide it in the iso view: keep them further out
      if (FIELDS.some(f => inRect(x, y, { x: f.rect.x, y: f.rect.y, w: f.rect.w + 9, h: f.rect.h + 9 }, 2.5))) continue;
      if (onRoad(x, y, 3) || inRiver(x, y, 5)) continue;
      if (Math.abs(x - WINDMILL[0]) < 10 && Math.abs(y - WINDMILL[1]) < 10) continue;
      const h = hash2(tx, ty, MAP_SEED + 4);
      const type = y < 40 ? (h < 0.6 ? 1 : 0) : h < 0.5 ? 0 : h < 0.7 ? 2 : h < 0.85 ? 3 : 1;
      trees.push({ x, y, type, size: 0.8 + hash2(tx, ty, MAP_SEED + 5) * 0.45 });
    }
  }
  return trees;
}

export interface Building {
  rect: Rect; h: number; wall: string; roof?: string; roofH?: number; kind?: 'box' | 'silo' | 'windmill' | 'tent' | 'wheel';
  label?: string;
}

const B = (x: number, y: number, w: number, h: number, height: number, wall: string, roof?: string, roofH = 0, kind: Building['kind'] = 'box'): Building =>
  ({ rect: { x, y, w, h }, h: height, wall, roof, roofH, kind });

export const BUILDINGS: Building[] = [
  // our farmyard (Shack, shed, silos, barn, washing bay, board, mailbox)
  B(560, 650, 18, 12, 4, '#E9D8B4', '#B55A3C', 3.5),
  B(484, 652, 24, 14, 5, '#9C6C47', '#6E7B86', 2),
  B(498, 734, 10, 10, 13, '#D9DDE0', '#AEB5BA', 3, 'silo'),
  B(546, 716, 24, 16, 6, '#C8463A', '#6B4329', 4),
  B(520, 764, 8, 8, 0.6, '#9FB4C2', undefined, 0),
  B(478, 694, 1.2, 1.2, 1.4, '#3E7FB8', '#C8463A', 0.6),
  // grain co-op
  B(884, 652, 12, 12, 18, '#D9DDE0', '#AEB5BA', 3, 'silo'),
  B(900, 652, 12, 12, 18, '#D9DDE0', '#AEB5BA', 3, 'silo'),
  B(916, 652, 12, 12, 18, '#D9DDE0', '#AEB5BA', 3, 'silo'),
  B(940, 690, 30, 18, 6, '#E0C35A', '#5A6B78', 3),
  // riverside mill
  B(490, 250, 34, 24, 8, '#E9D8B4', '#6B4329', 6),
  B(530, 300, 8, 8, 8, '#A27B52', undefined, 0, 'wheel'),
  // town
  B(790, 924, 20, 14, 5, '#F2B6A0', '#B55A3C', 4),
  B(818, 922, 16, 14, 6, '#FFF1C4', '#5A6B78', 4),
  B(842, 920, 40, 26, 7, '#E9D8B4', '#4E8E3A', 5),
  B(892, 924, 22, 16, 5, '#BFD9EE', '#B55A3C', 4),
  B(922, 922, 30, 20, 6, '#D9DDE0', '#C8463A', 3),
  B(962, 926, 18, 14, 5, '#F7D9E3', '#6B4329', 4),
  B(800, 966, 16, 14, 5, '#FFF1C4', '#B55A3C', 4),
  B(828, 964, 18, 16, 6, '#E0C35A', '#5A6B78', 4),
  B(900, 962, 34, 34, 4, '#F06B5A', '#FFF7E6', 8, 'tent'),
  B(950, 968, 20, 16, 5, '#BFD9EE', '#6B4329', 4),
  B(986, 960, 16, 20, 6, '#E9D8B4', '#4E8E3A', 4),
  // lumber yard
  B(60, 916, 30, 18, 6, '#9C6C47', '#6B4329', 3),
  B(100, 950, 26, 8, 2, '#B07A45', undefined, 0),
  // windmill on the hill
  B(WINDMILL[0] - 4, WINDMILL[1] - 4, 8, 8, 14, '#FFF7E6', '#C8463A', 4, 'windmill'),
];


/** Fence lines (pastures, and the farmyard on its north, east and south sides). */
export const FENCES: [number, number, number, number][] = (() => {
  const out: [number, number, number, number][] = [];
  for (const pa of PASTURES) {
    const r = pa.rect;
    out.push([r.x, r.y, r.x + r.w, r.y], [r.x + r.w, r.y, r.x + r.w, r.y + r.h], [r.x + r.w, r.y + r.h, r.x, r.y + r.h], [r.x, r.y + r.h, r.x, r.y]);
  }
  const yard = POIS.find(p => p.kind === 'farmyard')!.rect;
  const x0 = yard.x + 1, y0 = yard.y + 1, x1 = yard.x + yard.w - 1, y1 = yard.y + yard.h - 1;
  out.push([x0 + 30, y0, x1, y0], [x1, y0, x1, y1], [x0 + 70, y1, x1, y1]);
  return out;
})();
