// "Willowbrook Valley" (§4.2): hand-authored map data. World units are metres,
// x grows east, y grows south, origin is the north-west corner.

export const MAP_SIZE = 1024;
export const TILE = 8; // decoration / terrain grid
export const CELL = 2; // field coverage cell
export const MAP_SEED = 20261210;

export interface Rect { x: number; y: number; w: number; h: number }
export type Pt = [number, number];

export interface FieldDef {
  num: number; // F1..F26
  rect: Rect;
  soil: number; // soil bonus -0.05 .. +0.10
  unlockLevel: number;
  startOwned?: boolean;
  /** NPC fields begin as a crop field (visual only until bought). */
  startState: 'STUBBLE' | 'CULTIVATED' | 'GRASS_MID' | 'GROW2' | 'GROW3';
}

/** Field price formula (§4.2): area × 2.6 × (1 + soil), rounded to 100. */
export function fieldPrice(f: { rect: Rect; soil: number }): number {
  const raw = f.rect.w * f.rect.h * 2.6 * (1 + f.soil);
  return Math.round(raw / 100) * 100;
}

const F = (num: number, x: number, y: number, w: number, h: number, soil: number, unlockLevel: number,
  startState: FieldDef['startState'] = 'STUBBLE', startOwned = false): FieldDef =>
  ({ num, rect: { x, y, w, h }, soil, unlockLevel, startState, startOwned });

export const FIELDS: FieldDef[] = [
  // south row, next to the farmyard
  F(1, 380, 760, 48, 32, 0.00, 1, 'STUBBLE', true),
  F(2, 300, 760, 64, 32, 0.02, 1, 'STUBBLE', true),
  F(3, 620, 740, 96, 64, 0.03, 1, 'GROW2'),
  F(4, 740, 740, 96, 64, 0.00, 2, 'STUBBLE'),
  // farmyard row
  F(5, 170, 640, 112, 96, -0.02, 2, 'GRASS_MID'),
  F(6, 300, 652, 80, 80, 0.05, 1, 'CULTIVATED'),
  F(7, 620, 620, 96, 96, 0.04, 3, 'GROW3'),
  F(8, 740, 620, 112, 96, 0.02, 3, 'STUBBLE'),
  // between the river and the farm
  F(9, 50, 450, 128, 96, 0.06, 5, 'GROW2'),
  F(10, 196, 450, 112, 96, 0.00, 4, 'CULTIVATED'),
  F(11, 326, 450, 112, 96, 0.03, 4, 'GROW3'),
  F(12, 488, 450, 128, 112, 0.08, 6, 'STUBBLE'),
  F(13, 636, 450, 144, 112, -0.03, 6, 'GRASS_MID'),
  F(14, 800, 450, 176, 112, 0.05, 7, 'GROW2'),
  // north of the river
  F(15, 40, 236, 128, 112, 0.02, 8, 'GROW3'),
  F(16, 184, 236, 128, 112, 0.10, 9, 'STUBBLE'),
  F(17, 328, 236, 112, 112, -0.05, 8, 'CULTIVATED'),
  F(18, 600, 236, 144, 112, 0.06, 10, 'GROW2'),
  F(19, 760, 236, 112, 112, 0.00, 11, 'GRASS_MID'),
  F(20, 888, 236, 112, 112, 0.04, 12, 'STUBBLE'),
  // far north, by the forest and hills
  F(21, 20, 40, 192, 128, 0.07, 14, 'GROW3'),
  F(22, 228, 40, 160, 128, 0.03, 13, 'STUBBLE'),
  F(23, 404, 40, 160, 128, -0.02, 15, 'GROW2'),
  F(24, 580, 48, 128, 120, 0.09, 16, 'CULTIVATED'),
  F(25, 724, 40, 144, 128, 0.05, 18, 'GRASS_MID'),
  F(26, 880, 40, 128, 128, 0.10, 20, 'GROW3'),
];

