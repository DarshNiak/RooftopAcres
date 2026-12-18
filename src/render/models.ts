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
  /** fine detail: drawn only close up, casts no shadow */ fine?: boolean;
};
/** Cylinder. Without `fixed` it is a wheel part (tyre, rim, hub) that spins; z is the axle height. */
export type Cyl = {
  t: 'cyl'; x: number; y: number; z: number; r: number; w: number; c: string;
  fixed?: boolean; axis?: 'x' | 'y' | 'z'; tool?: boolean; reel?: boolean; beacon?: boolean; lamp?: boolean; seg?: number;
  fine?: boolean;
};
/** Extruded side profile: a polygon in the side view (x forward, z up) pushed out sideways, width w centred
 *  on y, with bevelled (rounded) edges. Used for curved bodywork — bonnets, roofs, smooth mudguards. */
export type Ext = {
  t: 'ext'; pts: [number, number][]; y: number; w: number; c: string; bevel?: number;
  reel?: boolean; tool?: boolean; fine?: boolean; lamp?: boolean; beacon?: boolean;
};
export type Prim = Box | Cyl | Ext;

const box = (x: number, y: number, z: number, l: number, w: number, h: number, c: string, o: Partial<Box> = {}): Box => ({ t: 'box', x, y, z, l, w, h, c, ...o });
/** a box given by its centre height (handy for tilted parts) */
const boxC = (x: number, y: number, zc: number, l: number, w: number, h: number, c: string, o: Partial<Box> = {}): Box => box(x, y, zc - h / 2, l, w, h, c, o);
const cyl = (x: number, y: number, z: number, r: number, w: number, c: string, o: Partial<Cyl> = {}): Cyl => ({ t: 'cyl', x, y, z, r, w, c, ...o });
/** a fixed (non-wheel) rod; axis z = upright, centred on z */
const rod = (x: number, y: number, z: number, r: number, len: number, c: string, axis: 'x' | 'y' | 'z' = 'z', o: Partial<Cyl> = {}): Cyl => cyl(x, y, z, r, len, c, { fixed: true, axis, seg: 8, ...o });
const ext = (pts: [number, number][], y: number, w: number, c: string, o: Partial<Ext> = {}): Ext => ({ t: 'ext', pts, y, w, c, ...o });
/** A smooth mudguard: a curved strip (annular sector) of thickness th around a wheel centre (x, zc). */
function fender(x: number, zc: number, R: number, y: number, w: number, c: string, from: number, to: number, th = 0.05, n = 14, o: Partial<Ext> = {}): Ext {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) { const a = from + (to - from) * i / n; pts.push([x + R * Math.cos(a), zc + R * Math.sin(a)]); }
  for (let i = n; i >= 0; i--) { const a = from + (to - from) * i / n; pts.push([x + (R - th) * Math.cos(a), zc + (R - th) * Math.sin(a)]); }
  return ext(pts, y, w, c, { bevel: Math.min(0.02, th * 0.3), ...o });
}
/** the same parts on both sides (y → −y) */
const both = (f: (s: number) => Prim[]): Prim[] => [...f(1), ...f(-1)];
/** mark parts as fine detail (close-up only, no shadow) */
const fine = (ps: Prim[]): Prim[] => ps.map(p => (p.lamp || p.beacon ? p : { ...p, fine: true }));

const TYRE = '#2B2724', STEEL = '#B9BEC2', DARK = '#45403B', BLACK = '#2A2623', GLASS = '#A9D3E6';
const LAMP = '#FFF4D6', AMBER = '#F29A2E', TAIL = '#D8473A', PLATE = '#F2EFE6', HOSE = '#1E1C1A', RUST = '#8E4A2C';

/** A wheel: tyre, rim disc, hub and a cap (all spin together). */
function wheel(x: number, y: number, r: number, w: number, rim: string): Prim[] {
  // the rim sits inset in the tyre (dished), hub and cap stand a little proud of it
  const iw = w * 0.68;
  return [
    cyl(x, y, r, r, w, TYRE),
    cyl(x, y, r, r * 0.6, iw, rim),
    cyl(x, y, r, r * 0.25, iw + 0.07, DARK),
    cyl(x, y, r, r * 0.1, iw + 0.13, STEEL),
  ];
}

/** Mudguard over a wheel: one smooth curved strip (was an arc of short boxes). */
function arc(x: number, zc: number, R: number, y: number, w: number, c: string, from = 0.6, to = 2.55, _n = 4, o: Partial<Box> = {}): Prim[] {
  return [fender(x, zc, R + 0.035, y, w, c, from, to, 0.07, 12, { tool: o.tool, fine: o.fine })];
}

// ------------------------------------------------------------------ tractors
/** A tractor with its own silhouette (hood, cab, wheels), after the classic farm-sim lines-up: vintage open-cab,
 *  a slim green utility, a boxy red workhorse, a long blue wedge, a gold luxury liner. All keep the same
 *  axle positions and linkage as `tractor` so tools hitch the same way. */
