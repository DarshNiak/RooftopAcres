// Procedural "box models" (§22.4): vehicles and implements as lists of boxes
// and cylinders in a local frame (x forward, y left, z up, metres), projected
// to iso every frame with face shading and soft outlines.
import type { Camera } from './camera';
import { shade } from './palette';

type Box = { t: 'box'; x: number; y: number; z: number; l: number; w: number; h: number; c: string; tool?: boolean };
type Cyl = { t: 'cyl'; x: number; y: number; z: number; r: number; w: number; c: string; tool?: boolean };
type Prim = Box | Cyl;

const box = (x: number, y: number, z: number, l: number, w: number, h: number, c: string, tool = false): Box => ({ t: 'box', x, y, z, l, w, h, c, tool });
const cyl = (x: number, y: number, z: number, r: number, w: number, c: string, tool = false): Cyl => ({ t: 'cyl', x, y, z, r, w, c, tool });

const TYRE = '#2E2A27', RIM = '#D8C9A8', STEEL = '#C3C8CC', DARK = '#4A4540', GLASS = '#A9D3E6';

function tractor(body: string, rim: string, len: number, scale = 1): Prim[] {
  const s = scale, L = len;
  return [
    // wheels (rear big, front small)
    cyl(-L * 0.26, 0.95 * s, 0.78 * s, 0.78 * s, 0.46 * s, TYRE), cyl(-L * 0.26, -0.95 * s, 0.78 * s, 0.78 * s, 0.46 * s, TYRE),
    cyl(-L * 0.26, 1.19 * s, 0.78 * s, 0.4 * s, 0.04, rim), cyl(-L * 0.26, -1.19 * s, 0.78 * s, 0.4 * s, 0.04, rim),
    cyl(L * 0.32, 0.78 * s, 0.44 * s, 0.44 * s, 0.32 * s, TYRE), cyl(L * 0.32, -0.78 * s, 0.44 * s, 0.44 * s, 0.32 * s, TYRE),
    cyl(L * 0.32, 0.95 * s, 0.44 * s, 0.22 * s, 0.04, rim), cyl(L * 0.32, -0.95 * s, 0.44 * s, 0.22 * s, 0.04, rim),
    // chassis + hood + grille
    box(L * 0.1, 0, 0.45 * s, L * 0.75, 0.62 * s, 0.35 * s, DARK),
    box(L * 0.2, 0, 0.75 * s, L * 0.5, 0.82 * s, 0.62 * s, body),
    box(L * 0.46, 0, 0.78 * s, 0.06, 0.7 * s, 0.52 * s, DARK),
    // fenders
    box(-L * 0.26, 0.95 * s, 1.5 * s, 1.5 * s, 0.5 * s, 0.1 * s, body), box(-L * 0.26, -0.95 * s, 1.5 * s, 1.5 * s, 0.5 * s, 0.1 * s, body),
    // cab: lower body, glass, roof
    box(-L * 0.2, 0, 0.75 * s, 1.25 * s, 1.25 * s, 0.6 * s, body),
    box(-L * 0.2, 0, 1.35 * s, 1.15 * s, 1.15 * s, 0.95 * s, GLASS),
    box(-L * 0.2, 0, 2.3 * s, 1.35 * s, 1.35 * s, 0.14 * s, body),
    // exhaust
    box(L * 0.32, 0.25 * s, 1.37 * s, 0.12, 0.12, 0.9 * s, DARK),
  ];
}

/** Self-propelled combine: header in front (lowers when working), cab, grain tank, unloading pipe on the left. */
function harvester(body: string, trim: string, header: number, len: number): Prim[] {
  const L = len, hw = header;
  return [
    // big front drive wheels, small rear steering wheels
    cyl(L * 0.18, 1.35, 0.95, 0.95, 0.6, TYRE), cyl(L * 0.18, -1.35, 0.95, 0.95, 0.6, TYRE),
    cyl(L * 0.18, 1.66, 0.95, 0.45, 0.04, RIM), cyl(L * 0.18, -1.66, 0.95, 0.45, 0.04, RIM),
    cyl(-L * 0.34, 1.15, 0.55, 0.55, 0.4, TYRE), cyl(-L * 0.34, -1.15, 0.55, 0.55, 0.4, TYRE),
    // body + engine deck + grain tank
    box(-L * 0.05, 0, 0.9, L * 0.78, 2.2, 1.9, body),
    box(-L * 0.32, 0, 2.8, L * 0.22, 1.9, 0.5, trim),
    box(-L * 0.04, 0, 2.8, L * 0.38, 2.1, 0.9, body),
    box(-L * 0.04, 0, 3.7, L * 0.4, 2.2, 0.1, trim),
    // cab
    box(L * 0.3, 0, 2.8, 1.4, 1.5, 1.2, GLASS),
    box(L * 0.3, 0, 4.0, 1.6, 1.7, 0.14, body),
    // feeder house + header (tool: drops when lowered)
    box(L * 0.46, 0, 0.6, 1.2, 1.3, 0.8, DARK),
    box(L * 0.5 + 0.7, 0, 0.35, 1.3, hw, 0.55, trim, true),
    box(L * 0.5 + 1.25, 0, 0.3, 0.2, hw, 0.18, STEEL, true),
    box(L * 0.5 + 0.55, 0, 0.95, 0.9, hw * 0.98, 0.12, body, true),
    // unloading pipe folded along the left side
    box(-L * 0.05, 1.2, 3.1, L * 0.6, 0.28, 0.28, DARK),
  ];
}

