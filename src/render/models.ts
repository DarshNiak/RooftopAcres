// Procedural machine models (§22.4): vehicles and implements as lists of boxes and
// cylinders in a local frame (x forward, y lateral, z up, metres); vehicles3d turns
// them into a few merged meshes per machine (body, glass, tool, wheels), so extra
// detail costs triangles but no extra draw calls.
//
// Every machine in data/machines.ts gets a model: tractors and harvesters are
// hand-shaped, implements and trailers are built from their tool type, working
// width and brand colours.
import { MACHINES, type Brand, type MachineDef } from '../data/machines';

export type Box = {
  t: 'box'; x: number; y: number; z: number; l: number; w: number; h: number; c: string;
  /** pitch (rad) around the lateral axis, + lifts the front; yaw (rad) around the vertical */
  a?: number; yw?: number;
  tool?: boolean; pipe?: boolean; reel?: boolean; lamp?: boolean; beacon?: boolean;
};
/** Cylinder. Without `fixed` it is a wheel part (tyre, rim, hub) that spins; z is the axle height. */
export type Cyl = {
  t: 'cyl'; x: number; y: number; z: number; r: number; w: number; c: string;
  fixed?: boolean; axis?: 'x' | 'y' | 'z'; tool?: boolean; reel?: boolean; beacon?: boolean; lamp?: boolean; seg?: number;
};
export type Prim = Box | Cyl;

const box = (x: number, y: number, z: number, l: number, w: number, h: number, c: string, o: Partial<Box> = {}): Box => ({ t: 'box', x, y, z, l, w, h, c, ...o });
/** a box given by its centre height (handy for tilted parts) */
const boxC = (x: number, y: number, zc: number, l: number, w: number, h: number, c: string, o: Partial<Box> = {}): Box => box(x, y, zc - h / 2, l, w, h, c, o);
const cyl = (x: number, y: number, z: number, r: number, w: number, c: string, o: Partial<Cyl> = {}): Cyl => ({ t: 'cyl', x, y, z, r, w, c, ...o });
/** a fixed (non-wheel) rod; axis z = upright, centred on z */
const rod = (x: number, y: number, z: number, r: number, len: number, c: string, axis: 'x' | 'y' | 'z' = 'z', o: Partial<Cyl> = {}): Cyl => cyl(x, y, z, r, len, c, { fixed: true, axis, seg: 8, ...o });
/** the same parts on both sides (y → −y) */
const both = (f: (s: number) => Prim[]): Prim[] => [...f(1), ...f(-1)];

const TYRE = '#2B2724', STEEL = '#B9BEC2', DARK = '#45403B', BLACK = '#2A2623', GLASS = '#A9D3E6';
const LAMP = '#FFF4D6', AMBER = '#F29A2E', TAIL = '#D8473A';

/** A wheel: tyre, rim disc, hub and a cap (all spin together). */
function wheel(x: number, y: number, r: number, w: number, rim: string): Prim[] {
  const s = Math.sign(y) || 1, out = y + s * (w / 2);
  return [
    cyl(x, y, r, r, w, TYRE),
    cyl(x, out - s * 0.02, r, r * 0.6, 0.05, rim),
    cyl(x, out + s * 0.01, r, r * 0.24, 0.06, DARK),
    cyl(x, out + s * 0.04, r, r * 0.1, 0.05, STEEL),
  ];
}

/** Mudguard as an arc of short boxes around a wheel. */
function arc(x: number, zc: number, R: number, y: number, w: number, c: string, from = 0.6, to = 2.55, n = 4, o: Partial<Box> = {}): Prim[] {
  const out: Prim[] = [], step = (to - from) / n, seg = 2 * R * Math.sin(step / 2) + 0.04;
  for (let i = 0; i < n; i++) {
    const th = from + step * (i + 0.5);
    out.push(boxC(x + R * Math.cos(th), y, zc + R * Math.sin(th), seg, w, 0.07, c, { a: th - Math.PI / 2, ...o }));
  }
  return out;
}