interface Style {
  body: string; rim: string; trim: string; roof: string; len: number; s: number;
  hood: 'round' | 'slim' | 'boxy' | 'wedge'; cab: 'open' | 'std' | 'tall';
  dual?: boolean; weights?: number; rack?: boolean; R?: number; stripe?: string; grille?: string; stack?: 'tall' | 'low' | 'twin';
  extra?: Prim[];
}
function styled(o: Style): Prim[] {
  if (o.cab !== 'open') return modern(o);
  const { body, rim, trim, s, len: L } = o;
  const xr = -L * 0.26, xf = L * 0.32, cx = -L * 0.18;
  const R = (o.R ?? 0.78) * s, r = 0.44 * s;
  const gr = o.grille ?? BLACK;
  const out: Prim[] = [
    ...wheel(xr, 0.95 * s, R, 0.46 * s, rim), ...wheel(xr, -0.95 * s, R, 0.46 * s, rim),
    ...wheel(xf, 0.78 * s, r, 0.32 * s, rim), ...wheel(xf, -0.78 * s, r, 0.32 * s, rim),
    box(L * 0.06, 0, 0.36 * s, L * 0.82, 0.6 * s, 0.34 * s, DARK),
    box(xf, 0, 0.34 * s, 0.22 * s, 1.28 * s, 0.16 * s, DARK),
    // linkage at the back
    box(-L * 0.48, 0, 0.42 * s, 0.24 * s, 0.86 * s, 0.14 * s, BLACK),
    box(-L * 0.45, 0, 0.92 * s, 0.4 * s, 0.08 * s, 0.08 * s, DARK),
    ...both(k => [box(-L * 0.42, k * 0.35 * s, 0.6 * s, 0.12 * s, 0.1 * s, 0.5 * s, DARK)]),
    // step and mirrors
    box(cx + 0.15 * s, 0.68 * s, 0.32 * s, 0.34 * s, 0.16 * s, 0.04, BLACK), box(cx + 0.15 * s, 0.68 * s, 0.56 * s, 0.34 * s, 0.16 * s, 0.04, BLACK),
  ];
  if (o.dual) out.push(...wheel(xr, 1.5 * s, R, 0.46 * s, rim), ...wheel(xr, -1.5 * s, R, 0.46 * s, rim));
  // weights at the front
  const wn = o.weights ?? 1;
  for (let i = 0; i < wn; i++) out.push(box(L * 0.47 + 0.02 * s, 0, (0.3 + i * 0.13) * s, 0.28 * s, (0.84 - i * 0.06) * s, 0.12 * s, i % 2 ? '#5B5650' : BLACK));
  out.push(box(L * 0.47, 0, 0.3 * s, 0.26 * s, 0.7 * s, 0.4 * s, BLACK));
  // ---- hood
  switch (o.hood) {
    case 'round':
      out.push(rod(L * 0.2, 0, 0.98 * s, 0.34 * s, L * 0.44, body, 'x'), box(L * 0.18, 0, 0.62 * s, L * 0.44, 0.58 * s, 0.34 * s, body),
        box(L * 0.42, 0, 0.8 * s, 0.05, 0.44 * s, 0.5 * s, gr), rod(L * 0.43, 0, 0.9 * s, 0.26 * s, 0.05, trim, 'x'));
      break;
    case 'slim':
      out.push(box(L * 0.2, 0, 0.7 * s, L * 0.44, 0.66 * s, 0.5 * s, body), boxC(L * 0.2, 0, 1.0 * s, L * 0.42, 0.5 * s, 0.14 * s, body),
        boxC(L * 0.42, 0, 0.98 * s, 0.34 * s, 0.6 * s, 0.14 * s, body, { a: -0.55 }),
        box(L * 0.43, 0, 0.72 * s, 0.05, 0.5 * s, 0.34 * s, gr),
        ...[0.7, 0.8, 0.9].map(z => box(L * 0.43 + 0.03, 0, z * s, 0.02, 0.46 * s, 0.03 * s, '#77706A')));
      break;
    case 'boxy':
      out.push(box(L * 0.18, 0, 0.62 * s, L * 0.48, 0.92 * s, 0.7 * s, body), box(L * 0.17, 0, 1.3 * s, L * 0.46, 0.84 * s, 0.07 * s, o.roof),
        box(L * 0.43, 0, 0.64 * s, 0.07, 0.86 * s, 0.62 * s, gr),
        ...[0.8, 0.95, 1.1].map(z => box(L * 0.43 + 0.04, 0, z * s, 0.03, 0.8 * s, 0.04 * s, '#9A938B')),
        ...both(k => [box(L * 0.43 + 0.04, k * 0.38 * s, 1.18 * s, 0.05, 0.2 * s, 0.1 * s, LAMP, { lamp: true })]));
      break;
    case 'wedge':
      out.push(box(L * 0.16, 0, 0.7 * s, L * 0.42, 0.84 * s, 0.56 * s, body), boxC(L * 0.16, 0, 1.28 * s, L * 0.4, 0.66 * s, 0.1 * s, body),
        boxC(L * 0.4, 0, 1.04 * s, 0.56 * s, 0.82 * s, 0.14 * s, body, { a: -0.7 }),
        box(L * 0.44, 0, 0.6 * s, 0.06, 0.74 * s, 0.4 * s, gr), box(L * 0.45, 0, 0.82 * s, 0.03, 0.7 * s, 0.05 * s, STEEL),
        ...both(k => [box(L * 0.44, k * 0.3 * s, 0.96 * s, 0.05, 0.22 * s, 0.1 * s, LAMP, { lamp: true })]));
      break;
  }
  if (o.hood !== 'boxy') out.push(...both(k => [box(L * 0.44 + 0.03, k * 0.27 * s, 0.6 * s, 0.05, 0.16 * s, 0.1 * s, LAMP, { lamp: true })]));
  // stripe along the hood
  if (o.stripe) out.push(...both(k => [box(L * 0.18, k * (o.hood === 'boxy' ? 0.465 : 0.43) * s, 0.78 * s, L * 0.44, 0.015, 0.07 * s, o.stripe!)]));
  // ---- exhaust
  const ex = o.stack ?? 'low';
  if (ex === 'tall') out.push(rod(L * 0.3, 0.2 * s, 1.85 * s, 0.05 * s, 1.6 * s, BLACK), rod(L * 0.3, 0.2 * s, 2.7 * s, 0.07 * s, 0.07 * s, '#6B645D'));
  else if (ex === 'twin') out.push(rod(L * 0.34, 0.3 * s, 1.75 * s, 0.045 * s, 0.9 * s, BLACK), rod(L * 0.34, -0.3 * s, 1.75 * s, 0.045 * s, 0.9 * s, BLACK));
  else out.push(rod(L * 0.3, 0.24 * s, 1.68 * s, 0.055 * s, 0.9 * s, BLACK), rod(L * 0.3, 0.24 * s, 2.15 * s, 0.07 * s, 0.07 * s, '#6B645D'));
  // ---- cab
  if (o.cab === 'open') {
    out.push(box(cx, 0, 0.78 * s, 1.0 * s, 1.0 * s, 0.1 * s, body),                       // platform
      box(cx - 0.12 * s, 0, 1.0 * s, 0.4 * s, 0.4 * s, 0.34 * s, '#3A3430'),              // seat
      box(cx - 0.3 * s, 0, 1.2 * s, 0.08 * s, 0.4 * s, 0.4 * s, '#3A3430'),
      rod(cx + 0.32 * s, 0, 1.22 * s, 0.03 * s, 0.5 * s, BLACK, 'z'), rod(cx + 0.32 * s, 0, 1.5 * s, 0.17 * s, 0.03 * s, BLACK, 'z'));
    // fully open: no posts, no roof — sky overhead, like the old ones
  } else {
    const tall = o.cab === 'tall', gh = (tall ? 1.18 : 0.98) * s, top = (tall ? 2.55 : 2.28) * s;
    out.push(box(cx, 0, 0.7 * s, 1.25 * s, 1.2 * s, 0.62 * s, body),
      box(cx, 0, 1.32 * s, (tall ? 1.3 : 1.16) * s, (tall ? 1.18 : 1.12) * s, gh, GLASS),
      ...both(k => [box(cx + 0.6 * s, k * 0.58 * s, 1.3 * s, 0.07 * s, 0.07 * s, gh * 1.02, BLACK), box(cx - 0.6 * s, k * 0.58 * s, 1.3 * s, 0.07 * s, 0.07 * s, gh * 1.02, BLACK)]),
      box(cx, 0, top, 1.5 * s, 1.4 * s, 0.13 * s, o.roof),
      box(cx - 0.05 * s, 0, top + 0.12 * s, 1.1 * s, 1.0 * s, 0.06 * s, o.roof),
      ...both(k => [box(cx + 0.7 * s, k * 0.45 * s, top - 0.03 * s, 0.06, 0.16 * s, 0.09 * s, LAMP, { lamp: true })]),
      rod(cx - 0.45 * s, 0.42 * s, top + 0.3 * s, 0.075 * s, 0.13 * s, AMBER, 'z', { beacon: true }));
    if (o.rack) out.push(...both(k => [box(cx + 0.55 * s, k * 0.25 * s, top + 0.09 * s, 0.1 * s, 0.22 * s, 0.09 * s, LAMP, { lamp: true }), rod(cx - 0.6 * s, k * 0.62 * s, top + 0.14 * s, 0.03 * s, 0.3 * s, BLACK)]),
      box(cx + 0.7 * s, 0, top + 0.1 * s, 0.05 * s, 1.2 * s, 0.05 * s, BLACK));
  }
  out.push(...both(k => [
    ...(o.cab === 'open' ? [] : [box(cx + 0.55 * s, k * 0.8 * s, 1.95 * s, 0.04, 0.3 * s, 0.03, BLACK), box(cx + 0.55 * s, k * 0.96 * s, 1.72 * s, 0.05, 0.1 * s, 0.24 * s, BLACK)]),
    ...arc(xr, R, R + 0.12 * s, k * 0.97 * s, 0.54 * s, body, 0.35, 2.75, 5),
    ...(o.hood === 'boxy' || o.hood === 'wedge' ? [] : arc(xf, r, r + 0.1 * s, k * 0.8 * s, 0.36 * s, body, 0.7, 2.4, 3)),
  ]));
  out.push(...tractorDetail(o, { L, s, xr, R, cx, gr }));
  if (o.extra) out.push(...o.extra);
  return out;
}

/**
 * A modern tractor in the real-world mould: long bonnet sloping down to a nose with headlights and a
 * dark grille, black chassis, front weight frame, big glass cab on thin black pillars, roof with a
 * visor and a row of work lights, mirrors on long arms, exhaust running up the cab's front pillar,
 * smooth mudguards and deep-lug tyres. Same axles and linkage as before so tools hitch the same.
 */
