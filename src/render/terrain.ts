// Valley ground (§4.2 in 3D): a flat playable valley with rolling hills beyond the
// map edge, a soft macro colour texture, detail texture close up, real road ribbons,
// a bridge, and an animated river and ponds.
import { clippable } from './clip';
import { SEASON_U } from './seasonlook';
import { ATMOS_U, CLOUD_GLSL, PUDDLE_GLSL } from './atmos';
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, Group, Mesh, MeshLambertMaterial, PlaneGeometry,
  ShaderMaterial, SRGBColorSpace, UniformsLib, UniformsUtils, Vector3, Vector4, type Scene, BoxGeometry, CylinderGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BRIDGES, FIELDS, MAP_SIZE, PASTURES, PONDS, POIS, RIVER, ROADS, type Pt } from '../data/map';
import { PAL } from './palette';
import { detailTexture, maxAniso, patch, roadTexture } from './textures';
import { generateTrees } from './objects';
import { fieldGate } from '../sim/nav';

const M = MAP_SIZE;
const RIM = 30; // flat margin outside the map before hills rise
/** The valley floor's albedo scale: a little under the palette's, so the meadow is a natural green and its patches show. */
export const GROUND_U = { uTone: { value: 0.82 } };

function vnoise(x: number, y: number) {
  return Math.sin(x * 0.011 + Math.sin(y * 0.007) * 2) * 0.5 + Math.sin(y * 0.013 + x * 0.004) * 0.35 + Math.sin((x + y) * 0.023) * 0.15;
}
/** Ground height (m): 0 inside the valley, hills outside. */
export function heightAt(x: number, y: number): number {
  const ox = Math.max(-x, x - M, 0), oy = Math.max(-y, y - M, 0);
  const out = Math.hypot(ox, oy) - RIM;
  if (out <= 0) return 0;
  const t = Math.min(1, out / 260);
  const s = t * t * (3 - 2 * t);
  return s * (38 + vnoise(x, y) * 26) + Math.max(0, out - 260) * 0.05;
}

