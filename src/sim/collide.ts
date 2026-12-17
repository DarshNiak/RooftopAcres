// Simple collisions for hand driving (§1a.2): trees, buildings, fences, water,
// other machines and the valley edge. Soft stops only, never damage.
// Pure data → identical on every peer (no trig, no randomness).
import { BRIDGES, MAP_SIZE, PONDS, inRiver } from '../data/map';
import { BUILDINGS, FENCES, generateTrees } from '../data/scenery';
import { MACHINES } from '../data/machines';
import { contactNormal } from './physics';
import type { GameState, Vec, Vehicle } from './state';

type Shape =
  | { k: 'c'; x: number; y: number; r: number }
  | { k: 'r'; x0: number; y0: number; x1: number; y1: number }
  | { k: 's'; ax: number; ay: number; bx: number; by: number; r: number };

const G = 16;
const GN = Math.ceil(MAP_SIZE / G);
let grid: Shape[][] | null = null;

function add(sh: Shape, x0: number, y0: number, x1: number, y1: number) {
  const c0 = Math.max(0, Math.floor(x0 / G)), c1 = Math.min(GN - 1, Math.floor(x1 / G));
  const r0 = Math.max(0, Math.floor(y0 / G)), r1 = Math.min(GN - 1, Math.floor(y1 / G));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) grid![r * GN + c].push(sh);
}

function build() {
  grid = Array.from({ length: GN * GN }, () => []);
  for (const t of generateTrees()) {
    const r = 0.45 * t.size + 0.15;
    add({ k: 'c', x: t.x, y: t.y, r }, t.x - r, t.y - r, t.x + r, t.y + r);
  }
  for (const b of BUILDINGS) {
    if (b.h < 1) continue; // flat pads (washing bay) can be driven over
    const { x, y, w, h } = b.rect;
    add({ k: 'r', x0: x, y0: y, x1: x + w, y1: y + h }, x, y, x + w, y + h);
  }
  for (const [ax, ay, bx, by] of FENCES) {
    add({ k: 's', ax, ay, bx, by, r: 0.15 }, Math.min(ax, bx) - 1, Math.min(ay, by) - 1, Math.max(ax, bx) + 1, Math.max(ay, by) + 1);
  }
}

function hitShape(sh: Shape, x: number, y: number, r: number): boolean {
  if (sh.k === 'c') { const dx = x - sh.x, dy = y - sh.y, rr = r + sh.r; return dx * dx + dy * dy < rr * rr; }
  if (sh.k === 'r') {
    const cx = x < sh.x0 ? sh.x0 : x > sh.x1 ? sh.x1 : x, cy = y < sh.y0 ? sh.y0 : y > sh.y1 ? sh.y1 : y;
    const dx = x - cx, dy = y - cy;
    return dx * dx + dy * dy < r * r;
  }
  const sx = sh.bx - sh.ax, sy = sh.by - sh.ay, l2 = sx * sx + sy * sy;
  let t = l2 > 0 ? ((x - sh.ax) * sx + (y - sh.ay) * sy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = sh.ax + sx * t - x, dy = sh.ay + sy * t - y, rr = r + sh.r;
  return dx * dx + dy * dy < rr * rr;
}

function onBridge(x: number, y: number): boolean {
  return BRIDGES.some(b => x >= b.x - 0.5 && x <= b.x + b.w + 0.5 && y >= b.y - 0.5 && y <= b.y + b.h + 0.5);
}

/** Is a circle at (x, y) blocked by scenery or water? */
export function sceneryHit(x: number, y: number, r: number): boolean {
  if (x < 4 || y < 4 || x > MAP_SIZE - 4 || y > MAP_SIZE - 4) return true;
  if (inRiver(x, y, r - 3) && !onBridge(x, y)) return true;
  for (const p of PONDS) {
    const dx = (x - p.x) / (p.rx + r * 0.5), dy = (y - p.y) / (p.ry + r * 0.5);
    if (dx * dx + dy * dy < 1) return true;
  }
  if (!grid) build();
  const c = Math.floor(x / G), rr = Math.floor(y / G);
  for (let j = rr - 1; j <= rr + 1; j++) for (let i = c - 1; i <= c + 1; i++) {
    if (i < 0 || j < 0 || i >= GN || j >= GN) continue;
    for (const sh of grid![j * GN + i]) if (hitShape(sh, x, y, r)) return true;
  }
  return false;
}

/** Circles covering a machine's footprint (centre line, radius ≈ half its width). */
export function bodyCircles(model: string, pos: Vec, dir: Vec): { x: number; y: number; r: number }[] {
  const def = MACHINES[model];
  const r = def.kind === 'harvester' ? 1.7 : def.kind === 'tractor' ? 1.25 : def.kind === 'utility' ? 1.4 : def.kind === 'pickup' ? 0.95 : 1.2;
  const half = Math.max(0, def.length / 2 - r);
  const n = half > 0.3 ? 3 : 1;
  const out: { x: number; y: number; r: number }[] = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : -half + (2 * half * i) / (n - 1);
    out.push({ x: pos.x + dir.x * t, y: pos.y + dir.y * t, r });
  }
  return out;
}

