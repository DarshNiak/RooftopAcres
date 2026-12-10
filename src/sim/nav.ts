// Navigation (§7.3): road graph (nodes every ≤16 m along road polylines),
// Dijkstra routing, off-road straight links that never cross the river.
import { BRIDGES, ROADS, inRiver, type Rect } from '../data/map';
import type { PathPt, Vec } from './state';

const sq = (v: number) => v * v;

interface Node { x: number; y: number; edges: { to: number; cost: number }[] }

const ROAD_COST = 0.6, OFF_COST = 1.0;
const nodes: Node[] = [];

function addNode(x: number, y: number): number {
  for (let i = 0; i < nodes.length; i++) if (Math.abs(nodes[i].x - x) < 0.01 && Math.abs(nodes[i].y - y) < 0.01) return i;
  nodes.push({ x, y, edges: [] });
  return nodes.length - 1;
}
function link(a: number, b: number, mul: number) {
  if (a === b) return;
  const d = Math.sqrt(sq(nodes[a].x - nodes[b].x) + sq(nodes[a].y - nodes[b].y)) * mul;
  if (!nodes[a].edges.some(e => e.to === b)) nodes[a].edges.push({ to: b, cost: d });
  if (!nodes[b].edges.some(e => e.to === a)) nodes[b].edges.push({ to: a, cost: d });
}
function onBridge(x: number, y: number) {
  return BRIDGES.some(b => x >= b.x - 1 && x <= b.x + b.w + 1 && y >= b.y - 1 && y <= b.y + b.h + 1);
}
/** True if a straight off-road segment would cross water (bridges excepted). */
export function crossesWater(a: Vec, b: Vec): boolean {
  const d = Math.sqrt(sq(b.x - a.x) + sq(b.y - a.y));
  const n = Math.max(1, Math.ceil(d / 3));
  for (let i = 0; i <= n; i++) {
    const x = a.x + (b.x - a.x) * i / n, y = a.y + (b.y - a.y) * i / n;
    if (inRiver(x, y, 1) && !onBridge(x, y)) return true;
  }
  return false;
}

// ---- build the graph once (pure data → identical everywhere)
for (const r of ROADS) {
  let prev = -1;
  for (let i = 0; i < r.pts.length - 1; i++) {
    const [ax, ay] = r.pts[i], [bx, by] = r.pts[i + 1];
    const len = Math.sqrt(sq(bx - ax) + sq(by - ay));
    const n = Math.max(1, Math.ceil(len / 16));
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      const id = addNode(ax + (bx - ax) * k / n, ay + (by - ay) * k / n);
      if (prev >= 0) link(prev, id, ROAD_COST);
      prev = id;
    }
  }
}
// junctions: nodes of different roads close to each other
for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
  const d = Math.sqrt(sq(nodes[i].x - nodes[j].x) + sq(nodes[i].y - nodes[j].y));
  if (d < 12 && !crossesWater(nodes[i], nodes[j])) link(i, j, OFF_COST);
}
export const NAV_NODES: readonly Readonly<Node>[] = nodes;

function nearestNodes(p: Vec, k: number): number[] {
  return nodes.map((n, i) => ({ i, d: sq(n.x - p.x) + sq(n.y - p.y) })).sort((a, b) => a.d - b.d || a.i - b.i).slice(0, k).map(o => o.i);
}
function dist(a: Vec, b: Vec) { return Math.sqrt(sq(a.x - b.x) + sq(a.y - b.y)); }

/** Dijkstra from several weighted sources to several weighted targets. */
function shortest(srcs: { i: number; c: number }[], dsts: { i: number; c: number }[]): { cost: number; path: number[] } | null {
  const n = nodes.length;
  const best = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n);
  for (const s of srcs) if (s.c < best[s.i]) best[s.i] = s.c;
  const dstCost = new Map(dsts.map(d => [d.i, d.c]));
  let bestEnd = -1, bestTotal = Infinity;
  for (;;) {
    let u = -1, bu = Infinity;
    for (let i = 0; i < n; i++) if (!done[i] && best[i] < bu) { bu = best[i]; u = i; }
    if (u < 0 || bu >= bestTotal) break;
    done[u] = 1;
    const extra = dstCost.get(u);
    if (extra !== undefined && bu + extra < bestTotal) { bestTotal = bu + extra; bestEnd = u; }
    for (const e of nodes[u].edges) {
      const c = bu + e.cost;
      if (c < best[e.to]) { best[e.to] = c; prev[e.to] = u; }
    }
  }
  if (bestEnd < 0) return null;
  const path: number[] = [];
  for (let v = bestEnd; v >= 0; v = prev[v]) path.unshift(v);
  return { cost: bestTotal, path };
}

/** Route from a to b: straight across country when shorter, else via roads. Densified to ≤3 m steps. */
export function route(a: Vec, b: Vec): PathPt[] {
  const direct = dist(a, b) * OFF_COST;
  const srcs = nearestNodes(a, 6).filter(i => !crossesWater(a, nodes[i])).map(i => ({ i, c: dist(a, nodes[i]) * OFF_COST }));
  const dsts = nearestNodes(b, 6).filter(i => !crossesWater(nodes[i], b)).map(i => ({ i, c: dist(nodes[i], b) * OFF_COST }));
  const viaRoad = srcs.length && dsts.length ? shortest(srcs, dsts) : null;
  const pts: PathPt[] = [];
  if (!crossesWater(a, b) && (!viaRoad || direct <= viaRoad.cost)) {
    pts.push({ x: b.x, y: b.y, s: 1 });
  } else if (viaRoad) {
    viaRoad.path.forEach((i, k) => pts.push({ x: nodes[i].x, y: nodes[i].y, s: k === 0 ? 1 : 0 }));
    pts.push({ x: b.x, y: b.y, s: 1 });
  } else {
    pts.push({ x: b.x, y: b.y, s: 1 });
  }
  return densify(a, pts, 3);
}

/** Insert intermediate points so no step is longer than `step` metres. */
export function densify(start: Vec, pts: PathPt[], step: number): PathPt[] {
  const out: PathPt[] = [];
  let px = start.x, py = start.y;
  for (const p of pts) {
    const d = Math.sqrt(sq(p.x - px) + sq(p.y - py));
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k <= n; k++) out.push({ x: px + (p.x - px) * k / n, y: py + (p.y - py) * k / n, s: p.s, ...(p.low !== undefined ? { low: p.low } : {}) });
    px = p.x; py = p.y;
  }
  return out;
}

export function pathLength(start: Vec, pts: PathPt[], cls?: number): number {
  let L = 0, px = start.x, py = start.y;
  for (const p of pts) {
    const d = Math.sqrt(sq(p.x - px) + sq(p.y - py));
    if (cls === undefined || p.s === cls) L += d;
    px = p.x; py = p.y;
  }
  return L;
}

/** A parking spot just outside a field, on the side nearest to the road network. */
export function fieldGate(r: Rect): Vec {
  const c = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  const n = nodes[nearestNodes(c, 1)[0]];
  const x = Math.min(r.x + r.w, Math.max(r.x, n.x)), y = Math.min(r.y + r.h, Math.max(r.y, n.y));
  // push 4 m out of the nearest edge
  const dl = x - r.x, dr = r.x + r.w - x, dt = y - r.y, db = r.y + r.h - y;
  const m = Math.min(dl, dr, dt, db);
  if (m === dl) return { x: r.x - 4, y };
  if (m === dr) return { x: r.x + r.w + 4, y };
  if (m === dt) return { x, y: r.y - 4 };
  return { x, y: r.y + r.h + 4 };
}