/** Smooth a polyline with Catmull-Rom (for the river). */
export function smoothLine(pts: Pt[], seg = 8): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 0; s < seg; s++) {
      const t = s / seg, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** A flat ribbon along a polyline (v runs along in metres / tile). */
function ribbon(pts: Pt[], width: number, y: number | ((x: number, z: number) => number), tile: number): BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let along = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    // miter so corners keep their width
    let mx = -dy, my = dx, scale = 1;
    if (i > 0 && i < pts.length - 1) {
      const d0x = p[0] - a[0], d0y = p[1] - a[1], l0 = Math.hypot(d0x, d0y) || 1;
      const n0x = -d0y / l0, n0y = d0x / l0;
      scale = 1 / Math.max(0.5, mx * n0x + my * n0y);
    }
    mx *= scale; my *= scale;
    if (i > 0) along += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    for (const s of [-1, 1]) {
      const x = p[0] + mx * width / 2 * s, z = p[1] + my * width / 2 * s;
      pos.push(x, typeof y === 'number' ? y : y(x, z), z);
      uv.push(s < 0 ? 0 : 1, along / tile);
    }
    if (i > 0) { const k = (i - 1) * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** The nearest point of any road to (x, y). */
function nearestRoad(x: number, y: number): { x: number; y: number } {
  let best = { x, y }, bd = Infinity;
  for (const r of ROADS) for (let i = 0; i < r.pts.length - 1; i++) {
    const [ax, ay] = r.pts[i], [bx, by] = r.pts[i + 1], dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    const px = ax + dx * t, py = ay + dy * t, d = (px - x) ** 2 + (py - y) ** 2;
    if (d < bd) { bd = d; best = { x: px, y: py }; }
  }
  return best;
}

/**
 * A yard that machines use every day: packed earth and gravel that's never one colour, the lane worn
 * in from the road (two dark wheel ruts with a lighter crown), turning circles, oil and wet patches,
 * and grass creeping in round the edges where nothing drives. Town paving just gets weathered.
 */
function yardWear(g: CanvasRenderingContext2D, r: { x: number; y: number; w: number; h: number }, paved: boolean, coarse = false) {
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  const blob = (x: number, y: number, rad: number, col: string, a: number) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  };
  g.save();
  g.beginPath(); g.roundRect(r.x, r.y, r.w, r.h, 6); g.clip();
  const area = r.w * r.h;
  // packed earth and gravel: darker and lighter patches, then grit
  for (let i = 0; i < area / 60; i++) blob(rnd(r.x, r.x + r.w), rnd(r.y, r.y + r.h), rnd(3, 12), Math.random() < 0.55 ? '120,104,78' : '200,188,160', paved ? 0.18 : 0.4);
  if (coarse) { g.restore(); return; }
  for (let i = 0; i < area * 1.4; i++) {
    const v = Math.random();
    g.fillStyle = v < 0.5 ? `rgba(96,82,60,${paved ? 0.14 : 0.3})` : `rgba(222,212,188,${paved ? 0.12 : 0.26})`;
    g.fillRect(rnd(r.x, r.x + r.w), rnd(r.y, r.y + r.h), 1, 1);
  }
  if (!paved) {
    // the lane in from the road to the middle of the yard: two ruts, a lighter crown between
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rd = nearestRoad(cx, cy);
    const ex = Math.max(r.x, Math.min(r.x + r.w, rd.x)), ey = Math.max(r.y, Math.min(r.y + r.h, rd.y));
    const lane = (w: number, col: string) => { g.beginPath(); g.moveTo(rd.x, rd.y); g.lineTo(ex, ey); g.quadraticCurveTo((ex + cx) / 2, (ey + cy) / 2 + rnd(-8, 8), cx, cy); g.strokeStyle = col; g.lineWidth = w; g.stroke(); };
    g.lineCap = 'round'; g.lineJoin = 'round';
    lane(7, 'rgba(112,94,68,0.42)');
    lane(2.2, 'rgba(206,194,166,0.35)');
    // turning circles and the places machines stand: worn, darker rings
    for (let i = 0; i < 4; i++) {
      g.beginPath(); g.ellipse(cx + rnd(-r.w * 0.3, r.w * 0.3), cy + rnd(-r.h * 0.3, r.h * 0.3), rnd(7, 13), rnd(5, 10), rnd(0, Math.PI), 0, Math.PI * 2);
      g.strokeStyle = 'rgba(104,88,64,0.28)'; g.lineWidth = 2.2; g.stroke();
    }
    // oil drips and wet patches near where things are parked
    for (let i = 0; i < area / 900; i++) blob(rnd(r.x + 6, r.x + r.w - 6), rnd(r.y + 6, r.y + r.h - 6), rnd(0.8, 2.4), '52,44,36', 0.5);
    for (let i = 0; i < area / 1500; i++) blob(rnd(r.x, r.x + r.w), rnd(r.y, r.y + r.h), rnd(2, 5), '92,82,66', 0.35);
    // grass creeping in along the edges and into the corners
    for (let i = 0; i < (r.w + r.h) * 1.6; i++) {
      const side = Math.floor(Math.random() * 4), d = Math.pow(Math.random(), 2.2) * 7;
      const x = side === 0 ? r.x + d : side === 1 ? r.x + r.w - d : rnd(r.x, r.x + r.w);
      const y = side === 2 ? r.y + d : side === 3 ? r.y + r.h - d : rnd(r.y, r.y + r.h);
      blob(x, y, rnd(0.8, 2.6), Math.random() < 0.7 ? '104,160,66' : '140,190,90', 0.55);
    }
  }
  g.restore();
}

/** Yards drawn in fine detail (the macro is 1 px per metre: far too coarse to stand next to a tractor). */
const YARD_PX = 5;          // pixels per metre: 20 cm a pixel
const YARD_PAD = 2;         // metres of soft edge round each yard
export interface YardAtlas { tex: CanvasTexture; rects: Vector4[]; maps: Vector4[] }
/** One canvas holding every gravel yard (not the paved town), packed on shelves. */
export function yardAtlas(): YardAtlas {
  const yards = POIS.filter(p => p.kind !== 'town').map(p => ({ r: p.rect, x0: p.rect.x - YARD_PAD, y0: p.rect.y - YARD_PAD, w: p.rect.w + YARD_PAD * 2, h: p.rect.h + YARD_PAD * 2, ox: 0, oy: 0 }));
  // shelf packing, tallest first, rows ~260 m wide
  const order = [...yards].sort((a, b) => b.h - a.h);
  let x = 0, y = 0, rowH = 0, W = 0;
  for (const yd of order) {
    if (x > 0 && x + yd.w > 260) { y += rowH + 1; x = 0; rowH = 0; }
    yd.ox = x; yd.oy = y; x += yd.w + 1; rowH = Math.max(rowH, yd.h); W = Math.max(W, x);
  }
  const H = y + rowH;
  const c = document.createElement('canvas'); c.width = Math.ceil(W * YARD_PX); c.height = Math.ceil(H * YARD_PX);
  const g = c.getContext('2d')!;
  for (const yd of yards) {
    // draw in world metres
    g.setTransform(YARD_PX, 0, 0, YARD_PX, (yd.ox - yd.x0) * YARD_PX, (yd.oy - yd.y0) * YARD_PX);
    yardFine(g, yd.r);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  // grain: every 20 cm pixel a little lighter or darker, like loose gravel
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const grassy = d[i + 1] > d[i] + 12;
    const k = (Math.random() - 0.5) * (grassy ? 22 : 30) + (Math.random() < 0.04 ? 26 : 0) - (Math.random() < 0.05 ? 24 : 0);
    d[i] = Math.max(0, Math.min(255, d[i] + k)); d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + k)); d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + k * 0.9));
  }
  g.putImageData(img, 0, 0);
  // stones and grass blades over the grain
  for (const yd of yards) {
    g.setTransform(YARD_PX, 0, 0, YARD_PX, (yd.ox - yd.x0) * YARD_PX, (yd.oy - yd.y0) * YARD_PX);
    yardTop(g, yd.r);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace; tex.anisotropy = maxAniso; tex.flipY = false;
  const rects: Vector4[] = [], maps: Vector4[] = [];
  for (let i = 0; i < 4; i++) {
    const yd = yards[i];
    if (!yd) { rects.push(new Vector4(1, 1, -1, -1)); maps.push(new Vector4()); continue; }
    rects.push(new Vector4(yd.x0, yd.y0, yd.x0 + yd.w, yd.y0 + yd.h));
    // uv = map.xy + world * map.zw
    maps.push(new Vector4((yd.ox - yd.x0) * YARD_PX / c.width, (yd.oy - yd.y0) * YARD_PX / c.height, YARD_PX / c.width, YARD_PX / c.height));
  }
  return { tex, rects, maps };
}