export const ROAD_WIDTH = 8;
export interface Road { id: string; pts: Pt[]; kind: 'asphalt' | 'gravel'; width: number }
export const ROADS: Road[] = [
  { id: 'north', kind: 'asphalt', width: 8, pts: [[0, 206], [1024, 206]] },
  { id: 'main', kind: 'asphalt', width: 8, pts: [[460, 206], [460, 870]] },
  { id: 'south', kind: 'asphalt', width: 8, pts: [[0, 870], [700, 870], [760, 900], [1024, 900]] },
  { id: 'coop', kind: 'gravel', width: 6, pts: [[860, 690], [860, 900]] },
  { id: 'yard', kind: 'gravel', width: 6, pts: [[464, 700], [500, 700]] },
  { id: 'fieldlane-w', kind: 'gravel', width: 5, pts: [[456, 812], [160, 812], [160, 600], [456, 600]] },
  { id: 'fieldlane-e', kind: 'gravel', width: 5, pts: [[464, 600], [990, 600]] },
  { id: 'mill', kind: 'gravel', width: 6, pts: [[464, 280], [490, 280]] },
];

/** River centre line (west → east) and width. */
export const RIVER = {
  width: 22,
  pts: [[0, 392], [120, 378], [240, 398], [360, 386], [460, 392], [560, 404], [680, 386], [800, 396], [920, 380], [1024, 390]] as Pt[],
};
export const BRIDGES: { x: number; y: number; w: number; h: number }[] = [{ x: 452, y: 374, w: 16, h: 36 }];
export const PONDS: { x: number; y: number; rx: number; ry: number }[] = [
  { x: 120, y: 840, rx: 26, ry: 16 },
  { x: 990, y: 520, rx: 18, ry: 12 },
];

export type PoiKind = 'farmyard' | 'coop' | 'town' | 'mill' | 'lumber';
export interface Poi { id: string; name: string; kind: PoiKind; rect: Rect }
export const POIS: Poi[] = [
  { id: 'farmyard', name: 'Our Farmyard', kind: 'farmyard', rect: { x: 476, y: 640, w: 124, h: 150 } },
  { id: 'coop', name: 'Grain Co-op', kind: 'coop', rect: { x: 870, y: 640, w: 120, h: 96 } },
  { id: 'town', name: 'Willowbrook Town', kind: 'town', rect: { x: 770, y: 912, w: 244, h: 104 } },
  { id: 'mill', name: 'Riverside Mill', kind: 'mill', rect: { x: 476, y: 236, w: 104, h: 96 } },
  { id: 'lumber', name: 'Lumber Yard', kind: 'lumber', rect: { x: 40, y: 900, w: 120, h: 90 } },
];

/** Fenced pastures next to the farmyard (§4.2), used from M9. */
export const PASTURES: { id: string; rect: Rect }[] = [
  { id: 'P1', rect: { x: 476, y: 800, w: 60, h: 56 } },
  { id: 'P2', rect: { x: 540, y: 800, w: 60, h: 56 } },
  { id: 'P3', rect: { x: 610, y: 812, w: 70, h: 48 } },
  { id: 'P4', rect: { x: 690, y: 812, w: 70, h: 48 } },
];

/** Zones where trees are not scattered (beyond fields, roads, river, POIs). */
export const FOREST: Rect = { x: 0, y: 0, w: 1024, h: 34 };
export const WINDMILL: Pt = [930, 180];

export function inRect(x: number, y: number, r: Rect, pad = 0): boolean {
  return x >= r.x - pad && x < r.x + r.w + pad && y >= r.y - pad && y < r.y + r.h + pad;
}
export function rectsOverlap(a: Rect, b: Rect, pad = 0): boolean {
  return a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
}
/** Distance from point to a polyline. */
export function distToPolyline(x: number, y: number, pts: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + t * dx - x, py = ay + t * dy - y;
    const d = Math.sqrt(px * px + py * py);
    if (d < best) best = d;
  }
  return best;
}
export function onRoad(x: number, y: number, pad = 0): boolean {
  for (const r of ROADS) if (distToPolyline(x, y, r.pts) <= r.width / 2 + pad) return true;
  return false;
}
export function inRiver(x: number, y: number, pad = 0): boolean {
  return distToPolyline(x, y, RIVER.pts) <= RIVER.width / 2 + pad;
}