function modern(o: Style): Prim[] {
  const { body, rim, trim, s, len: L } = o;
  const xr = -L * 0.26, xf = L * 0.32, xn = L * 0.47;
  const R = (o.R ?? 0.84) * s, rf = R * 0.7, rw = 0.52 * s, fw = 0.36 * s;
  const tall = o.cab === 'tall', top = (tall ? 2.75 : 2.55) * s;
  const cw = (tall ? 1.3 : 1.22) * s, cb = xr - 0.5 * s, cf = xr + 1.05 * s, floor = 1.18 * s;
  const gr = o.grille ?? BLACK, CHAR = '#34312E';
  // bonnet profile per style: height at the cab, height at the nose, how round the nose is, width
  const H = { slim: [1.48, 1.24, 0.14, 0.74], boxy: [1.52, 1.42, 0.05, 0.9], wedge: [1.58, 1.16, 0.2, 0.84], round: [1.4, 1.2, 0.14, 0.7] }[o.hood];
  const zt = H[0] * s, zn = H[1] * s, k = H[2] * s, bw = H[3] * s;
  const out: Prim[] = [
    ...wheel(xr, 0.98 * s, R, rw, rim), ...wheel(xr, -0.98 * s, R, rw, rim),
    ...wheel(xf, 0.82 * s, rf, fw, rim), ...wheel(xf, -0.82 * s, rf, fw, rim),
    // black chassis, engine block and front axle beam
    box((xr + xn) / 2, 0, 0.36 * s, xn - xr, 0.62 * s, 0.36 * s, BLACK),
    box((cf + xn) / 2, 0, 0.5 * s, xn - cf - 0.1 * s, bw * 0.86, 0.2 * s, BLACK),
    box(xf, 0, rf - 0.12 * s, 0.26 * s, 1.36 * s, 0.22 * s, BLACK),
    // bonnet: one smooth sloping piece with rounded edges
    ext([[cf, 0.62 * s], [xn - 0.05 * s, 0.62 * s], [xn, 0.72 * s], [xn + 0.03 * s, zn - 0.22 * s], [xn - k, zn - 0.02 * s], [xn - k - 0.4 * s, zn + 0.05 * s], [cf, zt]], 0, bw, body, { bevel: 0.06 * s }),
    // grille set into the nose
    // (the bonnet's rounded edge stands 0.06·s proud of its outline, so parts on it sit that much further out)
    ext([[xn - 0.2 * s, 0.64 * s], [xn + 0.07 * s, 0.64 * s], [xn + 0.1 * s, zn - 0.24 * s], [xn - 0.2 * s, zn - 0.24 * s]], 0, bw * 0.78, gr, { bevel: 0.015 }),
    // side grilles at the front of the bonnet
    ...both(kk => [box(xn - 0.32 * s, kk * (bw / 2 + 0.066 * s), 0.72 * s, 0.5 * s, 0.03, zn - 1.0 * s, gr)]),
    // front linkage frame and a stack of weight plates
    box(xn + 0.08 * s, 0, 0.3 * s, 0.2 * s, 0.7 * s, 0.4 * s, BLACK),
    ...both(kk => [boxC(xn + 0.16 * s, kk * 0.28 * s, 0.42 * s, 0.34 * s, 0.06 * s, 0.07 * s, BLACK, { a: 0.35 })]),
    ...Array.from({ length: 2 + (o.weights ?? 1) }, (_, i) => ext([[xn + 0.2 * s + i * 0.1 * s, 0.34 * s], [xn + 0.29 * s + i * 0.1 * s, 0.34 * s], [xn + 0.29 * s + i * 0.1 * s, 0.74 * s], [xn + 0.2 * s + i * 0.1 * s, 0.78 * s]], 0, 0.72 * s, CHAR, { bevel: 0.015 })),
    // smooth mudguards: body colour over the rear tyres, black over the front ones
    ...both(kk => [
      fender(xr, R, R + 0.12 * s, kk * 0.98 * s, rw + 0.14 * s, body, 0.42, 2.92, 0.07 * s),
      fender(xf, rf, rf + 0.1 * s, kk * 0.82 * s, fw + 0.12 * s, BLACK, 0.3, 2.45, 0.05 * s, 10),
    ]),
    // cab: black lower body and floor, big tinted glass, thin black pillars
    box((cb + cf) / 2, 0, 0.62 * s, cf - cb, cw, floor - 0.62 * s, BLACK),
    box((cb + cf) / 2, 0, floor, cf - cb - 0.04, cw - 0.04, top - floor, GLASS),
    ...both(kk => [
      box(cf - 0.035 * s, kk * (cw / 2 - 0.035 * s), floor - 0.05 * s, 0.07 * s, 0.07 * s, top - floor + 0.05 * s, BLACK),
      box(cb + 0.035 * s, kk * (cw / 2 - 0.035 * s), floor - 0.05 * s, 0.08 * s, 0.08 * s, top - floor + 0.05 * s, BLACK),
      box(cb + (cf - cb) * 0.42, kk * (cw / 2 - 0.02 * s), floor, 0.05 * s, 0.04 * s, top - floor, BLACK),     // door frame
      box((cb + cf) / 2, kk * (cw / 2 - 0.02 * s), floor - 0.02 * s, cf - cb, 0.05 * s, 0.06 * s, BLACK),     // sill
    ]),
    // roof with a front visor, in the roof colour
    ext([[cb - 0.08 * s, top], [cf + 0.1 * s, top], [cf + 0.2 * s, top + 0.07 * s], [cf + 0.12 * s, top + 0.2 * s], [cb + 0.05 * s, top + 0.22 * s], [cb - 0.1 * s, top + 0.12 * s]], 0, cw + 0.16 * s, o.roof, { bevel: 0.04 * s }),
    // a row of work lights under the visor, two at the back, the beacon
    ...[-0.36, -0.12, 0.12, 0.36].map(y => box(cf + 0.17 * s, y * cw, top + 0.04 * s, 0.05, 0.13 * s, 0.07 * s, LAMP, { lamp: true })),
    ...both(kk => [box(cb - 0.1 * s, kk * 0.3 * cw, top + 0.05 * s, 0.05, 0.14 * s, 0.07 * s, LAMP, { lamp: true })]),
    rod(cb + 0.25 * s, 0.32 * cw, top + 0.3 * s, 0.07 * s, 0.14 * s, AMBER, 'z', { beacon: true }),
    // headlights in the nose
    ...both(kk => [
      box(xn + 0.1 * s, kk * bw * 0.27, zn - 0.36 * s, 0.04, 0.2 * s, 0.09 * s, LAMP, { lamp: true }),
      box(xn - 0.12 * s, kk * (bw / 2 + 0.06 * s), zn - 0.14 * s, 0.26 * s, 0.03, 0.08 * s, LAMP, { lamp: true }),
    ]),
    // mirrors on long arms from the front pillars
    ...both(kk => [
      box(cf + 0.02 * s, kk * (cw / 2 + 0.22 * s), top - 0.32 * s, 0.035 * s, 0.46 * s, 0.035 * s, BLACK),
      box(cf + 0.02 * s, kk * (cw / 2 + 0.44 * s), top - 0.68 * s, 0.06 * s, 0.17 * s, 0.34 * s, BLACK),
    ]),
    // exhaust up the right front pillar (both pillars for twin stacks)
    ...(o.stack === 'twin' ? [1, -1] : [-1]).flatMap(kk => [
      rod(cf + 0.1 * s, kk * (cw / 2 - 0.06 * s), (zt + top + 0.5 * s) / 2, 0.06 * s, top + 0.5 * s - zt, BLACK),
      rod(cf + 0.1 * s, kk * (cw / 2 - 0.06 * s), top + 0.52 * s, 0.07 * s, 0.1 * s, '#5E5852'),
    ]),
    // air intake beside the exhaust (left pillar)
    ...(o.stack === 'twin' ? [] : [box(cf + 0.1 * s, cw / 2 - 0.08 * s, zt - 0.05 * s, 0.16 * s, 0.12 * s, 0.75 * s, BLACK)]),
    // steps up to the door on the left, fuel tank on the right
    ...[0.32, 0.6, 0.88].map(z => box(cf - 0.28 * s, cw / 2 + 0.06 * s, z * s, 0.34 * s, 0.2 * s, 0.04, BLACK)),
    box((xr + R + xf - rf) / 2, -0.5 * s, 0.3 * s, Math.max(0.3 * s, xf - rf - xr - R - 0.1 * s), 0.3 * s, 0.4 * s, BLACK),
    // trim line along the bonnet
    ...(o.stripe ? both(kk => [box((cf + xn) / 2 - 0.25 * s, kk * (bw / 2 + 0.062 * s), zt * 0.62, xn - cf - 0.9 * s, 0.012, 0.05 * s, o.stripe!)]) : []),
  ];
  if (o.dual) out.push(...wheel(xr, 1.54 * s, R, rw, rim), ...wheel(xr, -1.54 * s, R, rw, rim));
  if (o.rack) out.push(rod(cb + 0.05 * s, -0.35 * cw, top + 0.6 * s, 0.012 * s, 0.8 * s, BLACK));
  out.push(...fine([
    ...rearKit(L, s, xr, R, 1.25 * s),
    // tail lights and indicators at the back of the mudguards
    ...both(kk => [
      box(xr - (R + 0.12 * s) * 0.82, kk * 0.98 * s, R + (R + 0.12 * s) * 0.5, 0.05, 0.14 * s, 0.09 * s, TAIL),
      box(xr - (R + 0.12 * s) * 0.82, kk * 1.14 * s, R + (R + 0.12 * s) * 0.5, 0.05, 0.08 * s, 0.09 * s, AMBER),
    ]),
    // grille slats, side vents, a plain badge on the nose
    ...[0.25, 0.4, 0.55].map(f => box(xn + 0.1 * s, 0, 0.66 * s + f * (zn - 0.92 * s), 0.02, bw * 0.7, 0.025 * s, '#5E5852')),
    ...both(kk => [0, 1, 2, 3].map(i => box(cf + 0.35 * s + i * 0.07 * s, kk * (bw / 2 + 0.065 * s), zn - 0.32 * s, 0.035 * s, 0.01, 0.22 * s, BLACK))).flat(),
    box(xn + 0.06 * s, 0, zn - 0.14 * s, 0.02, 0.18 * s, 0.05 * s, trim),
    // fuel cap, grab rails by the door, door handle
    rod((xr + R + xf - rf) / 2, -0.5 * s, 0.73 * s, 0.05 * s, 0.05 * s, STEEL),
    ...both(kk => [rod(cf - 0.28 * s + kk * 0.18 * s, cw / 2 + 0.15 * s, 0.62 * s, 0.014 * s, 0.6 * s, BLACK)]),
    rod(cb + (cf - cb) * 0.42 - 0.04 * s, cw / 2 + 0.01, floor + 0.55 * s, 0.015 * s, 0.7 * s, STEEL),
    box(cb + (cf - cb) * 0.7, cw / 2 + 0.005, floor + 0.35 * s, 0.12 * s, 0.03, 0.025, STEEL),
    // inside: seat, armrest console, steering column and wheel, dashboard, wipers
    box(cb + 0.45 * s, 0, floor + 0.1 * s, 0.42 * s, 0.44 * s, 0.12 * s, '#3A3430'), box(cb + 0.26 * s, 0, floor + 0.18 * s, 0.08 * s, 0.44 * s, 0.5 * s, '#3A3430'),
    box(cb + 0.5 * s, -0.3 * s, floor + 0.2 * s, 0.4 * s, 0.12 * s, 0.14 * s, '#2E2A27'),
    rod(cf - 0.3 * s, 0, floor + 0.3 * s, 0.03 * s, 0.5 * s, BLACK), rod(cf - 0.32 * s, 0, floor + 0.55 * s, 0.17 * s, 0.03 * s, BLACK, 'z', { seg: 14 }),
    box(cf - 0.12 * s, 0, floor + 0.12 * s, 0.14 * s, cw * 0.7, 0.16 * s, '#2E2A27'),
    ...both(kk => [boxC(cf + 0.005, kk * 0.25 * cw, floor + 0.3 * s, 0.015, 0.02, 0.5 * s, BLACK, { a: kk * 0.0 })]),
    // exhaust rain cap
    ...(o.stack === 'twin' ? [1, -1] : [-1]).map(kk => boxC(cf + 0.14 * s, kk * (cw / 2 - 0.06 * s), top + 0.6 * s, 0.13 * s, 0.11 * s, 0.015, DARK, { a: 0.35 })),
  ]));
  if (o.extra) out.push(...o.extra);
  return out;
}