/** A gravel yard up close: patches, the lane and its ruts, turning tracks, stains. Drawn in metres. */
function yardFine(g: CanvasRenderingContext2D, r: { x: number; y: number; w: number; h: number }) {
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  const blob = (x: number, y: number, rad: number, col: string, a: number) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  };
  g.save();
  g.beginPath(); g.roundRect(r.x, r.y, r.w, r.h, 6); g.clip();
  g.fillStyle = PAL.gravel; g.fillRect(r.x, r.y, r.w, r.h);
  const area = r.w * r.h;
  // broad and small patches of packed earth and cleaner gravel
  for (let i = 0; i < area / 60; i++) blob(rnd(r.x, r.x + r.w), rnd(r.y, r.y + r.h), rnd(3, 12), Math.random() < 0.55 ? '120,104,78' : '200,188,160', 0.4);
  for (let i = 0; i < area / 10; i++) blob(rnd(r.x, r.x + r.w), rnd(r.y, r.y + r.h), rnd(0.5, 2.2), Math.random() < 0.5 ? '128,110,82' : '196,184,156', 0.3);
  // the lane in from the road: a worn band, two ruts, a lighter crown between
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rd = nearestRoad(cx, cy);
  const ex = Math.max(r.x, Math.min(r.x + r.w, rd.x)), ey = Math.max(r.y, Math.min(r.y + r.h, rd.y));
  const bend = rnd(-8, 8);
  const lane = (w: number, col: string) => { g.beginPath(); g.moveTo(rd.x, rd.y); g.lineTo(ex, ey); g.quadraticCurveTo((ex + cx) / 2, (ey + cy) / 2 + bend, cx, cy); g.strokeStyle = col; g.lineWidth = w; g.stroke(); };
  g.lineCap = 'round'; g.lineJoin = 'round';
  lane(6.5, 'rgba(126,108,80,0.32)');
  lane(2.9, 'rgba(98,82,60,0.5)');
  lane(1.3, 'rgba(190,176,146,0.75)');
  // turning circles: pairs of tyre tracks round the places machines turn and stand
  for (let i = 0; i < 5; i++) {
    const tx = cx + rnd(-r.w * 0.3, r.w * 0.3), ty = cy + rnd(-r.h * 0.3, r.h * 0.3), ra = rnd(6, 12), rb = ra * rnd(0.6, 0.9), rot = rnd(0, Math.PI);
    const a0 = rnd(0, Math.PI * 2), a1 = a0 + rnd(Math.PI, Math.PI * 1.9);
    for (const o of [-0.85, 0.85]) {
      g.beginPath(); g.ellipse(tx, ty, ra + o, rb + o, rot, a0, a1);
      g.strokeStyle = 'rgba(96,80,58,0.3)'; g.lineWidth = rnd(0.45, 0.65); g.stroke();
    }
  }
  // oil drips and damp patches near where things are parked
  for (let i = 0; i < area / 700; i++) {
    const ox = rnd(r.x + 6, r.x + r.w - 6), oy = rnd(r.y + 6, r.y + r.h - 6);
    blob(ox, oy, rnd(0.5, 1.6), '44,38,32', 0.55);
    for (let k = 0; k < 4; k++) blob(ox + rnd(-1.5, 1.5), oy + rnd(-1.5, 1.5), rnd(0.12, 0.35), '40,34,30', 0.6);
  }
  for (let i = 0; i < area / 1500; i++) blob(rnd(r.x, r.x + r.w), rnd(r.y, r.y + r.h), rnd(2, 5), '92,82,66', 0.35);
  // grass creeping in: green patches along the edges and in the corners
  for (let i = 0; i < (r.w + r.h) * 2.4; i++) {
    const side = Math.floor(Math.random() * 4), d = Math.pow(Math.random(), 2.2) * 6;
    const x = side === 0 ? r.x + d : side === 1 ? r.x + r.w - d : rnd(r.x, r.x + r.w);
    const y = side === 2 ? r.y + d : side === 3 ? r.y + r.h - d : rnd(r.y, r.y + r.h);
    blob(x, y, rnd(0.5, 2.2), Math.random() < 0.7 ? '104,160,66' : '140,190,90', 0.6);
  }
  g.restore();
}