// ------------------------------------------------------------------ tractors
function tractor(body: string, rim: string, trim: string, len: number, s = 1): Prim[] {
  const L = len, xr = -L * 0.26, xf = L * 0.32, cx = -L * 0.18;
  const R = 0.78 * s, r = 0.44 * s;
  return [
    // wheels: big rear, small steering front
    ...wheel(xr, 0.95 * s, R, 0.46 * s, rim), ...wheel(xr, -0.95 * s, R, 0.46 * s, rim),
    ...wheel(xf, 0.78 * s, r, 0.32 * s, rim), ...wheel(xf, -0.78 * s, r, 0.32 * s, rim),
    // chassis, front axle, front weight with plates
    box(L * 0.06, 0, 0.36 * s, L * 0.82, 0.6 * s, 0.34 * s, DARK),
    box(xf, 0, 0.34 * s, 0.22 * s, 1.28 * s, 0.16 * s, DARK),
    box(L * 0.47, 0, 0.3 * s, 0.28 * s, 0.84 * s, 0.44 * s, BLACK),
    box(L * 0.47 + 0.15 * s, 0, 0.36 * s, 0.04, 0.7 * s, 0.05, STEEL), box(L * 0.47 + 0.15 * s, 0, 0.5 * s, 0.04, 0.7 * s, 0.05, STEEL),
    // hood: main block, rounded crown, sloped nose
    box(L * 0.18, 0, 0.7 * s, L * 0.46, 0.8 * s, 0.56 * s, body),
    box(L * 0.16, 0, 1.24 * s, L * 0.4, 0.62 * s, 0.1 * s, body),
    boxC(L * 0.41, 0, 1.12 * s, 0.34 * s, 0.74 * s, 0.14 * s, body, { a: -0.42 }),
    // grille with slats and headlights
    box(L * 0.43, 0, 0.72 * s, 0.06, 0.68 * s, 0.38 * s, BLACK),
    ...[0.8, 0.9, 1.0].map(z => box(L * 0.43 + 0.04, 0, z * s, 0.03, 0.62 * s, 0.035 * s, '#77706A')),
    ...both(k => [box(L * 0.43 + 0.03, k * 0.27 * s, 0.6 * s, 0.05, 0.16 * s, 0.1 * s, LAMP, { lamp: true })]),
    // hood side vents and brand stripe
    ...both(k => [
      box(L * 0.24, k * 0.405 * s, 0.98 * s, L * 0.2, 0.02, 0.035 * s, BLACK), box(L * 0.24, k * 0.405 * s, 1.06 * s, L * 0.2, 0.02, 0.035 * s, BLACK),
      box(L * 0.16, k * 0.405 * s, 0.82 * s, L * 0.42, 0.015, 0.07 * s, trim),
    ]),
    // exhaust stack with a cap, air intake
    rod(L * 0.3, 0.24 * s, 1.68 * s, 0.055 * s, 0.9 * s, BLACK), rod(L * 0.3, 0.24 * s, 2.15 * s, 0.07 * s, 0.07 * s, '#6B645D'),
    rod(L * 0.3, -0.24 * s, 1.55 * s, 0.07 * s, 0.6 * s, DARK),
    // cab: lower body, glass, corner posts, roof, roof crown
    box(cx, 0, 0.7 * s, 1.25 * s, 1.2 * s, 0.62 * s, body),
    box(cx, 0, 1.32 * s, 1.16 * s, 1.12 * s, 0.98 * s, GLASS),
    ...both(k => [box(cx + 0.58 * s, k * 0.57 * s, 1.3 * s, 0.07 * s, 0.07 * s, 1.0 * s, BLACK), box(cx - 0.58 * s, k * 0.57 * s, 1.3 * s, 0.07 * s, 0.07 * s, 1.0 * s, BLACK)]),
    box(cx, 0, 2.28 * s, 1.44 * s, 1.38 * s, 0.13 * s, body),
    box(cx - 0.05 * s, 0, 2.41 * s, 1.1 * s, 1.06 * s, 0.06 * s, rim === BLACK ? trim : '#F3EBDA'),
    // roof work lights, amber beacon
    ...both(k => [box(cx + 0.7 * s, k * 0.45 * s, 2.25 * s, 0.06, 0.16 * s, 0.09 * s, LAMP, { lamp: true })]),
    rod(cx - 0.45 * s, 0.42 * s, 2.55 * s, 0.075 * s, 0.13 * s, AMBER, 'z', { beacon: true }),
    // mirrors on arms, step
    ...both(k => [
      box(cx + 0.55 * s, k * 0.8 * s, 1.95 * s, 0.04, 0.3 * s, 0.03, BLACK),
      box(cx + 0.55 * s, k * 0.96 * s, 1.72 * s, 0.05, 0.1 * s, 0.24 * s, BLACK),
    ]),
    box(cx + 0.15 * s, 0.68 * s, 0.32 * s, 0.34 * s, 0.16 * s, 0.04, BLACK), box(cx + 0.15 * s, 0.68 * s, 0.56 * s, 0.34 * s, 0.16 * s, 0.04, BLACK),
    // rear mudguards wrap the big wheels; small front guards — on both sides
    ...both(k => [
      ...arc(xr, R, R + 0.12 * s, k * 0.97 * s, 0.54 * s, body, 0.35, 2.75, 5),
      ...arc(xf, r, r + 0.1 * s, k * 0.8 * s, 0.36 * s, body, 0.7, 2.4, 3),
    ]),
    // three-point linkage + top link at the back
    box(-L * 0.48, 0, 0.42 * s, 0.24 * s, 0.86 * s, 0.14 * s, BLACK),
    box(-L * 0.45, 0, 0.92 * s, 0.4 * s, 0.08 * s, 0.08 * s, DARK),
    ...both(k => [box(-L * 0.42, k * 0.35 * s, 0.6 * s, 0.12 * s, 0.1 * s, 0.5 * s, DARK)]),
  ];
}