/** Rear linkage kit shared by the tractors: lower arms, top link, lift rods, PTO and guard, drawbar,
 *  hydraulic couplers with hoses, number plate, mudflaps behind the rear tyres. */
function rearKit(L: number, s: number, xr: number, R: number, zc: number): Prim[] {
  return [
    ...both(k => [
      box(-L * 0.42, k * 0.33 * s, 0.4 * s, 0.62 * s, 0.07 * s, 0.07 * s, BLACK, { yw: k * 0.12 }),
      rod(-L * 0.4, k * 0.33 * s, 0.68 * s, 0.025 * s, 0.42 * s, DARK),
      rod(-L * 0.51, k * 0.38 * s, 0.43 * s, 0.035 * s, 0.1 * s, STEEL, 'y'),
      box(-L * 0.42, k * 0.4 * s, 0.6 * s, 0.12 * s, 0.1 * s, 0.5 * s, DARK),
      box(xr - R - 0.06 * s, k * 0.98 * s, 0.18 * s, 0.02, 0.44 * s, 0.38 * s, BLACK),
    ]),
    box(-L * 0.48, 0, 0.42 * s, 0.24 * s, 0.86 * s, 0.14 * s, BLACK),
    boxC(-L * 0.45, 0, 0.92 * s, 0.5 * s, 0.07 * s, 0.07 * s, STEEL, { a: 0.25 }),
    rod(-L * 0.5, 0, 0.6 * s, 0.04 * s, 0.3 * s, STEEL, 'x'),
    box(-L * 0.48, 0, 0.66 * s, 0.14 * s, 0.22 * s, 0.03 * s, '#E8B931'),
    box(-L * 0.5, 0, 0.27 * s, 0.4 * s, 0.14 * s, 0.06 * s, DARK), rod(-L * 0.55, 0, 0.36 * s, 0.025 * s, 0.16 * s, STEEL),
    ...[-0.2, -0.07, 0.07, 0.2].map((y, i) => rod(-L * 0.46, y * s, zc - 0.1 * s, 0.025 * s, 0.1 * s, i % 2 ? '#3E6FB8' : '#C8463A', 'x')),
    boxC(-L * 0.42, 0.14 * s, zc - 0.22 * s, 0.03, 0.03, 0.3 * s, HOSE, { a: 0.6 }), boxC(-L * 0.42, -0.14 * s, zc - 0.22 * s, 0.03, 0.03, 0.3 * s, HOSE, { a: 0.6 }),
    box(-L * 0.47, 0, zc - 0.05 * s, 0.02, 0.36 * s, 0.13 * s, PLATE), box(-L * 0.47 - 0.005, 0, zc - 0.03 * s, 0.02, 0.28 * s, 0.05 * s, '#3A3632'),
  ];
}

/**
 * Close-up detail for every tractor: three-point linkage, PTO shaft and hydraulic couplers,
 * drawbar, tail lights, number plate, fuel tank and toolbox, mudflaps, hood vents and badge,
 * exhaust rain cap, ladder rails and a door handle, and inside a glass cab a seat, steering
 * wheel and dashboard. All small parts (cheap 12-triangle boxes, 8-sided rods), merged into one
 * mesh that is only drawn near the camera and casts no shadow.
 */