const MODELS: Record<string, Prim[]> = {
  h_small: harvester('#4F9A3C', '#F2D640', 4, 6.4),
  h_mid: harvester('#C8463A', '#E8E0D0', 7, 7.4),
  h_big: harvester('#3E7FB8', '#E8E0D0', 10, 8.4),
  // Bill's Harvest Co.: orange with a cream stripe
  h_contract: [...harvester('#E07B2A', '#F3E6C8', 6, 7.4), box(-0.4, 0, 2.05, 5.0, 2.24, 0.25, '#F3E6C8')],
  // Valley Freight: blue cab, white box with a green stripe
  npc_truck: [
    cyl(2.3, 1.05, 0.5, 0.5, 0.35, TYRE), cyl(2.3, -1.05, 0.5, 0.5, 0.35, TYRE),
    cyl(-1.6, 1.05, 0.5, 0.5, 0.35, TYRE), cyl(-1.6, -1.05, 0.5, 0.5, 0.35, TYRE),
    cyl(-2.7, 1.05, 0.5, 0.5, 0.35, TYRE), cyl(-2.7, -1.05, 0.5, 0.5, 0.35, TYRE),
    box(0, 0, 0.55, 7.2, 1.9, 0.3, DARK),
    box(2.75, 0, 0.85, 1.7, 2.2, 1.3, '#3E7FB8'),
    box(2.95, 0, 2.15, 1.2, 2.1, 0.75, GLASS),
    box(2.75, 0, 2.9, 1.75, 2.25, 0.15, '#3E7FB8'),
    box(-1.0, 0, 0.85, 4.8, 2.4, 2.4, '#F5F1E6'),
    box(-1.0, 0, 1.6, 4.82, 2.42, 0.35, '#5BAA45'),
  ],
  t_rusty: [
    ...tractor('#B8473A', '#D8C9A8', 3.8),
    // rust patches on the hood
    box(0.45, 0.42, 0.95, 0.5, 0.02, 0.25, '#8E4A2C'), box(1.0, -0.42, 1.1, 0.35, 0.02, 0.2, '#8E4A2C'),
  ],
  t_small: tractor('#4F9A3C', '#F2D640', 4.0),
  t_mid: tractor('#C8463A', '#E8E0D0', 4.6, 1.12),
  t_big: tractor('#3E7FB8', '#E8E0D0', 5.2, 1.25),
  t_huge: tractor('#E8B931', '#3E3A36', 6.6, 1.5),
  p_small: [
    box(0, 0, 0.55, 2.6, 0.22, 0.2, '#B8473A'),
    box(1.2, 0, 0.45, 0.3, 1.4, 0.25, '#B8473A'),
    box(0.7, 0.9, 0.0, 0.7, 0.32, 0.5, STEEL, true), box(0, 0, 0.0, 0.7, 0.32, 0.5, STEEL, true), box(-0.7, -0.9, 0.0, 0.7, 0.32, 0.5, STEEL, true),
    cyl(-1.0, 1.2, 0.3, 0.3, 0.18, TYRE),
  ],
  s_small: [
    box(0.9, 0, 0.35, 0.3, 1.0, 0.2, DARK),
    box(0, 0, 0.15, 0.5, 3.0, 0.25, DARK, true),
    box(-0.1, 0, 0.55, 1.1, 2.8, 0.85, '#E8B931'),
    box(-0.1, 0, 1.4, 1.15, 2.85, 0.1, '#C99A1E'),
    cyl(-0.8, 1.3, 0.35, 0.35, 0.2, TYRE), cyl(-0.8, -1.3, 0.35, 0.35, 0.2, TYRE),
  ],
  tr_small: [
    box(1.9, 0, 0.55, 0.9, 0.2, 0.15, DARK),
    box(-0.3, 0, 0.75, 3.8, 2.0, 0.15, '#3E7A2F'),
    box(-0.3, 1.0, 0.9, 3.8, 0.08, 0.8, '#5BAA45'), box(-0.3, -1.0, 0.9, 3.8, 0.08, 0.8, '#5BAA45'),
    box(1.6, 0, 0.9, 0.08, 2.0, 0.8, '#5BAA45'), box(-2.2, 0, 0.9, 0.08, 2.0, 0.8, '#4E9A3C'),
    cyl(-0.4, 1.05, 0.5, 0.5, 0.3, TYRE), cyl(-0.4, -1.05, 0.5, 0.5, 0.3, TYRE),
  ],
};

interface Face { pts: [number, number][]; depth: number; fill: string; stroke: string }