// ------------------------------------------------------------------ combine harvesters
/** Self-propelled combine: header in front (lowers when working) with a spinning reel, cab, grain tank, unloading pipe on the left. */
function harvester(body: string, trim: string, header: number, len: number): Prim[] {
  const L = len, hw = header, hx = L * 0.5;
  const dividers: Prim[] = [];
  for (let y = -hw / 2; y <= hw / 2 + 0.01; y += hw / Math.max(2, Math.round(hw / 1.6))) {
    dividers.push(boxC(hx + 1.55, y, 0.42, 0.55, 0.1, 0.16, trim, { tool: true, a: -0.3 }));
  }
  // reel bats around the reel axle
  const reel: Prim[] = [rod(hx + 1.05, 0, 1.3, 0.07, hw * 0.94, DARK, 'y', { tool: true, reel: true })];
  for (let i = 0; i < 5; i++) {
    const th = (i / 5) * Math.PI * 2;
    reel.push(boxC(hx + 1.05 + Math.cos(th) * 0.48, 0, 1.3 + Math.sin(th) * 0.48, 0.06, hw * 0.92, 0.14, trim, { tool: true, reel: true, a: th }));
  }
  return [
    // big front drive wheels, small rear steering wheels
    ...wheel(L * 0.18, 1.35, 0.95, 0.62, STEEL), ...wheel(L * 0.18, -1.35, 0.95, 0.62, STEEL),
    ...wheel(-L * 0.34, 1.12, 0.55, 0.4, STEEL), ...wheel(-L * 0.34, -1.12, 0.55, 0.4, STEEL),
    // body with a trim stripe, louvres on the engine bay
    box(-L * 0.05, 0, 0.75, L * 0.78, 2.2, 1.95, body),
    ...both(k => [
      box(-L * 0.08, k * 1.105, 1.2, L * 0.62, 0.015, 0.22, trim),
      ...[1.75, 1.95, 2.15, 2.35].map(z => box(-L * 0.36, k * 1.11, z, L * 0.16, 0.02, 0.06, BLACK)),
    ]),
    ...arc(L * 0.18, 0.95, 1.07, 1.37, 0.66, body, 0.3, 1.6, 2), ...arc(L * 0.18, 0.95, 1.07, -1.37, 0.66, body, 0.3, 1.6, 2),
    // engine deck with radiator screen, exhaust
    box(-L * 0.33, 0, 2.7, L * 0.22, 1.9, 0.5, trim),
    box(-L * 0.33 - L * 0.11, 0, 2.75, 0.04, 1.6, 0.4, BLACK),
    rod(-L * 0.28, -0.6, 3.55, 0.08, 0.7, BLACK),
    // grain tank with extension rails
    box(-L * 0.04, 0, 2.7, L * 0.38, 2.1, 0.9, body),
    ...both(k => [box(-L * 0.04, k * 1.08, 3.6, L * 0.4, 0.06, 0.2, trim)]),
    box(-L * 0.04 + L * 0.2, 0, 3.6, 0.06, 2.2, 0.2, trim), box(-L * 0.04 - L * 0.2, 0, 3.6, 0.06, 2.2, 0.2, trim),
    // cab: floor, glass, posts, roof, lights, two beacons
    box(L * 0.3, 0, 2.7, 1.55, 1.6, 0.16, BLACK),
    box(L * 0.31, 0, 2.86, 1.42, 1.5, 1.14, GLASS),
    ...both(k => [box(L * 0.31 + 0.68, k * 0.72, 2.86, 0.07, 0.07, 1.14, BLACK), box(L * 0.31 - 0.68, k * 0.72, 2.86, 0.07, 0.07, 1.14, BLACK)]),
    box(L * 0.3, 0, 4.0, 1.75, 1.8, 0.16, body),
    ...both(k => [
      box(L * 0.3 + 0.86, k * 0.55, 3.95, 0.06, 0.2, 0.1, LAMP, { lamp: true }),
      rod(L * 0.3 - 0.7, k * 0.75, 4.24, 0.08, 0.14, AMBER, 'z', { beacon: true }),
      box(L * 0.3 + 0.75, k * 1.0, 3.6, 0.05, 0.12, 0.3, BLACK),
      box(L * 0.3 + 0.75, k * 0.88, 3.8, 0.04, 0.3, 0.03, BLACK),
    ]),
    // ladder up to the cab
    ...both(k => [box(L * 0.3 + 0.25 + k * 0.2, -1.18, 0.45, 0.05, 0.05, 2.3, BLACK)]),
    ...[0.8, 1.25, 1.7, 2.15].map(z => box(L * 0.3 + 0.25, -1.18, z, 0.45, 0.05, 0.04, STEEL)),
    // feeder house
    box(hx, 0, 0.55, 1.2, 1.3, 0.85, DARK),
    // header (tool): trough, back wall, auger, cutter bar, crop dividers, reel on arms
    box(hx + 0.75, 0, 0.3, 1.3, hw, 0.42, trim, { tool: true }),
    box(hx + 0.18, 0, 0.3, 0.14, hw, 1.0, trim, { tool: true }),
    rod(hx + 0.5, 0, 0.62, 0.18, hw * 0.9, STEEL, 'y', { tool: true }),
    box(hx + 1.38, 0, 0.27, 0.16, hw, 0.08, STEEL, { tool: true }),
    ...both(k => [box(hx + 0.75, k * (hw / 2 + 0.04), 0.3, 1.4, 0.08, 0.75, trim, { tool: true }), boxC(hx + 0.6, k * hw * 0.46, 1.1, 0.95, 0.07, 0.07, DARK, { tool: true, a: 0.3 })]),
    ...dividers,
    ...reel,
    // unloading pipe folded along the left side
    box(-L * 0.05, 1.2, 3.1, L * 0.6, 0.28, 0.28, DARK, { pipe: true }),
  ];
}