/** Would a machine standing at pos/dir hit anything? Ignores itself and its own implement. */
export function machineHit(s: GameState, v: Vehicle, pos: Vec, dir: Vec): boolean {
  const me = bodyCircles(v.model, pos, dir);
  for (const c of me) if (sceneryHit(c.x, c.y, c.r)) return true;
  for (const o of s.vehicles) {
    if (o.id === v.id || o.id === v.implement || o.attachedTo === v.id) continue;
    const dx = o.pos.x - pos.x, dy = o.pos.y - pos.y;
    if (dx * dx + dy * dy > 400) continue;
    for (const oc of bodyCircles(o.model, o.pos, o.dir)) for (const c of me) {
      const ex = oc.x - c.x, ey = oc.y - c.y, rr = oc.r + c.r - 0.2;
      if (ex * ex + ey * ey < rr * rr) return true;
    }
  }
  return false;
}

/**
 * Which way to push a machine whose body at (pos, dir) overlaps something: a unit normal
 * pointing away from what it hit (scenery, water or another machine), or null if clear.
 */
export function machineContact(s: GameState, v: Vehicle, pos: Vec, dir: Vec, motion: Vec): Vec | null {
  const me = bodyCircles(v.model, pos, dir);
  const others = s.vehicles.filter(o => o.id !== v.id && o.id !== v.implement && o.attachedTo !== v.id
    && (o.pos.x - pos.x) * (o.pos.x - pos.x) + (o.pos.y - pos.y) * (o.pos.y - pos.y) < 400)
    .flatMap(o => bodyCircles(o.model, o.pos, o.dir));
  const blocked = (x: number, y: number) => {
    if (sceneryHit(x, y, 0.2)) return true;
    for (const oc of others) { const ex = oc.x - x, ey = oc.y - y; if (ex * ex + ey * ey < oc.r * oc.r) return true; }
    return false;
  };
  let nx = 0, ny = 0, any = false;
  for (const c of me) {
    let hit = sceneryHit(c.x, c.y, c.r);
    if (!hit) for (const oc of others) { const ex = oc.x - c.x, ey = oc.y - c.y, rr = oc.r + c.r - 0.2; if (ex * ex + ey * ey < rr * rr) { hit = true; break; } }
    if (!hit) continue;
    any = true;
    const n = contactNormal(c.x, c.y, c.r + 0.3, blocked);
    if (n) { nx += n.x; ny += n.y; }
  }
  if (!any) return null;
  const l = Math.sqrt(nx * nx + ny * ny);
  if (l > 1e-9) return { x: nx / l, y: ny / l };
  const ml = Math.sqrt(motion.x * motion.x + motion.y * motion.y);
  return ml > 1e-9 ? { x: -motion.x / ml, y: -motion.y / ml } : { x: -dir.x, y: -dir.y };
}