/** Draw a model at world pos facing dir. `lowered` drops tool parts into the soil. */
export function drawModel(ctx: CanvasRenderingContext2D, cam: Camera, model: string, pos: { x: number; y: number }, dir: { x: number; y: number }, opts: { lowered?: boolean; ghost?: boolean } = {}) {
  const prims = MODELS[model] ?? MODELS.tr_small;
  const fx = dir.x, fy = dir.y, lx = -dir.y, ly = dir.x; // forward and left (y-down world)
  const W = (x: number, y: number) => ({ x: pos.x + fx * x + lx * y, y: pos.y + fy * x + ly * y });
  // view vector in world space: the direction "toward the viewer" along the ground
  const [o0x, o0y] = cam.rotPt(0, 0);
  const vis = (nx: number, ny: number) => { const [rx, ry] = cam.rotPt(nx, ny); return (rx - o0x) + (ry - o0y); };
  const depthOf = (wx: number, wy: number, z: number) => cam.depth(wx, wy) + z * 0.6;
  const faces: Face[] = [];
  const k = cam.k;

  // blob shadow
  const [sx, sy] = cam.toScreen(pos.x + 0.5, pos.y + 0.5);
  ctx.fillStyle = 'rgba(30,40,20,0.22)';
  ctx.beginPath(); ctx.ellipse(sx, sy, 2.6 * k, 1.3 * k, 0, 0, Math.PI * 2); ctx.fill();

  for (const p of prims) {
    const dz = opts.lowered && p.tool ? -0.3 : 0;
    if (p.t === 'box') {
      const hx = p.l / 2, hy = p.w / 2, z0 = p.z + dz, z1 = p.z + dz + p.h;
      const c = [W(p.x - hx, p.y - hy), W(p.x + hx, p.y - hy), W(p.x + hx, p.y + hy), W(p.x - hx, p.y + hy)];
      const S = (i: number, z: number) => cam.toScreen(c[i].x, c[i].y, z);
      const cxw = W(p.x, p.y);
      const sides: [number, number, number, number][] = [[1, 2, fx, fy], [3, 0, -fx, -fy], [2, 3, lx, ly], [0, 1, -lx, -ly]];
      for (const [a, b, nx, ny] of sides) {
        const v = vis(nx, ny);
        if (v <= 0.001) continue;
        const fill = v > 0.9 ? p.c : shade(p.c, -0.18);
        const mx = (c[a].x + c[b].x) / 2, my = (c[a].y + c[b].y) / 2;
        faces.push({ pts: [S(a, z0), S(b, z0), S(b, z1), S(a, z1)], depth: depthOf(mx, my, (z0 + z1) / 2), fill, stroke: shade(p.c, -0.4) });
      }
      faces.push({ pts: [S(0, z1), S(1, z1), S(2, z1), S(3, z1)], depth: depthOf(cxw.x, cxw.y, z1 + 0.01), fill: shade(p.c, 0.14), stroke: shade(p.c, -0.4) });
    } else {
      // cylinder with its axis along local y (wheels)
      const N = 12, hy = p.w / 2, z = p.z + dz;
      const ring = (side: number) => Array.from({ length: N }, (_, i) => {
        const a = (i / N) * Math.PI * 2;
        const q = W(p.x + Math.cos(a) * p.r, p.y + side * hy);
        return { x: q.x, y: q.y, z: z + Math.sin(a) * p.r };
      });
      const r1 = ring(1), r0 = ring(-1);
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N, a = ((i + 0.5) / N) * Math.PI * 2;
        const nx = fx * Math.cos(a), ny = fy * Math.cos(a);
        if (vis(nx, ny) < -0.05 && Math.sin(a) < 0.3) continue;
        const q = [r0[i], r0[j], r1[j], r1[i]];
        const mx = (r0[i].x + r1[j].x) / 2, my = (r0[i].y + r1[j].y) / 2, mz = (r0[i].z + r1[j].z) / 2;
        faces.push({ pts: q.map(v => cam.toScreen(v.x, v.y, v.z)), depth: depthOf(mx, my, mz) - 0.05, fill: shade(p.c, Math.sin(a) * 0.15), stroke: shade(p.c, -0.35) });
      }
      const capSide = vis(lx, ly) > 0 ? 1 : -1, cap = capSide > 0 ? r1 : r0;
      const cc = W(p.x, p.y + capSide * hy);
      faces.push({ pts: cap.map(v => cam.toScreen(v.x, v.y, v.z)), depth: depthOf(cc.x, cc.y, z) + 0.02, fill: shade(p.c, 0.06), stroke: shade(p.c, -0.4) });
    }
  }
  faces.sort((a, b) => a.depth - b.depth);
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(0.8, k * 0.08);
  if (opts.ghost) ctx.globalAlpha = 0.6;
  for (const f of faces) {
    ctx.beginPath();
    ctx.moveTo(f.pts[0][0], f.pts[0][1]);
    for (let i = 1; i < f.pts.length; i++) ctx.lineTo(f.pts[i][0], f.pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = f.fill; ctx.fill();
    ctx.strokeStyle = f.stroke; ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