// ------------------------------------------------------------------ implements & trailers
const BRAND: Record<Brand, [string, string]> = {
  Bramble: ['#4F9A3C', '#F2D640'], Ironoak: ['#C8463A', '#E8E0D0'], Sunvale: ['#E8B931', '#3E3A36'], Northfjord: ['#3E7FB8', '#E8E0D0'],
  CoopGold: ['#D4A72C', '#3B2F1E'],
};

/** Hitch headstock at the front of an implement. */
function headstock(L: number, col: string, wide = 0.9): Prim[] {
  return [
    box(L / 2 - 0.2, 0, 0.3, 0.24, wide, 0.4, col),
    boxC(L / 2 - 0.22, 0, 0.95, 0.12, 0.12, 0.6, col, { a: 0.35 }),
    box(L / 2 - 0.05, 0, 0.36, 0.12, wide * 0.7, 0.1, BLACK),
  ];
}

function plough(L: number, w: number, col: string): Prim[] {
  const n = Math.max(3, Math.min(8, Math.round(w)));
  const x0 = L / 2 - 0.7, x1 = -L / 2 + 0.45, y0 = w / 2 - w / n / 2, y1 = -w / 2 + w / n / 2;
  const yaw = Math.atan2(y0 - y1, x0 - x1);
  const out: Prim[] = [
    ...headstock(L, col),
    // main beam on the diagonal
    boxC((x0 + x1) / 2, (y0 + y1) / 2, 0.7, Math.hypot(x0 - x1, y0 - y1) + 0.5, 0.2, 0.2, col, { yw: -yaw }),
    // arm from the headstock out to the first body
    boxC((L / 2 - 0.2 + x0) / 2, y0 / 2, 0.7, Math.hypot(L / 2 - 0.2 - x0, y0) + 0.2, 0.18, 0.18, col, { yw: -Math.atan2(-y0, L / 2 - 0.2 - x0) }),
    // gauge wheel at the back
    ...wheel(x1 - 0.1, y1 - 0.35, 0.3, 0.18, STEEL),
  ];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
    out.push(
      box(x, y, 0.3, 0.12, 0.1, 0.42, col),
      boxC(x - 0.15, y - 0.08, 0.15, 0.62, 0.06, 0.4, STEEL, { tool: true, yw: -0.55, a: -0.15 }),
      boxC(x + 0.18, y + 0.06, 0.0, 0.36, 0.22, 0.05, '#8E9397', { tool: true, a: 0.18 }),
    );
  }
  return out;
}

