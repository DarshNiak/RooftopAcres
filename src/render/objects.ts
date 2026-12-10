// World objects for M0: seeded trees, and simple iso "box" buildings for the
// farmyard, co-op, mill, town and windmill. (Full box-model sprites come in M2.)
import { FIELDS, MAP_SEED, MAP_SIZE, PASTURES, PONDS, POIS, TILE, WINDMILL, inRect, inRiver, onRoad, type Rect } from '../data/map';
import { hash2 } from '../sim/rng';
import type { Camera } from './camera';
import { shade } from './palette';

// ------------------------------------------------------------------ trees
export interface Tree { x: number; y: number; type: number; size: number }

export function generateTrees(): Tree[] {
  const trees: Tree[] = [];
  const blocked: Rect[] = [
    ...FIELDS.map(f => f.rect), ...POIS.map(p => p.rect), ...PASTURES.map(p => p.rect),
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

const TREE_COLS = [
  { leaf: '#5FA84A', trunk: '#7A5233', h: 8 }, // oak
  { leaf: '#3F8A4A', trunk: '#6B4329', h: 10 }, // pine
  { leaf: '#8CC85E', trunk: '#E8E0D0', h: 9 }, // birch
  { leaf: '#6DB34B', trunk: '#7A5233', h: 6 }, // fruit tree
];

const spriteCache = new Map<string, HTMLCanvasElement>();
/** Pre-rendered tree sprite for type / size-variant at pixel density `pk` (device px per metre). */
function treeSprite(type: number, variant: number, pk: number): HTMLCanvasElement {
  const key = `${type}|${variant}|${pk}`;
  let cv = spriteCache.get(key);
  if (cv) return cv;
  const T = TREE_COLS[type];
  const sz = 0.8 + variant * 0.15;
  const hM = T.h * sz; // height in metres
  const wPx = Math.ceil(7 * sz * pk * 1.4), hPx = Math.ceil((hM + 3) * pk);
  cv = document.createElement('canvas');
  cv.width = wPx; cv.height = hPx;
  const g = cv.getContext('2d')!;
  const cx = wPx / 2, base = hPx - 1.2 * pk;
  const out = shade(T.leaf, -0.35);
  // blob shadow
  g.fillStyle = 'rgba(30,50,20,0.28)';
  g.beginPath(); g.ellipse(cx + 0.6 * pk, base, 2.8 * sz * pk, 1.3 * sz * pk, 0, 0, Math.PI * 2); g.fill();
  // trunk
  g.fillStyle = T.trunk; g.strokeStyle = shade(T.trunk, -0.35); g.lineWidth = Math.max(1, pk * 0.12);
  const tw = 0.7 * sz * pk, th = hM * 0.45 * pk;
  g.fillRect(cx - tw / 2, base - th, tw, th); g.strokeRect(cx - tw / 2, base - th, tw, th);
  const blob = (x: number, y: number, r: number, col: string) => {
    g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  };
  g.lineWidth = Math.max(1, pk * 0.18);
  if (type === 1) {
    // pine: stacked triangles
    for (let i = 0; i < 3; i++) {
      const w = (2.8 - i * 0.7) * sz * pk, y0 = base - hM * (0.25 + i * 0.22) * pk, y1 = y0 - hM * 0.42 * pk;
      g.fillStyle = i === 0 ? shade(T.leaf, -0.1) : T.leaf;
      g.beginPath(); g.moveTo(cx - w, y0); g.lineTo(cx + w, y0); g.lineTo(cx, y1); g.closePath();
      g.fill(); g.strokeStyle = out; g.stroke();
      g.fillStyle = shade(T.leaf, 0.2);
      g.beginPath(); g.moveTo(cx - w * 0.6, y0 - 2); g.lineTo(cx - w * 0.1, y0 - 2); g.lineTo(cx - w * 0.1, y1 + (y0 - y1) * 0.3); g.closePath(); g.fill();
    }
  } else {
    const r = (type === 3 ? 2.3 : type === 2 ? 2.0 : 2.7) * sz * pk;
    const top = base - hM * pk + r;
    // outline pass
    g.fillStyle = out;
    for (const [dx, dy, rr] of [[0, 0, 1], [-0.6, 0.45, 0.8], [0.6, 0.45, 0.8]]) {
      g.beginPath(); g.arc(cx + dx * r, top + dy * r, rr * r + g.lineWidth, 0, Math.PI * 2); g.fill();
    }
    blob(cx - 0.6 * r, top + 0.45 * r, 0.8 * r, shade(T.leaf, -0.15));
    blob(cx + 0.6 * r, top + 0.45 * r, 0.8 * r, shade(T.leaf, -0.08));
    blob(cx, top, r, T.leaf);
    blob(cx - 0.3 * r, top - 0.3 * r, 0.5 * r, shade(T.leaf, 0.18));
    if (type === 3) for (let i = 0; i < 6; i++) {
      blob(cx + (hash2(i, 1, type) - 0.5) * 1.6 * r, top + (hash2(i, 2, type) - 0.3) * 1.2 * r, Math.max(1, 0.18 * pk), '#E0464E');
    }
  }
  spriteCache.set(key, cv);
  return cv;
}
/** Quantise device px per metre so sprites are cached in a few sizes. */
export function quantPk(pk: number): number {
  const steps = [2, 3, 4, 6, 8, 10, 13, 16, 20, 26, 32];
  for (const s of steps) if (pk <= s * 1.12) return s;
  return 40;
}
export function drawTree(ctx: CanvasRenderingContext2D, cam: Camera, t: Tree, pk: number, dpr: number) {
  const q = quantPk(pk);
  const variant = Math.min(3, Math.floor((t.size - 0.8) / 0.12));
  const cv = treeSprite(t.type, variant, q);
  const [sx, sy] = cam.toScreen(t.x, t.y);
  const scale = pk / q / dpr; // sprite device px → CSS px at current zoom
  const w = cv.width * scale, h = cv.height * scale;
  ctx.drawImage(cv, sx - w / 2, sy - h + 1.2 * pk / dpr, w, h);
}

// ------------------------------------------------------------------ buildings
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

/** Paint a box (optionally with gable roof / silo / windmill) in iso. */
export function drawBuilding(ctx: CanvasRenderingContext2D, cam: Camera, b: Building) {
  const r = cam.rotRect(b.rect);
  const P = (rx: number, ry: number, z: number) => cam.isoR(rx, ry, z);
  const x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  const k = cam.k;
  const lw = Math.max(1, k * 0.12);
  ctx.lineJoin = 'round';
  const poly = (pts: [number, number][], fill: string) => {
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    ctx.strokeStyle = shade(fill, -0.38); ctx.lineWidth = lw; ctx.stroke();
  };
  // blob shadow (soft, offset toward the sun's opposite side)
  if (b.h >= 2) {
    const [scx, scy] = P((x0 + x1) / 2 + 1, (y0 + y1) / 2 + 1, 0);
    ctx.fillStyle = 'rgba(30,40,20,0.2)';
    ctx.beginPath(); ctx.ellipse(scx, scy, (r.w + r.h) * 0.55 * k, (r.w + r.h) * 0.27 * k, 0, 0, Math.PI * 2); ctx.fill();
  }

  if (b.kind === 'silo' || b.kind === 'wheel') {
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rad = r.w / 2;
    const [bx, by] = P(cx, cy, 0), [, ty] = P(cx, cy, b.h);
    const ex = rad * k * 1.414, ey = ex / 2;
    if (b.kind === 'wheel') {
      ctx.strokeStyle = shade(b.wall, -0.4); ctx.lineWidth = lw * 2;
      ctx.beginPath(); ctx.ellipse(bx, by - b.h * k / 2, ex * 0.4, b.h * k / 2, 0, 0, Math.PI * 2); ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath(); ctx.moveTo(bx, by - b.h * k / 2);
        ctx.lineTo(bx + Math.cos(a) * ex * 0.4, by - b.h * k / 2 + Math.sin(a) * b.h * k / 2); ctx.stroke();
      }
      return;
    }
    const body = ctx.createLinearGradient(bx - ex, 0, bx + ex, 0);
    body.addColorStop(0, shade(b.wall, 0.15)); body.addColorStop(0.45, b.wall); body.addColorStop(1, shade(b.wall, -0.25));
    ctx.fillStyle = body;
    ctx.beginPath(); ctx.moveTo(bx - ex, ty); ctx.lineTo(bx - ex, by);
    ctx.ellipse(bx, by, ex, ey, 0, Math.PI, 0, true); ctx.lineTo(bx + ex, ty); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = shade(b.wall, -0.4); ctx.lineWidth = lw; ctx.stroke();
    // rings
    ctx.strokeStyle = shade(b.wall, -0.15); ctx.lineWidth = lw * 0.7;
    for (let z = 3; z < b.h; z += 3) { ctx.beginPath(); ctx.ellipse(bx, by - z * k, ex, ey, 0, 0, Math.PI); ctx.stroke(); }
    // dome
    ctx.fillStyle = b.roof ?? b.wall;
    ctx.beginPath(); ctx.ellipse(bx, ty, ex, ey, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(bx, ty, ex, (b.roofH ?? 2) * k, 0, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = shade(b.roof ?? b.wall, -0.4); ctx.lineWidth = lw; ctx.stroke();
    return;
  }

  const h = b.h;
  if (b.kind === 'tent') {
    // fair tent: low walls + pointed roof
    poly([P(x0, y1, 0), P(x1, y1, 0), P(x1, y1, h), P(x0, y1, h)], b.wall);
    poly([P(x1, y0, 0), P(x1, y1, 0), P(x1, y1, h), P(x1, y0, h)], shade(b.wall, -0.15));
    const apex = P((x0 + x1) / 2, (y0 + y1) / 2, h + (b.roofH ?? 6));
    poly([P(x0, y1, h), P(x1, y1, h), apex], b.roof!);
    poly([P(x1, y0, h), P(x1, y1, h), apex], shade(b.roof!, -0.12));
    // stripes
    ctx.strokeStyle = b.wall; ctx.lineWidth = lw * 2;
    for (let i = 1; i < 4; i++) {
      const p = P(x0 + (x1 - x0) * i / 4, y1, h);
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(apex[0], apex[1]); ctx.stroke();
    }
    return;
  }
  // walls: south (ry = y1) and east (rx = x1) faces are visible
  poly([P(x0, y1, 0), P(x1, y1, 0), P(x1, y1, h), P(x0, y1, h)], b.wall);
  poly([P(x1, y0, 0), P(x1, y1, 0), P(x1, y1, h), P(x1, y0, h)], shade(b.wall, -0.18));
  // windows / door on the long visible face
  if (h >= 3 && b.kind !== 'windmill') {
    const n = Math.max(1, Math.floor(r.w / 6));
    for (let i = 0; i < n; i++) {
      const wx = x0 + (i + 0.5) * r.w / n;
      const isDoor = i === Math.floor(n / 2);
      const z0 = isDoor ? 0 : h * 0.45, z1 = isDoor ? Math.min(h - 0.6, 2.6) : h * 0.45 + 1.2;
      poly([P(wx - 0.8, y1, z0), P(wx + 0.8, y1, z0), P(wx + 0.8, y1, z1), P(wx - 0.8, y1, z1)], isDoor ? '#6B4329' : '#8FD0F2');
    }
  }
  if (b.kind === 'windmill') {
    poly([P(x0, y0, h), P(x1, y0, h), P(x1, y1, h), P(x0, y1, h)], shade(b.wall, 0.1));
    const apex = P((x0 + x1) / 2, (y0 + y1) / 2, h + (b.roofH ?? 4));
    poly([P(x0, y1, h), P(x1, y1, h), apex], b.roof!);
    poly([P(x1, y0, h), P(x1, y1, h), apex], shade(b.roof!, -0.15));
    // sails
    const hub = P(x1 + 0.5, y1 + 0.5, h - 1);
    ctx.strokeStyle = '#6B4329'; ctx.lineWidth = lw * 1.5;
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + 0.4, L = 9 * k;
      ctx.beginPath(); ctx.moveTo(hub[0], hub[1]); ctx.lineTo(hub[0] + Math.cos(a) * L, hub[1] + Math.sin(a) * L); ctx.stroke();
      ctx.save(); ctx.translate(hub[0], hub[1]); ctx.rotate(a);
      ctx.fillStyle = 'rgba(255,247,230,0.9)'; ctx.fillRect(2.5 * k, 0, 6 * k, 1.8 * k); ctx.strokeRect(2.5 * k, 0, 6 * k, 1.8 * k);
      ctx.restore();
    }
    return;
  }
  // roof
  const rh = b.roofH ?? 0;
  if (!b.roof) { poly([P(x0, y0, h), P(x1, y0, h), P(x1, y1, h), P(x0, y1, h)], shade(b.wall, 0.12)); return; }
  if (rh <= 0.01) { poly([P(x0, y0, h), P(x1, y0, h), P(x1, y1, h), P(x0, y1, h)], b.roof); return; }
  const eave = 0.6;
  if (r.w >= r.h) {
    // ridge along rx
    const my = (y0 + y1) / 2;
    poly([P(x0 - eave, y0 - eave, h), P(x1 + eave, y0 - eave, h), P(x1 + eave, my, h + rh), P(x0 - eave, my, h + rh)], shade(b.roof, -0.22));
    poly([P(x0 - eave, my, h + rh), P(x1 + eave, my, h + rh), P(x1 + eave, y1 + eave, h), P(x0 - eave, y1 + eave, h)], b.roof);
    poly([P(x1, y0, h), P(x1, y1, h), P(x1, my, h + rh)], shade(b.wall, -0.18));
  } else {
    const mx = (x0 + x1) / 2;
    poly([P(x0 - eave, y0 - eave, h), P(mx, y0 - eave, h + rh), P(mx, y1 + eave, h + rh), P(x0 - eave, y1 + eave, h)], shade(b.roof, -0.22));
    poly([P(mx, y0 - eave, h + rh), P(x1 + eave, y0 - eave, h), P(x1 + eave, y1 + eave, h), P(mx, y1 + eave, h + rh)], shade(b.roof, -0.08));
    poly([P(x0, y1, h), P(x1, y1, h), P(mx, y1, h + rh)], b.wall);
  }
}