function tractorDetail(o: Style, g: { L: number; s: number; xr: number; R: number; cx: number; gr: string }): Prim[] {
  const { L, s, xr, R, cx } = g;
  const closed = o.cab !== 'open', tall = o.cab === 'tall', top = (tall ? 2.55 : 2.28) * s;
  const hw = (o.hood === 'boxy' ? 0.46 : o.hood === 'wedge' ? 0.42 : o.hood === 'slim' ? 0.33 : 0.29) * s;
  const out: Prim[] = [
    // three-point linkage: lower arms, top link, lift rods
    ...both(k => [
      box(-L * 0.42, k * 0.33 * s, 0.4 * s, 0.62 * s, 0.07 * s, 0.07 * s, BLACK, { yw: k * 0.12 }),
      rod(-L * 0.4, k * 0.33 * s, 0.68 * s, 0.025 * s, 0.42 * s, DARK),
      rod(-L * 0.51, k * 0.38 * s, 0.43 * s, 0.035 * s, 0.1 * s, STEEL, 'y'),
    ]),
    boxC(-L * 0.45, 0, 0.92 * s, 0.5 * s, 0.07 * s, 0.07 * s, STEEL, { a: 0.25 }),
    // PTO shaft with its guard, drawbar with a pin
    rod(-L * 0.5, 0, 0.6 * s, 0.04 * s, 0.3 * s, STEEL, 'x'),
    box(-L * 0.48, 0, 0.66 * s, 0.14 * s, 0.22 * s, 0.03 * s, '#E8B931'),
    box(-L * 0.5, 0, 0.27 * s, 0.4 * s, 0.14 * s, 0.06 * s, DARK), rod(-L * 0.55, 0, 0.36 * s, 0.025 * s, 0.16 * s, STEEL),
    // hydraulic couplers (red / blue caps) and two hoses
    ...[-0.2, -0.07, 0.07, 0.2].map((y, i) => rod(-L * 0.46, y * s, 1.12 * s, 0.025 * s, 0.1 * s, i % 2 ? '#3E6FB8' : '#C8463A', 'x')),
    boxC(-L * 0.42, 0.14 * s, 1.0 * s, 0.03, 0.03, 0.3 * s, HOSE, { a: 0.6 }), boxC(-L * 0.42, -0.14 * s, 1.0 * s, 0.03, 0.03, 0.3 * s, HOSE, { a: 0.6 }),
    // tail lights + indicators on the rear mudguards, the number plate
    ...both(k => [
      box(xr - R * 0.72, k * 0.97 * s, R * 1.02, 0.04, 0.12 * s, 0.08 * s, TAIL),
      box(xr - R * 0.72, k * 1.12 * s, R * 1.02, 0.04, 0.08 * s, 0.08 * s, AMBER),
      box(xr - R - 0.06 * s, k * 0.97 * s, 0.18 * s, 0.02, 0.4 * s, 0.38 * s, BLACK),   // mudflaps
    ]),
    box(-L * 0.47, 0, 1.18 * s, 0.02, 0.36 * s, 0.13 * s, PLATE), box(-L * 0.47 - 0.005, 0, 1.2 * s, 0.02, 0.28 * s, 0.05 * s, '#3A3632'),
    // fuel tank with its cap on the right, toolbox on the left
    rod(cx + 0.45 * s, -0.56 * s, 0.55 * s, 0.17 * s, 0.62 * s, o.hood === 'round' ? DARK : o.body, 'x'),
    rod(cx + 0.55 * s, -0.56 * s, 0.75 * s, 0.05 * s, 0.06 * s, STEEL),
    box(cx + 0.62 * s, 0.5 * s, 0.32 * s, 0.32 * s, 0.14 * s, 0.14 * s, DARK), box(cx + 0.62 * s, 0.5 * s, 0.46 * s, 0.33 * s, 0.13 * s, 0.02, STEEL),
    // hood: side vents and a brand badge
    ...both(k => [
      ...[0.3, 0.34, 0.38].map(x => box(L * x, k * (hw + 0.006), 0.72 * s, 0.025 * s, 0.01, 0.2 * s, '#2A2623')),
      box(L * 0.4, k * (hw + 0.008), 0.95 * s, 0.14 * s, 0.01, 0.05 * s, o.trim),
    ]),
    // front tow pin under the weights, a pre-cleaner on the bonnet
    box(L * 0.52, 0, 0.2 * s, 0.14 * s, 0.2 * s, 0.05 * s, DARK),
    rod(L * 0.34, -0.18 * s, o.hood === 'boxy' ? 1.42 * s : o.hood === 'wedge' ? 1.42 * s : 1.36 * s, 0.07 * s, 0.14 * s, BLACK),
  ];
  // exhaust rain cap (a little flap on top)
  const ex = o.stack ?? 'low';
  if (ex === 'tall') out.push(boxC(L * 0.3 + 0.04 * s, 0.2 * s, 2.76 * s, 0.13 * s, 0.11 * s, 0.015, DARK, { a: 0.35 }));
  else if (ex === 'twin') out.push(...both(k => [boxC(L * 0.34 + 0.04 * s, k * 0.3 * s, 2.22 * s, 0.11 * s, 0.09 * s, 0.015, DARK, { a: 0.35 })]));
  else out.push(boxC(L * 0.3 + 0.04 * s, 0.24 * s, 2.21 * s, 0.13 * s, 0.11 * s, 0.015, DARK, { a: 0.35 }));
  if (closed) {
    out.push(
      // inside: seat, steering column + wheel, dashboard with gauges
      box(cx - 0.18 * s, 0, 1.32 * s, 0.4 * s, 0.42 * s, 0.12 * s, '#3A3430'), box(cx - 0.36 * s, 0, 1.42 * s, 0.08 * s, 0.42 * s, 0.42 * s, '#3A3430'),
      rod(cx + 0.28 * s, 0, 1.5 * s, 0.03 * s, 0.34 * s, BLACK), rod(cx + 0.26 * s, 0, 1.68 * s, 0.17 * s, 0.03 * s, BLACK, 'z', { seg: 12 }),
      box(cx + 0.48 * s, 0, 1.38 * s, 0.12 * s, 0.86 * s, 0.14 * s, DARK),
      ...[-0.15, 0, 0.15].map(y => box(cx + 0.42 * s, y * s, 1.53 * s, 0.01, 0.07 * s, 0.07 * s, '#F2EFE6')),
      // windscreen wipers, door handle, grab rail and a third step up to the door
      ...both(k => [box(cx + (tall ? 0.66 : 0.59) * s, k * 0.22 * s, 1.36 * s, 0.02, 0.34 * s, 0.02, BLACK)]),
      box(cx + 0.05 * s, (tall ? 0.6 : 0.57) * s, 1.45 * s, 0.11 * s, 0.03, 0.025, STEEL),
      rod(cx + 0.45 * s, (tall ? 0.62 : 0.59) * s, 1.55 * s, 0.018 * s, 0.7 * s, STEEL),
      box(cx + 0.15 * s, 0.68 * s, 0.8 * s, 0.34 * s, 0.16 * s, 0.04, BLACK),
      ...both(k => [rod(cx + 0.15 * s + k * 0.17 * s, 0.76 * s, 0.56 * s, 0.015 * s, 0.56 * s, BLACK)]),
      // rear work lights
      ...both(k => [box(cx - 0.72 * s, k * 0.45 * s, top - 0.03 * s, 0.06, 0.16 * s, 0.09 * s, LAMP, { lamp: true })]),
    );
  } else {
    // open platform: a toolbox under the seat, the gear levers
    out.push(
      box(cx - 0.1 * s, 0.38 * s, 0.88 * s, 0.26 * s, 0.14 * s, 0.12 * s, DARK),
      ...[-0.12, 0.1].map(y => boxC(cx + 0.18 * s, y * s, 1.1 * s, 0.025, 0.025, 0.36 * s, BLACK, { a: 0.3 })),
      rod(cx + 0.18 * s, 0.1 * s, 1.28 * s, 0.035 * s, 0.05 * s, TAIL),
    );
  }
  return fine(out);
}

/** Articulated four-wheel-drive giant: two frames on a pivot, four equal tyres, cab over the front axle. */
function articulated(body: string, rim: string, trim: string, roof: string, len: number, s: number): Prim[] {
  const L = len, xr = -L * 0.27, xf = L * 0.27, R = 1.0 * s, cx = L * 0.02;
  return [
    ...wheel(xr, 1.1 * s, R, 0.7 * s, rim), ...wheel(xr, -1.1 * s, R, 0.7 * s, rim),
    ...wheel(xf, 1.1 * s, R, 0.7 * s, rim), ...wheel(xf, -1.1 * s, R, 0.7 * s, rim),
    // frames and the pivot between them
    box(L * 0.28, 0, 0.55 * s, L * 0.4, 1.2 * s, 0.4 * s, DARK), box(-L * 0.25, 0, 0.55 * s, L * 0.42, 1.2 * s, 0.4 * s, DARK),
    box(-L * 0.02, 0, 0.5 * s, 0.4 * s, 0.7 * s, 0.7 * s, BLACK),
    ...both(k => [rod(xr, k * 0.5 * s, R, 0.2 * s, 1.6 * s, DARK, 'y'), rod(xf, k * 0.5 * s, R, 0.2 * s, 1.6 * s, DARK, 'y')]),
    // front hood and engine cover, grille and lights
    ext([[L * 0.1, 1.0 * s], [L * 0.49, 1.0 * s], [L * 0.51, 1.55 * s], [L * 0.45, 1.86 * s], [L * 0.1, 1.98 * s]], 0, 1.26 * s, body, { bevel: 0.07 * s }),
    box(L * 0.51 + 0.06 * s, 0, 0.92 * s, 0.07, 1.1 * s, 0.6 * s, BLACK), box(L * 0.51 + 0.08 * s, 0, 1.36 * s, 0.04, 1.0 * s, 0.06 * s, STEEL),
    ...both(k => [box(L * 0.51 + 0.07 * s, k * 0.42 * s, 1.58 * s, 0.05, 0.26 * s, 0.12 * s, LAMP, { lamp: true }), box(L * 0.3, k * 0.71 * s, 1.2 * s, L * 0.3, 0.02, 0.08 * s, trim)]),
    rod(L * 0.36, 0.45 * s, 2.0 * s, 0.07 * s, 1.4 * s, BLACK), rod(L * 0.36, 0.45 * s, 2.72 * s, 0.09 * s, 0.07 * s, '#6B645D'),
    // cab on the front frame
    box(cx - L * 0.02, 0, 1.45 * s, 1.5 * s, 1.5 * s, 0.7 * s, body),
    box(cx - L * 0.02, 0, 2.15 * s, 1.4 * s, 1.4 * s, 1.1 * s, GLASS),
    ...both(k => [box(cx + 0.66 * s, k * 0.7 * s, 2.15 * s, 0.08 * s, 0.08 * s, 1.12 * s, BLACK), box(cx - 0.72 * s, k * 0.7 * s, 2.15 * s, 0.08 * s, 0.08 * s, 1.12 * s, BLACK)]),
    box(cx - L * 0.02, 0, 3.3 * s, 1.7 * s, 1.6 * s, 0.14 * s, roof),
    ...both(k => [box(cx + 0.8 * s, k * 0.55 * s, 3.27 * s, 0.06, 0.2 * s, 0.1 * s, LAMP, { lamp: true }), box(cx + 0.62 * s, k * 0.95 * s, 2.95 * s, 0.035 * s, 0.5 * s, 0.035 * s, BLACK), box(cx + 0.62 * s, k * 1.2 * s, 2.55 * s, 0.06 * s, 0.18 * s, 0.36 * s, BLACK)]),
    rod(cx - 0.5 * s, 0.5 * s, 3.55 * s, 0.075 * s, 0.13 * s, AMBER, 'z', { beacon: true }),
    // rear deck, big weight block, linkage
    box(-L * 0.25, 0, 1.0 * s, L * 0.4, 1.4 * s, 0.4 * s, body),
    box(-L * 0.47, 0, 0.45 * s, 0.24 * s, 0.9 * s, 0.14 * s, BLACK), box(-L * 0.45, 0, 0.95 * s, 0.4 * s, 0.08 * s, 0.08 * s, DARK),
    ...both(k => [box(-L * 0.42, k * 0.4 * s, 0.62 * s, 0.12 * s, 0.1 * s, 0.5 * s, DARK)]),
    // mudguards over the four tyres
    ...both(k => [...arc(xr, R, R + 0.14 * s, k * 1.1 * s, 0.78 * s, body, 0.4, 2.7, 5), ...arc(xf, R, R + 0.14 * s, k * 1.1 * s, 0.78 * s, body, 0.4, 2.7, 5)]),
    ...fine([
      // ladder up to the cab with rails, fuel tanks between the frames, the pivot's steering rams
      ...[0.35, 0.65, 0.95, 1.25].map(z => box(cx + 0.2 * s, 0.86 * s, z * s, 0.4 * s, 0.18 * s, 0.04, BLACK)),
      ...both(k => [rod(cx + 0.2 * s + k * 0.21 * s, 0.95 * s, 0.85 * s, 0.018 * s, 1.1 * s, STEEL)]),
      ...both(k => [rod(-L * 0.12, k * 0.62 * s, 0.75 * s, 0.22 * s, 0.9 * s, DARK, 'x'), rod(-L * 0.02, k * 0.36 * s, 0.6 * s, 0.05 * s, 0.9 * s, STEEL, 'x')]),
      // inside the cab
      box(cx - 0.25 * s, 0, 1.9 * s, 0.45 * s, 0.46 * s, 0.14 * s, '#3A3430'), box(cx - 0.45 * s, 0, 2.0 * s, 0.08 * s, 0.46 * s, 0.5 * s, '#3A3430'),
      rod(cx + 0.3 * s, 0, 2.1 * s, 0.035 * s, 0.4 * s, BLACK), rod(cx + 0.28 * s, 0, 2.3 * s, 0.19 * s, 0.03 * s, BLACK, 'z', { seg: 12 }),
      box(cx + 0.55 * s, 0, 2.0 * s, 0.12 * s, 1.0 * s, 0.14 * s, DARK),
      ...both(k => [box(cx + 0.74 * s, k * 0.25 * s, 1.95 * s, 0.02, 0.4 * s, 0.02, BLACK)]),
      // rear: linkage arms, PTO, couplers, tail lights, plate, mudflaps, work lights
      ...both(k => [box(-L * 0.44, k * 0.36 * s, 0.42 * s, 0.7 * s, 0.08 * s, 0.08 * s, BLACK, { yw: k * 0.12 })]),
      rod(-L * 0.5, 0, 0.62 * s, 0.045 * s, 0.3 * s, STEEL, 'x'), box(-L * 0.48, 0, 0.7 * s, 0.15 * s, 0.24 * s, 0.03 * s, '#E8B931'),
      ...[-0.24, -0.08, 0.08, 0.24].map((y, i) => rod(-L * 0.46, y * s, 1.25 * s, 0.028 * s, 0.1 * s, i % 2 ? '#3E6FB8' : '#C8463A', 'x')),
      ...both(k => [box(-L * 0.46, k * 0.55 * s, 1.15 * s, 0.04, 0.14 * s, 0.09 * s, TAIL), box(xr - R - 0.06 * s, k * 1.1 * s, 0.2 * s, 0.02, 0.6 * s, 0.45 * s, BLACK)]),
      box(-L * 0.46, 0, 1.0 * s, 0.02, 0.4 * s, 0.14 * s, PLATE),
      ...both(k => [box(cx - 0.86 * s, k * 0.55 * s, 3.27 * s, 0.06, 0.2 * s, 0.1 * s, LAMP, { lamp: true })]),
      boxC(L * 0.36 + 0.05 * s, 0.45 * s, 2.77 * s, 0.16 * s, 0.13 * s, 0.015, DARK, { a: 0.35 }),
    ]),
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
    // inside the cab: seat, steering column and wheel
    ...fine([
      box(L * 0.3 - 0.25, 0, 2.86, 0.45, 0.46, 0.14, '#3A3430'), box(L * 0.3 - 0.45, 0, 2.95, 0.08, 0.46, 0.5, '#3A3430'),
      rod(L * 0.3 + 0.3, 0, 3.05, 0.035, 0.4, BLACK), rod(L * 0.3 + 0.28, 0, 3.25, 0.19, 0.03, BLACK, 'z', { seg: 12 }),
    ]),
  ];
}