function cultivator(L: number, w: number, col: string): Prim[] {
  const out: Prim[] = [
    ...headstock(L, col),
    box(L * 0.18, 0, 0.6, 0.16, w, 0.16, col), box(-L * 0.12, 0, 0.6, 0.16, w, 0.16, col),
    ...both(k => [box(0, k * w * 0.25, 0.6, L * 0.72, 0.12, 0.12, col), box(0, k * w * 0.48, 0.6, L * 0.5, 0.1, 0.1, col)]),
    // crumbler roller
    rod(-L / 2 + 0.28, 0, 0.25, 0.24, w * 0.96, DARK, 'y', { tool: true, seg: 10 }),
    ...both(k => [box(-L / 2 + 0.5, k * w * 0.48, 0.3, 0.5, 0.08, 0.1, col, { tool: true })]),
    // depth wheels
    ...wheel(L * 0.32, w * 0.3, 0.28, 0.16, STEEL), ...wheel(L * 0.32, -w * 0.3, 0.28, 0.16, STEEL),
  ];
  const n = Math.max(6, Math.round(w / 0.5));
  for (const [x, off] of [[L * 0.18, 0], [-L * 0.12, 0.5]] as [number, number][]) {
    for (let i = 0; i < n; i++) {
      const y = -w / 2 + (i + 0.25 + off * 0.5) * (w / n);
      out.push(boxC(x - 0.1, y, 0.25, 0.06, 0.05, 0.62, STEEL, { tool: true, a: 0.35 }), boxC(x - 0.2, y, -0.04, 0.16, 0.08, 0.04, '#8E9397', { tool: true }));
    }
  }
  return out;
}

function seeder(L: number, w: number, col: string, trim: string): Prim[] {
  const out: Prim[] = [
    ...headstock(L, DARK),
    box(L * 0.3, 0, 0.35, 0.2, w * 0.9, 0.18, DARK),
    // hopper: tapered bottom, box, lid
    box(0, 0, 0.6, L * 0.4, w * 0.88, 0.45, col),
    box(0, 0, 1.05, L * 0.52, w * 0.94, 0.5, col),
    box(0, 0, 1.55, L * 0.54, w * 0.96, 0.07, trim),
    ...both(k => [box(0, k * w * 0.47, 1.05, L * 0.52, 0.02, 0.1, trim)]),
    // walkway and rail at the back
    box(-L * 0.36, 0, 1.0, 0.3, w * 0.8, 0.05, BLACK),
    box(-L * 0.48, 0, 1.45, 0.04, w * 0.8, 0.04, BLACK),
    ...[-0.38, 0, 0.38].map(f => box(-L * 0.48, f * w, 1.0, 0.04, 0.04, 0.45, BLACK)),
    // folded marker arms
    ...both(k => [box(0.1, k * w * 0.49, 0.6, 0.08, 0.08, 1.3, DARK), rod(0.1, k * (w * 0.49 + 0.05), 1.85, 0.22, 0.04, STEEL, 'y')]),
    // transport wheels
    ...wheel(-0.15, w * 0.38, 0.34, 0.2, STEEL), ...wheel(-0.15, -w * 0.38, 0.34, 0.2, STEEL),
  ];
  const n = Math.max(5, Math.round(w / 0.75));
  for (let i = 0; i < n; i++) {
    const y = -w / 2 + (i + 0.5) * (w / n);
    out.push(
      rod(-0.05, y, 0.42, 0.025, 0.4, BLACK),
      rod(-0.15, y, 0.18, 0.18, 0.03, STEEL, 'y', { tool: true, seg: 10 }),
      rod(-L * 0.36, y, 0.15, 0.13, 0.08, DARK, 'y', { tool: true, seg: 10 }),
    );
  }
  return out;
}