/** Over the grain: pebbles with a lit side and a shadow, and grass blades at the edges. Drawn in metres. */
function yardTop(g: CanvasRenderingContext2D, r: { x: number; y: number; w: number; h: number }) {
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  g.save();
  g.beginPath(); g.roundRect(r.x, r.y, r.w, r.h, 6); g.clip();
  const area = r.w * r.h;
  for (let i = 0; i < area * 0.7; i++) {
    const x = rnd(r.x, r.x + r.w), y = rnd(r.y, r.y + r.h), s = rnd(0.07, 0.22), rot = rnd(0, Math.PI);
    g.fillStyle = 'rgba(70,58,42,0.35)'; g.beginPath(); g.ellipse(x + s * 0.3, y + s * 0.35, s, s * 0.7, rot, 0, Math.PI * 2); g.fill();
    const v = Math.random();
    g.fillStyle = v < 0.4 ? 'rgba(214,204,182,0.9)' : v < 0.75 ? 'rgba(176,164,140,0.9)' : 'rgba(150,140,126,0.9)';
    g.beginPath(); g.ellipse(x, y, s, s * 0.7, rot, 0, Math.PI * 2); g.fill();
  }
  // blades of grass along the edges, thinning out into the yard
  g.lineCap = 'round';
  for (let i = 0; i < (r.w + r.h) * 14; i++) {
    const side = Math.floor(Math.random() * 4), d = Math.pow(Math.random(), 2.6) * 5;
    const x = side === 0 ? r.x + d : side === 1 ? r.x + r.w - d : rnd(r.x, r.x + r.w);
    const y = side === 2 ? r.y + d : side === 3 ? r.y + r.h - d : rnd(r.y, r.y + r.h);
    const a = rnd(0, Math.PI * 2), l = rnd(0.18, 0.45);
    g.strokeStyle = Math.random() < 0.6 ? 'rgba(86,142,52,0.85)' : 'rgba(130,180,80,0.85)'; g.lineWidth = rnd(0.05, 0.1);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  g.restore();
}

/** Soft macro colour of the valley floor, 1 px per metre. */
function macroTexture(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = M; c.height = M;
  const g = c.getContext('2d')!;
  g.fillStyle = PAL.grass; g.fillRect(0, 0, M, M);
  const blob = (x: number, y: number, r: number, col: string, a: number) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  // a real meadow is never one green: broad lush (darker) and thinner (paler) zones…
  for (let i = 0; i < 260; i++) blob(Math.random() * M, Math.random() * M, 30 + Math.random() * 70, Math.random() < 0.6 ? '78,146,54' : '146,196,98', 0.34);
  // …large soft patches of lighter / darker grass…
  for (let i = 0; i < 1100; i++) blob(Math.random() * M, Math.random() * M, 8 + Math.random() * 40, Math.random() < 0.5 ? '90,160,62' : '150,210,112', 0.42);
  // …small patches you see close up (a few metres: richer and thinner turf)…
  for (let i = 0; i < 5200; i++) blob(Math.random() * M, Math.random() * M, 2.5 + Math.random() * 8, Math.random() < 0.55 ? '66,128,46' : '152,206,106', 0.4);
  // …drier, straw-tinted spots where the soil is thin…
  for (let i = 0; i < 320; i++) blob(Math.random() * M, Math.random() * M, 4 + Math.random() * 14, '176,184,104', 0.32);
  // …and clumps: tussocks, clover, thistles (a metre or two each)
  for (let i = 0; i < 26000; i++) {
    const x = Math.random() * M, y = Math.random() * M, k = Math.random();
    g.fillStyle = k < 0.55 ? 'rgba(58,118,40,0.30)' : k < 0.9 ? 'rgba(160,214,110,0.26)' : 'rgba(190,186,110,0.30)';
    g.fillRect(x, y, 1 + Math.random() * 1.5, 1 + Math.random() * 1.5);
  }
  // soft shade under every tree (cheap ambient occlusion)
  for (const t of generateTrees()) {
    const r = 3.2 * t.size * 1.45;
    const gr = g.createRadialGradient(t.x, t.y, 0, t.x, t.y, r);
    gr.addColorStop(0, 'rgba(40,80,30,0.45)'); gr.addColorStop(1, 'rgba(40,80,30,0)');
    g.fillStyle = gr; g.fillRect(t.x - r, t.y - r, r * 2, r * 2);
  }
  // forest floor along the north edge
  const fg = g.createLinearGradient(0, 0, 0, 44);
  fg.addColorStop(0, 'rgba(70,120,50,0.9)'); fg.addColorStop(1, 'rgba(70,120,50,0)');
  g.fillStyle = fg; g.fillRect(0, 0, M, 44);
  // river banks and pond shores
  g.lineCap = 'round'; g.lineJoin = 'round';
  const river = smoothLine(RIVER.pts);
  const stroke = (w: number, col: string) => { g.beginPath(); river.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.strokeStyle = col; g.lineWidth = w; g.stroke(); };
  stroke(RIVER.width + 14, 'rgba(120,170,80,0.6)');
  stroke(RIVER.width + 6, '#C9B88E');
  for (const p of PONDS) {
    g.fillStyle = '#C9B88E'; g.beginPath(); g.ellipse(p.x, p.y, p.rx + 3, p.ry + 3, 0, 0, Math.PI * 2); g.fill();
  }
  // road shoulders (the asphalt itself is a mesh)
  for (const r of ROADS) {
    g.beginPath(); r.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.strokeStyle = 'rgba(150,135,100,0.55)'; g.lineWidth = r.width + 3; g.stroke();
  }
  // farmyard / co-op gravel, town paving
  for (const p of POIS) {
    const r = p.rect;
    g.fillStyle = p.kind === 'town' ? PAL.paving : PAL.gravel;
    g.beginPath(); g.roundRect(r.x, r.y, r.w, r.h, 6); g.fill();
    g.strokeStyle = 'rgba(140,120,90,0.5)'; g.lineWidth = 2; g.stroke();
    if (p.kind === 'town') yardWear(g, r, true);
    else yardWear(g, r, false, true);
  }
  for (const p of PASTURES) { g.fillStyle = PAL.pasture; g.fillRect(p.rect.x, p.rect.y, p.rect.w, p.rect.h); }
  // bare soil under every field (no frame round it: the meadow runs right up to the field)
  for (const f of FIELDS) {
    const r = f.rect;
    // the uncut strip along the edge (the mower never quite reaches it): longer, darker grass
    g.strokeStyle = 'rgba(60,120,42,0.34)'; g.lineWidth = 5; g.strokeRect(r.x - 1.5, r.y - 1.5, r.w + 3, r.h + 3);
    // the gate: grass worn to bare earth where every machine turns in
    const gt = fieldGate(r);
    blob(gt.x, gt.y, 9, '126,104,72', 0.75);
    blob(gt.x + (Math.random() - 0.5) * 6, gt.y + (Math.random() - 0.5) * 6, 6, '104,86,58', 0.5);
    g.fillStyle = '#7A6040'; g.fillRect(r.x, r.y, r.w, r.h);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = maxAniso;
  return t;
}

const waterVert = /* glsl */`
varying vec2 vUv; varying vec3 vW;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vec4 mvPosition = viewMatrix * w;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const waterFrag = /* glsl */`
uniform float uTime; uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uSky; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform float uFlow; uniform float uRain;
varying vec2 vUv; varying vec3 vW;
#include <fog_pars_fragment>
float h(vec2 p) {
  return sin(p.x * 0.9 + uTime * 1.1) * 0.5 + sin(p.y * 1.3 - uTime * 0.8 + p.x * 0.4) * 0.35 + sin((p.x + p.y) * 2.7 + uTime * 2.3) * 0.15;
}
void main() {
  vec2 p = vW.xz + vec2(uTime * uFlow, 0.0);
  float e = 0.15;
  vec3 n = normalize(vec3(h(p) - h(p + vec2(e, 0.0)), 1.8, h(p) - h(p + vec2(0.0, e))));
  vec3 v = normalize(cameraPosition - vW);
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  float edge = abs(vUv.x - 0.5) * 2.0; // 0 centre … 1 bank (river) / radius (ponds)
  vec3 col = mix(uDeep, uShallow, smoothstep(0.25, 1.0, edge));
  col = mix(col, uSky, fres * 0.55);
  vec3 r = reflect(-uSunDir, n);
  col += uSunCol * pow(max(dot(r, v), 0.0), 120.0) * 1.4;
  // rain: rings spreading where drops land (one drop per 1.6 m cell, each on its own beat)
  if (uRain > 0.01) {
    vec2 cell = floor(vW.xz / 1.6), f = fract(vW.xz / 1.6) - 0.5;
    float ph = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
    float age = fract(uTime * 0.9 + ph);
    vec2 off = vec2(fract(ph * 7.3), fract(ph * 3.1)) * 0.5 - 0.25;
    float d = length(f - off);
    float ring = smoothstep(0.05, 0.0, abs(d - age * 0.42)) * (1.0 - age);
    col += vec3(0.85, 0.9, 1.0) * ring * 0.35 * uRain;
  }
  // foam line along the bank
  col = mix(col, vec3(0.95, 0.98, 1.0), smoothstep(0.86, 1.0, edge) * (0.55 + 0.25 * sin(vW.x * 0.7 + uTime * 2.0)));
  gl_FragColor = vec4(col, 0.92);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export class Terrain {
  readonly group = new Group();
  readonly water: ShaderMaterial;
  /** The yards' fine texture (kept for a look in the console). */
  readonly yardTex: CanvasTexture;

  constructor(scene: Scene) {
    // ---- ground with hills: dense in the middle, coarse outside
    const SIZE = M * 3, SEG = 192;
    const geo = new PlaneGeometry(SIZE, SIZE, SEG, SEG);
    geo.rotateX(-Math.PI / 2);
    geo.translate(M / 2, 0, M / 2);
    const pos = geo.attributes.position as BufferAttribute;
    const uv = geo.attributes.uv as BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const base = new Color(PAL.grass), hill = new Color('#6FAF4E'), top = new Color('#9BC86A');
    const c = new Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i), hgt = heightAt(x, z);
      pos.setY(i, hgt);
      uv.setXY(i, x / M, 1 - z / M);
      const inside = x >= -2 && x <= M + 2 && z >= -2 && z <= M + 2;
      if (inside) c.setRGB(1, 1, 1);
      else { c.copy(hill).lerp(top, Math.min(1, hgt / 60)); c.setRGB(c.r / base.r, c.g / base.g, c.b / base.b); }
      col.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const macro = macroTexture();
    const yards = yardAtlas();
    this.yardTex = yards.tex;
    const groundMat = new MeshLambertMaterial({ map: macro, vertexColors: true });
    patch(groundMat, {
      key: 'ground',
      uniforms: { detailMap: { value: detailTexture() }, yardMap: { value: yards.tex }, uYR: { value: yards.rects }, uYA: { value: yards.maps }, ...SEASON_U, ...ATMOS_U, ...GROUND_U },
      fragPre: 'uniform sampler2D detailMap, yardMap; uniform vec4 uYR[4], uYA[4]; uniform float uSnow, uAutumn, uWet, uTone;' + CLOUD_GLSL + PUDDLE_GLSL,
      frag: `
        vec2 gw = vWPos.xz;
        // the yards, in their own fine texture (one lookup: find the yard first)
        vec2 yuv = vec2(0.0); float yin = 0.0;
        for (int i = 0; i < 4; i++) {
          vec4 yr = uYR[i];
          if (gw.x > yr.x && gw.x < yr.z && gw.y > yr.y && gw.y < yr.w) { yuv = uYA[i].xy + gw * uYA[i].zw; yin = 1.0; }
        }
        vec4 yc = texture2D(yardMap, yuv);
        diffuseColor.rgb = mix(diffuseColor.rgb, yc.rgb, yc.a * yin);
        float inside = step(0.0, gw.x) * step(gw.x, ${M}.0) * step(0.0, gw.y) * step(gw.y, ${M}.0);
        diffuseColor.rgb = mix(vec3(${base.r.toFixed(4)}, ${base.g.toFixed(4)}, ${base.b.toFixed(4)}), diffuseColor.rgb, inside);
        vec3 dA = texture2D(detailMap, gw * 0.31).rgb, dB = texture2D(detailMap, gw * 0.043).rgb;
        diffuseColor.rgb *= mix(vec3(1.0), (dA * 0.55 + dB * 0.45) * 2.0, 0.9);
        // bare ground (yards, gates, banks): fine grit and pebbles close up
        float bare0 = (1.0 - clamp((diffuseColor.g - max(diffuseColor.r, diffuseColor.b)) * 5.0, 0.0, 1.0)) * inside;
        vec3 dC = texture2D(detailMap, gw * 1.37).rgb;
        diffuseColor.rgb *= mix(vec3(1.0), dC * 2.0, bare0 * 0.6);
        // seasons (M14): autumn browns the grass, rain darkens it, winter covers it with snow
        vec3 gc = diffuseColor.rgb;
        float gr = clamp((gc.g - max(gc.r, gc.b)) * 5.0, 0.0, 1.0);
        float gl = dot(gc, vec3(0.3, 0.59, 0.11));
        gc = mix(gc, vec3(0.6, 0.5, 0.22) * (gl / 0.55), gr * uAutumn * 0.75);
        gc = mix(gc, vec3(dot(gc, vec3(0.3, 0.59, 0.11))), uWet * 0.4) * (1.0 - uWet * 0.18);
        gc = mix(gc, vec3(0.9, 0.93, 0.98) * (0.92 + 0.16 * dA.g), uSnow * (0.8 + 0.2 * dB.g));
        // weather touches: drifting cloud shadows; puddles on bare ground in the rain
        float bareG = (1.0 - gr) * inside * (1.0 - uSnow);
        float pud = puddleAt(gw, bareG);
        // a real meadow is a softer, less saturated green than the pure palette one (snow and bare ground left as they are)
        gc = mix(vec3(dot(gc, vec3(0.3, 0.59, 0.11))), gc, 1.0 - 0.2 * gr * (1.0 - uSnow));
        diffuseColor.rgb = gc * cloudShade(gw) * mix(1.0, uTone, 1.0 - uSnow * 0.5);`,
      fragEnd: 'gl_FragColor.rgb = wetLook(gl_FragColor.rgb, pud, uPuddle * bareG);',
    });
    const ground = new Mesh(geo, groundMat);
    ground.receiveShadow = true;
    this.group.add(ground);

    // ---- roads (continue out of the valley over the hills)
    const asphalt = new MeshLambertMaterial({ map: roadTexture('asphalt'), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const gravel = new MeshLambertMaterial({ map: roadTexture('gravel'), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    // roads under cloud shadows; in the rain they darken, shine and hold puddles
    for (const [m, key, sheen] of [[asphalt, 'road-asphalt', '1.0'], [gravel, 'road-gravel', '0.7']] as const) {
      patch(m, {
        key, uniforms: { ...ATMOS_U }, fragPre: CLOUD_GLSL + PUDDLE_GLSL,
        frag: 'float pud = puddleAt(vWPos.xz, 1.0) * 0.8; diffuseColor.rgb *= cloudShade(vWPos.xz);',
        fragEnd: `gl_FragColor.rgb = wetLook(gl_FragColor.rgb, pud, uPuddle * ${sheen}); gl_FragColor.rgb = mix(gl_FragColor.rgb, uSkyCol * 0.6, uPuddle * 0.18 * ${sheen});`,
      });
    }
    ROADS.forEach((r, i) => {
      let pts = r.pts.slice();
      // extend edge roads off the map
      const ext = (a: Pt, b: Pt): Pt => { const dx = a[0] - b[0], dy = a[1] - b[1], l = Math.hypot(dx, dy); return [a[0] + dx / l * 700, a[1] + dy / l * 700]; };
      const onEdge = (p: Pt) => p[0] <= 0 || p[0] >= M || p[1] <= 0 || p[1] >= M;
      if (onEdge(pts[0])) pts = [ext(pts[0], pts[1]), ...pts];
      if (onEdge(pts[pts.length - 1])) pts = [...pts, ext(pts[pts.length - 1], pts[pts.length - 2])];
      // densify so the ribbon follows the hills
      const dense: Pt[] = [];
      for (let k = 0; k < pts.length - 1; k++) {
        const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 12));
        for (let s = 0; s < n; s++) dense.push([ax + (bx - ax) * s / n, ay + (by - ay) * s / n]);
      }
      dense.push(pts[pts.length - 1]);
      const yOff = 0.03 + i * 0.004;
      const m = new Mesh(ribbon(dense, r.width, (x, z) => heightAt(x, z) + yOff, r.kind === 'asphalt' ? 20 : 12), r.kind === 'asphalt' ? asphalt : gravel);
      m.receiveShadow = true;
      this.group.add(m);
    });

    // ---- bridge: wooden deck, rails and posts
    for (const b of BRIDGES) {
      const parts: BufferGeometry[] = [];
      const deck = new BoxGeometry(b.w, 0.5, b.h); deck.translate(b.x + b.w / 2, 0.45, b.y + b.h / 2); parts.push(deck);
      for (const sx of [b.x + 0.3, b.x + b.w - 0.3]) {
        const rail = new BoxGeometry(0.25, 0.18, b.h); rail.translate(sx, 1.35, b.y + b.h / 2); parts.push(rail);
        for (let yy = b.y + 1; yy <= b.y + b.h - 1; yy += 3) {
          const post = new BoxGeometry(0.25, 1.1, 0.25); post.translate(sx, 0.9, yy); parts.push(post);
        }
      }
      for (const yy of [b.y + 8, b.y + b.h - 8]) for (const sx of [b.x + 1.5, b.x + b.w - 1.5]) {
        const pier = new CylinderGeometry(0.6, 0.7, 4, 8); pier.translate(sx, -1.6, yy); parts.push(pier);
      }
      const m = new Mesh(mergeGeometries(parts.map(p => p.toNonIndexed())), new MeshLambertMaterial({ color: '#9A6E45' }));
      m.castShadow = true; m.receiveShadow = true;
      this.group.add(m);
    }

    // ---- water
    this.water = clippable(new ShaderMaterial({
      vertexShader: waterVert, fragmentShader: waterFrag, transparent: true, fog: true, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      uniforms: UniformsUtils.merge([UniformsLib.fog, {
        uTime: { value: 0 }, uDeep: { value: new Color('#2E86C8') }, uShallow: { value: new Color('#62C2EE') },
        uSky: { value: new Color('#CFEAFB') }, uSunDir: { value: new Vector3(0, 1, 0) }, uSunCol: { value: new Color('#fff') }, uFlow: { value: 0.9 }, uRain: { value: 0 },
      }]),
    }));
    const river = new Mesh(ribbon(smoothLine(RIVER.pts), RIVER.width, 0.07, 30), this.water);
    this.group.add(river);
    const pondMat = this.water.clone();
    pondMat.uniforms.uFlow.value = 0;
    this.pondMat = pondMat;
    for (const p of PONDS) {
      // ring mesh so the shader's uv.x gives the distance to the shore
      const N = 40, pos: number[] = [], uvs: number[] = [], idx: number[] = [];
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        pos.push(p.x, 0.07, p.y); uvs.push(0.5, 0);
        pos.push(p.x + Math.cos(a) * p.rx, 0.07, p.y + Math.sin(a) * p.ry); uvs.push(1, 0);
        if (i < N) { const k = i * 2; idx.push(k, k + 1, k + 3, k, k + 3, k + 2); }
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
      g.setIndex(idx);
      this.group.add(new Mesh(g, pondMat));
    }
    scene.add(this.group);
  }
  private pondMat: ShaderMaterial;

  update(t: number, sky: { hor: Color; sun: Color; sunDir: Vector3; night: number }, rain = 0) {
    for (const m of [this.water, this.pondMat]) {
      const u = m.uniforms;
      u.uTime.value = t;
      u.uRain.value = rain;
      u.uSky.value.copy(sky.hor);
      u.uSunCol.value.copy(sky.sun).multiplyScalar(1 - sky.night * 0.8);
      u.uSunDir.value.copy(sky.sunDir);
      u.uDeep.value.set('#2E86C8').multiplyScalar(1 - sky.night * 0.7);
      u.uShallow.value.set('#62C2EE').multiplyScalar(1 - sky.night * 0.7);
    }
  }
}