// ------------------------------------------------------------------ implements & trailers
const BRAND: Record<Brand, [string, string]> = {
  Bramble: ['#4F9A3C', '#F2D640'], Ironoak: ['#C8463A', '#E8E0D0'], Sunvale: ['#E8B931', '#3E3A36'], Northfjord: ['#3E7FB8', '#E8E0D0'],
  CoopGold: ['#D4A72C', '#3B2F1E'], Koyota: ['#E9ECEE', '#2E3236'],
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
  // the pickup's tub (pickup() above): grain heaps between the sides, over the wheel arches
  if (m?.kind === 'pickup') return { x: -1.79, l: 1.5, w: 1.55, floor: 0.87, h: 0.42 };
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

// ------------------------------------------------------------------ the farm pickup
/** A double-cab farm pickup (the Koyota Haulux — no real badges, no real grille): 5.3 m long, a short bonnet (≈1.2 m, well short of the tub), 3.085 m wheelbase,
 *  265/65 R17 tyres, a steel tub behind the cab (1.53 × 1.52 m inside, 0.42 m deep, wheel arches in it).
 *  Its axles: front x = +1.73, rear x = −1.355 (the pivot, machines.ts). */
const PK = { body: '#E9ECEE', trim: '#3A3D40', liner: '#2F3134', rim: '#B9BEC2', fa: 1.73, ra: -1.355, R: 0.388, tw: 0.265, ty: 0.77 };
function pickup(): Prim[] {
  const { body, trim, liner, rim, fa, ra, R, tw, ty } = PK;
  const bedX = -1.79, bedL = 1.62, floor = 0.86, rail = 1.28;
  return [
    ...wheel(fa, ty, R, tw, rim), ...wheel(fa, -ty, R, tw, rim), ...wheel(ra, ty, R, tw, rim), ...wheel(ra, -ty, R, tw, rim),
    // ladder frame, axles, diff
    ...both(k => [box(0.05, k * 0.42, 0.3, 4.9, 0.1, 0.16, DARK)]),
    rod(ra, 0, R, 0.05, 1.45, DARK, 'y'), rod(ra, 0, R, 0.15, 0.24, DARK, 'y'), rod(fa, 0, R, 0.045, 1.3, DARK, 'y'),
    // body: front clip and cab, one smooth side profile (bumper, grille face, bonnet, scuttle)
    ext([[2.46, 0.46], [2.52, 0.8], [2.46, 1.02], [2.26, 1.09], [1.3, 1.15], [-0.96, 1.16], [-0.96, 0.5], [-0.6, 0.46]], 0, 1.72, body, { bevel: 0.05 }),
    // the glasshouse (windscreen, side and back windows), the roof and pillars
    ext([[1.3, 1.15], [0.46, 1.76], [-0.86, 1.76], [-0.93, 1.16]], 0, 1.56, GLASS, { bevel: 0.02 }),
    box(-0.3, 0, 1.17, 1.16, 1.5, 0.55, GLASS),
    ext([[0.54, 1.74], [0.42, 1.82], [-0.84, 1.82], [-0.9, 1.74]], 0, 1.6, body, { bevel: 0.03 }),
    ...both(k => [
      boxC(0.88, k * 0.78, 1.46, 1.04, 0.06, 0.07, body, { a: -0.63 }),
      box(-0.24, k * 0.785, 1.15, 0.09, 0.05, 0.62, body), box(-0.9, k * 0.785, 1.15, 0.09, 0.05, 0.62, body),
      // door seams and handles
      box(0.72, k * 0.862, 0.56, 0.02, 0.01, 0.58, '#C9CDD0'), box(-0.27, k * 0.862, 0.56, 0.02, 0.01, 0.58, '#C9CDD0'),
      box(0.12, k * 0.866, 0.98, 0.16, 0.02, 0.04, trim), box(-0.6, k * 0.866, 0.98, 0.16, 0.02, 0.04, trim),
      // mirrors, side steps, wheel-arch flares
      box(1.1, k * 0.97, 1.16, 0.14, 0.2, 0.16, trim), box(1.14, k * 0.87, 1.2, 0.06, 0.1, 0.04, trim),
      box(0.1, k * 0.86, 0.33, 1.7, 0.18, 0.05, trim),
      fender(fa, R, R + 0.07, k * 0.83, 0.2, trim, 0.25, 2.9, 0.07, 14),
      fender(ra, R, R + 0.07, k * 0.86, 0.16, trim, 0.25, 2.9, 0.07, 14),
      // headlights swept back into the wings, indicators, fog lamps
      boxC(2.36, k * 0.6, 0.9, 0.22, 0.4, 0.12, LAMP, { lamp: true, yw: k * 0.18 }),
      box(2.28, k * 0.82, 0.86, 0.12, 0.08, 0.06, AMBER),
      box(2.54, k * 0.62, 0.5, 0.04, 0.16, 0.08, LAMP, { lamp: true }),
    ]),
    // grille and bumper: plain bars, no badge
    box(2.5, 0, 0.66, 0.06, 0.9, 0.3, BLACK),
    ...fine([0.72, 0.8, 0.88].map(z => box(2.54, 0, z, 0.02, 0.84, 0.03, '#8C9196'))),
    box(2.46, 0, 0.36, 0.2, 1.78, 0.2, trim), box(2.58, 0, 0.4, 0.04, 0.34, 0.12, PLATE),
    box(2.41, 0, 0.26, 0.4, 0.9, 0.04, DARK),
    // ---- the tub
    box(bedX, 0, 0.56, bedL, 1.72, floor - 0.56, body),
    box(bedX, 0, floor, bedL - 0.12, 1.6, 0.012, liner),
    ...both(k => [
      box(bedX, k * 0.83, floor, bedL, 0.06, rail - floor, body),
      box(bedX + 0.02, k * 0.83, 0.5, bedL - 0.02, 0.06, floor - 0.5, body),
      box(bedX, k * 0.83, rail, bedL + 0.02, 0.1, 0.035, trim),
      // the wheel arches inside the tub
      box(ra, k * 0.66, floor, 0.86, 0.28, 0.22, liner),
      // tail lights, upright in the corners
      box(-2.62, k * 0.8, 0.82, 0.06, 0.12, 0.36, TAIL),
    ]),
    box(-0.99, 0, floor, 0.06, 1.72, rail - floor + 0.02, body),
    box(-2.6, 0, 0.56, 0.06, 1.72, rail - 0.56, body),
    box(-2.64, 0, 1.0, 0.02, 0.24, 0.05, trim),
    // rear bumper step, number plate, tow hitch, exhaust
    box(-2.68, 0, 0.36, 0.16, 1.7, 0.16, trim), box(-2.73, 0, 0.56, 0.02, 0.36, 0.12, PLATE),
    box(-2.8, 0, 0.34, 0.2, 0.08, 0.06, DARK), rod(-2.88, 0, 0.42, 0.035, 0.08, STEEL),
    rod(-2.4, -0.5, 0.3, 0.035, 0.3, '#6B645D', 'x'),
    // a snorkel up the passenger-side pillar (it fords and breathes clean air on the dusty tracks)
    rod(1.32, -0.9, 0.95, 0.05, 0.5, BLACK), boxC(0.94, -0.84, 1.48, 1.04, 0.08, 0.09, BLACK, { a: -0.63 }), box(0.5, -0.84, 1.78, 0.14, 0.12, 0.1, BLACK),
    // inside: seats, dashboard, steering wheel (seen through the glass)
    ...fine([
      ...both(k => [box(0.06, k * 0.38, 0.74, 0.5, 0.5, 0.18, '#4A4B4D'), boxC(-0.2, k * 0.38, 1.25, 0.12, 0.48, 0.62, '#4A4B4D', { a: 0.12 })]),
      box(-0.6, 0, 0.82, 0.46, 1.4, 0.18, '#4A4B4D'), box(-0.84, 0, 1.0, 0.1, 1.4, 0.5, '#4A4B4D'),
      box(0.9, 0, 1.0, 0.36, 1.5, 0.18, '#2A2B2D'),
      rod(0.42, 0.38, 1.2, 0.17, 0.035, BLACK, 'x'),
    ]),
  ];
}

const HAND: Record<string, Prim[]> = {
  ut_haulux: pickup(),
  h_small: harvester('#4F9A3C', '#F2D640', 4, 6.4),
  // the farm's old combine: sun-faded green, cream trim
  h_starter: harvester('#6F8F55', '#D9CDA4', 4, 6.0),
  h_mid: harvester('#C8463A', '#E8E0D0', 7, 7.4),
  h_big: harvester('#3E7FB8', '#E8E0D0', 10, 8.4),
  // Bill's Harvest Co.: orange with a cream stripe
  h_contract: [...harvester('#E07B2A', '#F3E6C8', 6, 7.4), box(-0.4, 0, 2.05, 5.0, 2.24, 0.25, '#F3E6C8')],
  npc_truck: TRUCK,
  t_rusty: [
    // a vintage open-cab tractor: round bonnet, tall stack, thin tall tyres, no weights, rust
    ...styled({ body: '#B8473A', rim: '#D8C9A8', trim: '#E8D7A8', roof: '#8C6B44', len: 3.8, s: 1, hood: 'round', cab: 'open', weights: 0, stack: 'tall', R: 0.86 }),
    box(0.45, 0.35, 0.92, 0.5, 0.02, 0.24, '#8E4A2C'), box(1.0, -0.35, 1.05, 0.35, 0.02, 0.2, '#8E4A2C'),
    // more years on her: rust patches, a dented panel, an oil can and a rag on the platform
    ...fine([
      box(0.2, -0.3, 0.7, 0.3, 0.02, 0.14, RUST), box(1.25, 0.31, 0.68, 0.2, 0.02, 0.12, RUST), box(-0.98, 0.97, 0.95, 0.16, 0.02, 0.1, RUST),
      boxC(0.75, 0.3, 1.12, 0.28, 0.02, 0.1, '#A84236', { a: 0.15 }),
      rod(-0.55, -0.35, 0.95, 0.07, 0.16, '#C9A13A'), rod(-0.55, -0.35, 1.07, 0.015, 0.1, '#C9A13A', 'x'),
      box(-0.75, 0.3, 0.88, 0.16, 0.12, 0.03, '#C9B9A0'),
    ]),
  ],
  // Bramble 90: slim green utility, yellow wheels, white roof
  t_small: styled({ body: '#4F9A3C', rim: '#F2D640', trim: '#F2D640', roof: '#F1EEE4', len: 4.0, s: 1, hood: 'slim', cab: 'std', weights: 1, stripe: '#F2D640' }),
  // Ironoak 140: boxy red workhorse, grey roof with a light bar, black grille, stacked weights
  t_mid: styled({ body: '#C8463A', rim: '#E8E0D0', trim: '#E8E0D0', roof: '#8C8F92', len: 4.6, s: 1.12, hood: 'boxy', cab: 'std', weights: 3, rack: true, stack: 'twin', stripe: '#1F1D1B' }),
  // Northfjord 220: long blue wedge, panoramic tall cab, twin rear tyres, white roof
  t_big: styled({ body: '#3E7FB8', rim: '#E8E0D0', trim: '#E8E0D0', roof: '#F3F1EA', len: 5.2, s: 1.25, hood: 'wedge', cab: 'tall', dual: true, weights: 2, R: 0.84, rack: true, stripe: '#F3F1EA', grille: '#2A2F36' }),
  // Sunvale Titan 400: articulated four-wheel-drive giant
  t_huge: articulated('#E8B931', '#2E2A26', '#1F1D1B', '#2E2A26', 6.6, 1.35),
  // Co-op Gold 260: sleek gold luxury liner, dark roof, twin tyres, chrome grille
  t_gold: styled({ body: '#D9A21B', rim: '#2E2A26', trim: '#F2D066', roof: '#2E2A26', len: 5.0, s: 1.2, hood: 'slim', cab: 'tall', weights: 1, rack: true, stripe: '#F7E7A6', grille: '#C9CDD0', stack: 'twin', R: 0.92 }),
  h_pickers: [...harvester('#D9434B', '#F3E6C8', 6, 6.4), box(-0.4, 0, 2.05, 4.4, 2.2, 0.22, '#F3E6C8')],
  h_root: harvester('#8A5A2E', '#E8E0D0', 4, 7.0),
  h_gold: harvester('#D9A21B', '#2E2A26', 8, 7.6),
};

/** Where the driver sits, in the model's frame (x forward, y sideways, z up): the middle of the seat cushion's top,
 *  the steering wheel's x, the model scale (people sit a little smaller in a bigger machine's scale), and the spot
 *  for a second farmer riding along. Must follow the seat boxes in the builders above. */
export interface Seat { x: number; y: number; z: number; wheel: number; s: number; ride: { x: number; y: number; z: number } }
const seatOpen = (L: number, s: number): Seat => {
  const cx = -L * 0.18;
  return { x: cx - 0.02 * s, y: 0, z: 1.34 * s, wheel: cx + 0.32 * s, s, ride: { x: cx + 0.25 * s, y: 0.4 * s, z: 0.88 * s } };
};
const seatCab = (L: number, s: number): Seat => {
  const xr = -L * 0.26, cb = xr - 0.5 * s, cf = xr + 1.05 * s, floor = 1.18 * s;
  return { x: cb + 0.58 * s, y: 0, z: floor + 0.22 * s, wheel: cf - 0.32 * s, s, ride: { x: cb + 0.5 * s, y: 0.36 * s, z: floor + 0.2 * s } };
};
const seatArt = (L: number, s: number): Seat => {
  const cx = L * 0.02;
  return { x: cx - 0.1 * s, y: 0, z: 2.04 * s, wheel: cx + 0.28 * s, s, ride: { x: cx - 0.05 * s, y: 0.45 * s, z: 2.0 * s } };
};
const seatComb = (L: number): Seat => ({ x: L * 0.3 - 0.12, y: 0, z: 3.0, wheel: L * 0.3 + 0.28, s: 1, ride: { x: L * 0.3 - 0.05, y: 0.45, z: 2.98 } });
const SEATS: Record<string, Seat> = {
  t_rusty: seatOpen(3.8, 1), t_small: seatCab(4.0, 1), t_mid: seatCab(4.6, 1.12), t_big: seatCab(5.2, 1.25), t_gold: seatCab(5.0, 1.2),
  t_huge: seatArt(6.6, 1.35),
  h_small: seatComb(6.4), h_starter: seatComb(6.0), h_mid: seatComb(7.4), h_big: seatComb(8.4), h_contract: seatComb(7.4),
  h_pickers: seatComb(6.4), h_root: seatComb(7.0), h_gold: seatComb(7.6),
  npc_truck: { x: 2.85, y: 0.45, z: 1.82, wheel: 3.25, s: 1, ride: { x: 2.85, y: -0.45, z: 1.82 } },
  // a real-height cab (1.8 m roof): the cartoon crew sit a size smaller to keep their caps under it
  ut_haulux: { x: 0.04, y: 0.38, z: 0.92, wheel: 0.42, s: 0.72, ride: { x: 0.04, y: -0.38, z: 0.92 } },
};
/** The driver's seat of a machine someone drives, or null (implements, trailers). */
export function seatOf(id: string): Seat | null { return SEATS[id] ?? null; }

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

/** The machine's footprint seen from above, in its own frame (x forward from its position, y sideways):
 *  the box that covers the whole body — wheels, bonnet, header, mirrors. Used for bumping into it on foot. */
export interface Footprint { back: number; front: number; half: number }
const prints = new Map<string, Footprint>();
export function footprint(id: string): Footprint {
  let f = prints.get(id);
  if (f) return f;
  let back = Infinity, front = -Infinity, half = 0;
  const grow = (x0: number, x1: number, y: number) => { back = Math.min(back, x0); front = Math.max(front, x1); half = Math.max(half, y); };
  for (const p of modelOf(id)) {
    if (p.fine || (p.t === 'box' && p.pipe)) continue;
    if (p.t === 'box') {
      const c = Math.abs(Math.cos(p.yw ?? 0)), s = Math.abs(Math.sin(p.yw ?? 0));
      const hx = (p.l * c + p.w * s) / 2, hy = (p.l * s + p.w * c) / 2;
      grow(p.x - hx, p.x + hx, Math.abs(p.y) + hy);
    } else if (p.t === 'cyl') {
      const ax = p.axis ?? 'y';
      if (ax === 'y') grow(p.x - p.r, p.x + p.r, Math.abs(p.y) + p.w / 2);
      else if (ax === 'x') grow(p.x - p.w / 2, p.x + p.w / 2, Math.abs(p.y) + p.r);
      else grow(p.x - p.r, p.x + p.r, Math.abs(p.y) + p.r);
    } else {
      const b = p.bevel ?? 0;
      for (const q of p.pts) grow(q[0] - b, q[0] + b, Math.abs(p.y) + p.w / 2 + b);
    }
  }
  if (!Number.isFinite(back)) { const L = MACHINES[id]?.length ?? 4; back = -L / 2; front = L / 2; half = 1.2; }
  f = { back, front, half };
  prints.set(id, f);
  return f;
}

/** How far a point is outside a machine's footprint box (negative inside: how deep), and the push-out direction. */
export function outsideFootprint(id: string, pos: { x: number; y: number }, dir: { x: number; y: number }, x: number, y: number): { d: number; nx: number; ny: number } {
  const f = footprint(id), dx = x - pos.x, dy = y - pos.y;
  const u = dx * dir.x + dy * dir.y, v = -dx * dir.y + dy * dir.x;        // along, across
  const cu = Math.max(f.back, Math.min(f.front, u)), cv = Math.max(-f.half, Math.min(f.half, v));
  let ou = u - cu, ov = v - cv, d = Math.hypot(ou, ov);
  if (d < 1e-6) {
    // inside: push out through the nearest side
    const opts: [number, number, number][] = [[f.front - u, 1, 0], [u - f.back, -1, 0], [f.half - v, 0, 1], [v + f.half, 0, -1]];
    opts.sort((a, b) => a[0] - b[0]);
    [ou, ov] = [opts[0][1], opts[0][2]]; d = -opts[0][0];
  } else { ou /= d; ov /= d; }
  return { d, nx: ou * dir.x - ov * dir.y, ny: ou * dir.y + ov * dir.x };
}

/**
 * Which part of the machine each of its prims belongs to, for falling apart in a crash: roof, cab
 * (glass, pillars, seat), bonnet, mudguards (left / right), mirrors (left / right), exhaust, front
 * weights, rear linkage — and 'body' for the chassis that stays put. Wheels (spinning cylinders),
 * tools, reels and pipes get ''. One set of rules for every machine, taking its landmarks from the
 * model itself: the glass box is the cab, the highest parts are the roof, upright rods are exhausts.
 */
export function partsOf(id: string): string[] {
  const ps = modelOf(id), fp = footprint(id);
  const zOf = (p: Prim): [number, number] => p.t === 'box' ? [p.z, p.z + p.h] : p.t === 'cyl'
    ? ((p.axis ?? 'y') === 'z' ? [p.z - p.w / 2, p.z + p.w / 2] : [p.z - p.r, p.z + p.r])
    : [Math.min(...p.pts.map(q => q[1])), Math.max(...p.pts.map(q => q[1]))];
  const xOf = (p: Prim): number => p.t === 'ext' ? (Math.min(...p.pts.map(q => q[0])) + Math.max(...p.pts.map(q => q[0]))) / 2 : p.x;
  let top = 0; for (const p of ps) if (!(p.t === 'cyl' && !p.fixed)) top = Math.max(top, zOf(p)[1]);
  // the cab: the glass, if there is any
  let cab: { x0: number; x1: number; z0: number; z1: number; hw: number } | null = null;
  for (const p of ps) if (p.t === 'box' && p.c === GLASS && !p.tool) {
    const c: { x0: number; x1: number; z0: number; z1: number; hw: number } = cab ?? { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity, hw: 0 };
    c.x0 = Math.min(c.x0, p.x - p.l / 2); c.x1 = Math.max(c.x1, p.x + p.l / 2); c.z0 = Math.min(c.z0, p.z); c.z1 = Math.max(c.z1, p.z + p.h); c.hw = Math.max(c.hw, Math.abs(p.y) + p.w / 2);
    cab = c;
  }
  const roofLine = cab ? cab.z1 - 0.02 : top * 0.86;
  // exhaust stacks: thin upright rods standing well clear
  const stacks = ps.filter(p => p.t === 'cyl' && p.fixed && p.axis === 'z' && p.r < 0.1 && p.w > 0.4 && p.z + p.w / 2 > top * 0.55) as Cyl[];
  const nearStack = (p: Prim) => { const [, z1] = zOf(p); const x = xOf(p), y = p.t === 'ext' ? p.y : p.y; return stacks.some(st => Math.abs(st.x - x) < 0.25 && Math.abs(st.y - y) < 0.25 && z1 > st.z + st.w / 2 - 0.35); };
  const side = (p: Prim) => (p.y >= 0 ? 'L' : 'R');
  return ps.map(p => {
    if ((p.t === 'cyl' && !p.fixed) || p.tool || p.reel || (p.t === 'box' && p.pipe)) return '';
    const [z0, z1] = zOf(p), zc = (z0 + z1) / 2, x = xOf(p), ay = Math.abs(p.y);
    if (p.t === 'box' && p.c === GLASS) return 'cab';
    if (stacks.includes(p as Cyl) || nearStack(p)) return 'exhaust';
    if (p.beacon || zc > roofLine) return 'roof';
    if (cab && ay > cab.hw + 0.1 && zc > cab.z0 && x > cab.x0 - 0.3 && x < cab.x1 + 0.3) return 'mirror' + side(p);
    if (cab && x > cab.x0 - 0.12 && x < cab.x1 + 0.12 && zc > cab.z0 - 0.08 && ay < cab.hw + 0.1) return 'cab';
    if (p.t === 'ext' && ay > 0.3) return 'fender' + side(p);
    if ((p.c === '#D8473A' || p.c === '#F29A2E') && ay > 0.5) return 'fender' + side(p);  // tail lights on the mudguards
    if (x > fp.front - 0.6 && zc < top * 0.3) return 'weights';
    if (x > (cab ? cab.x1 : fp.front * 0.1) && zc > top * 0.24) return 'bonnet';
    if (x < fp.back + 0.7) return 'rear';
    return 'body';
  });
}