function planter(L: number, w: number, col: string, trim: string): Prim[] {
  const out: Prim[] = [
    ...headstock(L, DARK),
    box(L * 0.2, 0, 0.55, 0.22, w, 0.22, DARK),
    ...both(k => [box(L * 0.2, k * (w / 2 - 0.1), 0.35, 0.3, 0.12, 0.2, DARK)]),
  ];
  const n = Math.max(4, Math.round(w / 0.75));
  for (let i = 0; i < n; i++) {
    const y = -w / 2 + (i + 0.5) * (w / n);
    out.push(
      box(-0.1, y, 0.75, 0.55, 0.36, 0.45, col), box(-0.1, y, 1.2, 0.58, 0.38, 0.05, trim),
      box(-0.05, y, 0.35, 0.5, 0.08, 0.3, DARK, { tool: true }),
      rod(-0.45, y, 0.14, 0.14, 0.12, BLACK, 'y', { tool: true, seg: 10 }),
    );
  }
  out.push(...wheel(-0.3, w * 0.25, 0.3, 0.18, STEEL), ...wheel(-0.3, -w * 0.25, 0.3, 0.18, STEEL));
  return out;
}

function spreader(L: number, col: string, trim: string, big: boolean): Prim[] {
  const k = big ? 1.2 : 1;
  return [
    ...headstock(L, DARK),
    box(0, 0, 0.45, L * 0.45, 1.3 * k, 0.45, col),
    box(0, 0, 0.9, L * 0.75, 2.2 * k, 0.7, col),
    box(0, 0, 1.6, L * 0.78, 2.26 * k, 0.06, trim),
    ...both(s => [rod(-0.1, s * 0.4, 0.3, 0.34, 0.04, STEEL, 'z', { tool: true, seg: 12 }), box(-0.1, s * 0.4, 0.3, 0.55, 0.04, 0.08, DARK, { tool: true })]),
  ];
}

function mower(L: number, w: number, col: string, trim: string): Prim[] {
  const unit = (y: number, uw: number): Prim[] => [
    box(-0.1, y, 0.08, L * 0.55, uw, 0.32, col, { tool: true }),
    boxC(L * 0.12, y, 0.45, 0.35, uw * 0.96, 0.06, trim, { tool: true, a: -0.5 }),
    box(-0.1, y, 0.02, L * 0.6, uw, 0.05, STEEL, { tool: true }),
  ];
  return [
    ...headstock(L, DARK),
    ...(w > 4 ? [...unit(0, 3), ...unit(3.05, 3), ...unit(-3.05, 3), box(0.25, 0, 0.6, 0.15, 6.4, 0.12, DARK)] : unit(0, w)),
  ];
}

/** The load bed of a trailer model (model coordinates): centre x, length, width, floor height and wall height. */
export function trailerBed(id: string): { x: number; l: number; w: number; floor: number; h: number } | null {
  const m = MACHINES[id];
  if (!m || m.tool !== 'trailer') return null;
  const cap = m.capacity ?? 6000, auger = id === 'tr_big', tandem = cap >= 16000;
  const R = auger ? 0.68 : tandem ? 0.55 : 0.5;
  const floor = 0.68 + R * 0.25;
  return { x: -0.25, l: m.length * 0.8, w: tandem ? 2.4 : 2.1, floor: floor + 0.12, h: auger ? 1.4 : tandem ? 1.15 : 0.85 };
}

function trailer(L: number, col: string, trim: string, cap: number, auger: boolean): Prim[] {
  const bodyL = L * 0.8, bx = -0.25, H = cap >= 16000 ? 1.15 : 0.85, W = cap >= 16000 ? 2.4 : 2.1;
  const tandem = cap >= 16000, R = auger ? 0.68 : tandem ? 0.55 : 0.5, tw = auger ? 0.5 : 0.32;
  const axles = tandem ? [bx - 0.65, bx + 0.65] : [bx - 0.35];
  const out: Prim[] = [
    // drawbar: A-frame + eye
    ...both(k => [boxC(L / 2 - 0.85, k * 0.32, 0.6, 1.2, 0.1, 0.12, DARK, { yw: -k * 0.42 })]),
    box(L / 2 - 0.15, 0, 0.5, 0.35, 0.14, 0.12, BLACK),
    // chassis beams
    ...both(k => [box(bx, k * 0.6, 0.45 + R * 0.2, bodyL, 0.14, 0.2, DARK)]),
    // wheels + mudguards
    ...axles.flatMap(x => [...wheel(x, W / 2 - tw / 2 - 0.02, R, tw, STEEL), ...wheel(x, -(W / 2 - tw / 2 - 0.02), R, tw, STEEL)]),
    // rear lights
    ...both(k => [box(bx - bodyL / 2 - 0.04, k * (W / 2 - 0.2), 0.62 + R * 0.2, 0.05, 0.2, 0.1, TAIL)]),
  ];
  const floor = 0.68 + R * 0.25;
  if (auger) {
    // grain cart: deep hopper with sloped sides, folded auger at the front-left corner
    out.push(
      box(bx, 0, floor, bodyL * 0.7, W * 0.5, 0.5, col),
      ...both(k => [boxC(bx, k * W * 0.36, floor + 0.55, bodyL * 0.92, 0.07, 0.75, col, { a: 0 })]),
      box(bx, 0, floor + 0.45, bodyL * 0.95, W, 1.0, col),
      box(bx, 0, floor + 1.45, bodyL * 0.9, W * 0.92, 0.04, '#5A5148'),
      ...both(k => [box(bx, k * W * 0.5, floor + 1.62, bodyL * 0.97, 0.1, 0.1, trim)]),
      box(bx + bodyL * 0.48, 0, floor + 1.62, 0.1, W, 0.1, trim), box(bx - bodyL * 0.48, 0, floor + 1.62, 0.1, W, 0.1, trim),
      rod(bx + bodyL * 0.42, W * 0.42, floor + 1.4, 0.16, 2.8, DARK),
      rod(bx + bodyL * 0.42, W * 0.42, floor + 2.9, 0.2, 0.25, BLACK),
    );
  } else {
    const ribs = Math.max(3, Math.round(bodyL / 0.9));
    out.push(
      box(bx, 0, floor, bodyL, W, 0.12, col),
      ...both(k => [
        box(bx, k * (W / 2 - 0.035), floor + 0.12, bodyL, 0.07, H, col),
        box(bx, k * (W / 2 - 0.01), floor + 0.12 + H - 0.05, bodyL, 0.1, 0.07, trim),
        ...Array.from({ length: ribs }, (_, i) => box(bx - bodyL / 2 + (i + 0.5) * bodyL / ribs, k * (W / 2 + 0.01), floor + 0.12, 0.06, 0.04, H, trim)),
      ]),
      box(bx + bodyL / 2 - 0.04, 0, floor + 0.12, 0.08, W, H + 0.25, col),
      box(bx - bodyL / 2 + 0.04, 0, floor + 0.12, 0.08, W, H, trim),
      box(bx - bodyL / 2 - 0.02, 0, floor + 0.2, 0.04, W * 0.6, 0.06, BLACK),
    );
  }
  out.push(...axles.flatMap(x => [...arc(x, R, R + 0.1, W / 2 - tw / 2 - 0.02, tw + 0.08, BLACK, 0.5, 2.6, 3), ...arc(x, R, R + 0.1, -(W / 2 - tw / 2 - 0.02), tw + 0.08, BLACK, 0.5, 2.6, 3)]));
  return out;
}

function implement(m: MachineDef): Prim[] {
  const [col, trim] = BRAND[m.brand];
  const L = m.length, w = m.width ?? 3;
  switch (m.tool) {
    case 'plough': return plough(L, w, col);
    case 'cultivator': return cultivator(L, w, col);
    case 'seeder': return seeder(L, w, col, trim);
    case 'planter': case 'potato_planter': return planter(L, w, col, trim);
    case 'spreader': return spreader(L, col, trim, w > 16);
    case 'mower': return mower(L, w, col, trim);
    case 'trailer': return trailer(L, col === '#4F9A3C' ? '#3E7A2F' : col, col === '#4F9A3C' ? '#5BAA45' : trim, m.capacity ?? 6000, m.id === 'tr_big');
    default: return cultivator(L, Math.max(2, w), col);
  }
}

const TRUCK: Prim[] = [
  ...wheel(2.3, 1.02, 0.5, 0.34, STEEL), ...wheel(2.3, -1.02, 0.5, 0.34, STEEL),
  ...wheel(-1.6, 1.02, 0.5, 0.34, STEEL), ...wheel(-1.6, -1.02, 0.5, 0.34, STEEL),
  ...wheel(-2.7, 1.02, 0.5, 0.34, STEEL), ...wheel(-2.7, -1.02, 0.5, 0.34, STEEL),
  box(0, 0, 0.55, 7.2, 1.9, 0.3, DARK),
  box(2.75, 0, 0.85, 1.7, 2.2, 1.3, '#3E7FB8'),
  box(2.95, 0, 2.15, 1.2, 2.1, 0.75, GLASS),
  box(2.75, 0, 2.9, 1.75, 2.25, 0.15, '#3E7FB8'),
  box(3.62, 0, 0.9, 0.06, 1.7, 0.7, BLACK),
  ...[1.0, 1.15, 1.3].map(z => box(3.66, 0, z, 0.03, 1.5, 0.04, '#77706A')),
  box(3.6, 0, 0.45, 0.2, 2.25, 0.25, '#9AA0A6'),
  ...both(k => [
    box(3.64, k * 0.85, 0.78, 0.05, 0.3, 0.14, LAMP, { lamp: true }),
    box(3.2, k * 1.22, 2.3, 0.05, 0.1, 0.4, BLACK), box(3.2, k * 1.15, 2.6, 0.04, 0.2, 0.03, BLACK),
    box(1.2, k * 0.85, 0.5, 0.9, 0.3, 0.35, '#9AA0A6'),
    box(-3.62, k * 0.9, 0.7, 0.04, 0.2, 0.12, TAIL),
  ]),
  rod(1.95, -0.95, 2.3, 0.08, 2.2, '#9AA0A6'),
  box(-1.0, 0, 0.85, 4.8, 2.4, 2.4, '#F5F1E6'),
  box(-1.0, 0, 1.6, 4.82, 2.42, 0.35, '#5BAA45'),
  box(-1.0, 0, 3.25, 4.84, 2.44, 0.06, '#D9D2C2'),
];

const HAND: Record<string, Prim[]> = {
  h_small: harvester('#4F9A3C', '#F2D640', 4, 6.4),
  h_mid: harvester('#C8463A', '#E8E0D0', 7, 7.4),
  h_big: harvester('#3E7FB8', '#E8E0D0', 10, 8.4),
  // Bill's Harvest Co.: orange with a cream stripe
  h_contract: [...harvester('#E07B2A', '#F3E6C8', 6, 7.4), box(-0.4, 0, 2.05, 5.0, 2.24, 0.25, '#F3E6C8')],
  npc_truck: TRUCK,
  t_rusty: [
    ...tractor('#B8473A', '#D8C9A8', '#E8D7A8', 3.8),
    // rust patches on the hood and a dent on the roof
    box(0.45, 0.405, 0.92, 0.5, 0.02, 0.24, '#8E4A2C'), box(1.0, -0.405, 1.05, 0.35, 0.02, 0.2, '#8E4A2C'), box(-0.8, 0.3, 2.41, 0.4, 0.3, 0.02, '#8E4A2C'),
  ],
  t_small: tractor('#4F9A3C', '#F2D640', '#F2D640', 4.0),
  t_mid: tractor('#C8463A', '#E8E0D0', '#E8E0D0', 4.6, 1.12),
  t_big: tractor('#3E7FB8', '#E8E0D0', '#E8E0D0', 5.2, 1.25),
  t_huge: tractor('#E8B931', BLACK, '#3E3A36', 6.6, 1.5),
  h_root: harvester('#8A5A2E', '#E8E0D0', 4, 7.0),
  t_gold: tractor('#D9A21B', '#2E2A26', '#F2D066', 5.0, 1.2),
  h_gold: harvester('#D9A21B', '#2E2A26', 8, 7.6),
};

const cache = new Map<string, Prim[]>();
/** The parts of a machine model. */
export function modelOf(id: string): Prim[] {
  let p = cache.get(id);
  if (p) return p;
  const m = MACHINES[id];
  p = HAND[id] ?? (m ? implement(m) : trailer(4.4, '#3E7A2F', '#5BAA45', 6000, false));
  cache.set(id, p);
  return p;
}
