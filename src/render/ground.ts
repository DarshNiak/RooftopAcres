// Ground chunks (§22.2/§22.3): the world is split into 64 × 64 m chunks that are
// painted once into offscreen canvases (world space, `res` px per metre) and then
// drawn with the iso matrix. Chunks are redrawn only when marked dirty.
import { BRIDGES, CELL, MAP_SIZE, PASTURES, POIS, PONDS, RIVER, ROADS, type Rect, type Pt } from '../data/map';
import { hash2 } from '../sim/rng';
import { PAL } from './palette';
import type { FieldView } from './world';

export const CHUNK = 64;
const N = MAP_SIZE / CHUNK;
const PIXEL_BUDGET = 16_000_000; // ~64 MB of chunk canvases max

interface Chunk { cv: HTMLCanvasElement; res: number; used: number }

// ---- per-field state textures (FT px per metre), LRU-cached
const FT = 6;
const TEX_BUDGET = 8_000_000;
const texCache = new Map<string, { cv: HTMLCanvasElement; used: number }>();
let texPixels = 0, texClock = 0;
function texKey(f: FieldView) { return `${f.num}|${f.state}|${f.cropGreen}|${f.cropRipe}`; }
export function fieldTexture(f: FieldView): HTMLCanvasElement {
  const key = texKey(f);
  let t = texCache.get(key);
  if (!t) {
    const cv = document.createElement('canvas');
    cv.width = Math.round(f.rect.w * FT); cv.height = Math.round(f.rect.h * FT);
    const g = cv.getContext('2d')!;
    g.setTransform(FT, 0, 0, FT, -f.rect.x * FT, -f.rect.y * FT);
    paintField(g, f, FT);
    t = { cv, used: 0 };
    texCache.set(key, t);
    texPixels += cv.width * cv.height;
    if (texPixels > TEX_BUDGET) {
      for (const [k, v] of [...texCache].sort((a, b) => a[1].used - b[1].used)) {
        if (texPixels <= TEX_BUDGET * 0.7 || k === key) continue;
        texCache.delete(k); texPixels -= v.cv.width * v.cv.height;
      }
    }
  }
  t.used = ++texClock;
  return t.cv;
}
function drawCell(g: CanvasRenderingContext2D, f: FieldView, tex: HTMLCanvasElement, i: number, cols: number) {
  const cx = (i % cols) * CELL, cy = Math.floor(i / cols) * CELL;
  g.drawImage(tex, cx * FT, cy * FT, CELL * FT, CELL * FT, f.rect.x + cx, f.rect.y + cy, CELL, CELL);
}

export class Ground {
  private cache = new Map<string, Chunk>();
  private pixels = 0;
  private frame = 0;
  constructor(private fields: () => FieldView[]) {}

  /** Pick chunk resolution (px per metre) from on-screen pixel density. */
  static resFor(devicePxPerMetre: number): number {
    if (devicePxPerMetre < 7) return 3;
    if (devicePxPerMetre < 14) return 6;
    return 12;
  }

  /** Paint newly covered cells straight into the cached chunks (no full repaint). */
  paintCells(f: FieldView, cells: number[]) {
    if (!f.pending) return;
    const tex = fieldTexture(f.pending);
    const cols = Math.round(f.rect.w / CELL);
    for (const [key, c] of this.cache) {
      const [cx, cy] = key.split(',').map(Number);
      const ox = cx * CHUNK, oy = cy * CHUNK;
      if (!overlaps(f.rect, { x: ox, y: oy, w: CHUNK, h: CHUNK })) continue;
      const g = c.cv.getContext('2d')!;
      g.setTransform(c.res, 0, 0, c.res, -ox * c.res, -oy * c.res);
      g.save(); g.beginPath(); g.rect(ox, oy, CHUNK, CHUNK); g.clip();
      for (const i of cells) drawCell(g, f, tex, i, cols);
      g.restore();
      g.setTransform(1, 0, 0, 1, 0, 0);
    }
  }

  invalidate(r?: Rect) {
    if (!r) { this.cache.clear(); this.pixels = 0; return; }
    const cx0 = Math.floor(r.x / CHUNK), cy0 = Math.floor(r.y / CHUNK);
    const cx1 = Math.floor((r.x + r.w) / CHUNK), cy1 = Math.floor((r.y + r.h) / CHUNK);
    for (const [key, c] of [...this.cache]) {
      const [cx, cy] = key.split(',').map(Number);
      if (cx >= cx0 && cx <= cx1 && cy >= cy0 && cy <= cy1) { this.cache.delete(key); this.pixels -= c.cv.width * c.cv.height; }
    }
  }

  /** Draw all chunks intersecting `view` (world rect). ctx must already hold the iso matrix. */
  draw(ctx: CanvasRenderingContext2D, view: Rect, res: number) {
    this.frame++;
    const cx0 = Math.max(0, Math.floor(view.x / CHUNK)), cy0 = Math.max(0, Math.floor(view.y / CHUNK));
    const cx1 = Math.min(N - 1, Math.floor((view.x + view.w) / CHUNK)), cy1 = Math.min(N - 1, Math.floor((view.y + view.h) / CHUNK));
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const c = this.get(cx, cy, res);
        // overlap by a hair to hide seams between chunks
        ctx.drawImage(c.cv, cx * CHUNK - 0.05, cy * CHUNK - 0.05, CHUNK + 0.1, CHUNK + 0.1);
      }
    }
    this.evict();
  }

  private get(cx: number, cy: number, res: number): Chunk {
    const key = `${cx},${cy},${res}`;
    let c = this.cache.get(key);
    if (!c) {
      const cv = document.createElement('canvas');
      cv.width = cv.height = CHUNK * res;
      paintChunk(cv.getContext('2d')!, cx * CHUNK, cy * CHUNK, res, this.fields());
      c = { cv, res, used: this.frame };
      this.cache.set(key, c);
      this.pixels += cv.width * cv.height;
    }
    c.used = this.frame;
    return c;
  }

  private evict() {
    if (this.pixels <= PIXEL_BUDGET) return;
    const list = [...this.cache].sort((a, b) => a[1].used - b[1].used);
    for (const [key, c] of list) {
      if (this.pixels <= PIXEL_BUDGET * 0.8 || c.used === this.frame) break;
      this.cache.delete(key);
      this.pixels -= c.cv.width * c.cv.height;
    }
  }
}

// ---------------------------------------------------------------- painting

function polyPath(g: CanvasRenderingContext2D, pts: Pt[]) {
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
}
/** Smooth path through points (quadratic midpoints) for the river. */
function smoothPath(g: CanvasRenderingContext2D, pts: Pt[]) {
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    g.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const l = pts[pts.length - 1];
  g.lineTo(l[0], l[1]);
}

function paintChunk(g: CanvasRenderingContext2D, ox: number, oy: number, res: number, fields: FieldView[]) {
  g.setTransform(res, 0, 0, res, -ox * res, -oy * res);
  g.imageSmoothingEnabled = false;
  const view: Rect = { x: ox, y: oy, w: CHUNK, h: CHUNK };

  // 1. grass base: soft large patches + fine 3-tone dither
  g.fillStyle = PAL.grass;
  g.fillRect(ox, oy, CHUNK, CHUNK);
  g.globalAlpha = 0.35;
  for (let y = oy - 8; y < oy + CHUNK + 8; y += 8) {
    for (let x = ox - 8; x < ox + CHUNK + 8; x += 8) {
      const h = hash2(x, y, 7);
      if (h < 0.3) {
        g.fillStyle = h < 0.15 ? PAL.grassPatch : PAL.grassLight;
        g.beginPath(); g.ellipse(x + 4, y + 4, 3 + h * 12, 2 + h * 8, 0, 0, Math.PI * 2); g.fill();
      }
    }
  }
  g.globalAlpha = 1;
  const step = res >= 6 ? 0.5 : 1;
  const dot = step * 0.8;
  for (let y = oy; y < oy + CHUNK; y += step) {
    for (let x = ox; x < ox + CHUNK; x += step) {
      const h = hash2(x * 2, y * 2, 11);
      if (h < 0.12) { g.fillStyle = PAL.grassDark; g.fillRect(x, y, dot, dot); }
      else if (h > 0.92) { g.fillStyle = PAL.grassLight; g.fillRect(x, y, dot, dot); }
    }
  }
  // flowers / tufts
  for (let y = oy; y < oy + CHUNK; y += 2) {
    for (let x = ox; x < ox + CHUNK; x += 2) {
      const h = hash2(x, y, 23);
      if (h > 0.985) { g.fillStyle = h > 0.993 ? PAL.flowerA : PAL.flowerB; g.fillRect(x + 0.4, y + 0.4, 0.5, 0.5); }
    }
  }

  // 2. POI ground: farmyard gravel, town paving
  for (const p of POIS) {
    if (!overlaps(p.rect, view)) continue;
    g.fillStyle = p.kind === 'town' ? PAL.paving : PAL.gravel;
    roundRect(g, p.rect.x, p.rect.y, p.rect.w, p.rect.h, 4); g.fill();
    g.strokeStyle = PAL.gravelEdge; g.lineWidth = 0.6; g.stroke();
    speckle(g, p.rect, 31, PAL.gravelEdge, 0.12);
  }
  // pastures: lush grass + fence line
  for (const p of PASTURES) {
    if (!overlaps(p.rect, view, 2)) continue;
    g.fillStyle = PAL.pasture; g.fillRect(p.rect.x, p.rect.y, p.rect.w, p.rect.h);
    g.strokeStyle = PAL.fence; g.lineWidth = 0.35; g.setLineDash([1.6, 0.6]);
    g.strokeRect(p.rect.x, p.rect.y, p.rect.w, p.rect.h); g.setLineDash([]);
  }

  // 3. fields
  for (const f of fields) {
    if (!overlaps(f.rect, view, 3)) continue;
    // hedge / fence border in the farm colour when owned
    g.fillStyle = f.owned ? f.farmColour : PAL.hedge;
    g.fillRect(f.rect.x - 1.4, f.rect.y - 1.4, f.rect.w + 2.8, f.rect.h + 2.8);
    g.drawImage(fieldTexture(f), f.rect.x, f.rect.y, f.rect.w, f.rect.h);
    // a job in progress: covered cells already show the new state (§7.1 "painting the field")
    if (f.pending && f.mask) {
      const tex = fieldTexture(f.pending);
      const cols = Math.round(f.rect.w / CELL);
      for (let i = 0; i < f.mask.length; i++) if (f.mask[i]) drawCell(g, f, tex, i, cols);
    }
  }

  // 4. ponds & river
  for (const p of PONDS) {
    if (!overlaps({ x: p.x - p.rx - 3, y: p.y - p.ry - 3, w: p.rx * 2 + 6, h: p.ry * 2 + 6 }, view)) continue;
    g.fillStyle = PAL.shore; g.beginPath(); g.ellipse(p.x, p.y, p.rx + 1.5, p.ry + 1.5, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = PAL.water; g.beginPath(); g.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = PAL.waterLight; g.beginPath(); g.ellipse(p.x - p.rx * 0.25, p.y - p.ry * 0.25, p.rx * 0.45, p.ry * 0.3, 0, 0, Math.PI * 2); g.fill();
  }
  g.lineCap = 'round'; g.lineJoin = 'round';
  smoothPath(g, RIVER.pts); g.strokeStyle = PAL.shore; g.lineWidth = RIVER.width + 4; g.stroke();
  smoothPath(g, RIVER.pts); g.strokeStyle = PAL.waterDeep; g.lineWidth = RIVER.width; g.stroke();
  smoothPath(g, RIVER.pts); g.strokeStyle = PAL.water; g.lineWidth = RIVER.width - 6; g.stroke();
  // static ripples
  g.strokeStyle = PAL.foam; g.lineWidth = 0.4;
  for (let i = 0; i < RIVER.pts.length - 1; i++) {
    const [ax, ay] = RIVER.pts[i], [bx, by] = RIVER.pts[i + 1];
    for (let t = 0.1; t < 1; t += 0.18) {
      const x = ax + (bx - ax) * t, y = ay + (by - ay) * t + (hash2(i, Math.round(t * 100), 5) - 0.5) * 10;
      if (x < ox - 4 || x > ox + CHUNK + 4 || y < oy - 4 || y > oy + CHUNK + 4) continue;
      g.beginPath(); g.moveTo(x - 2, y); g.quadraticCurveTo(x, y - 0.8, x + 2, y); g.stroke();
    }
  }

  // 5. roads
  for (const r of ROADS) {
    polyPath(g, r.pts);
    g.strokeStyle = r.kind === 'asphalt' ? PAL.roadEdge : PAL.gravelEdge; g.lineWidth = r.width + 1.2; g.stroke();
    polyPath(g, r.pts);
    g.strokeStyle = r.kind === 'asphalt' ? PAL.asphalt : PAL.gravel; g.lineWidth = r.width; g.stroke();
    if (r.kind === 'asphalt') {
      polyPath(g, r.pts);
      g.setLineDash([3, 3]); g.strokeStyle = PAL.roadLine; g.lineWidth = 0.35; g.lineCap = 'butt'; g.stroke();
      g.setLineDash([]); g.lineCap = 'round';
    }
  }
  // bridges
  for (const b of BRIDGES) {
    g.fillStyle = PAL.bridge; g.fillRect(b.x, b.y, b.w, b.h);
    g.strokeStyle = PAL.bridgeRail; g.lineWidth = 0.8;
    g.beginPath(); g.moveTo(b.x, b.y); g.lineTo(b.x, b.y + b.h); g.moveTo(b.x + b.w, b.y); g.lineTo(b.x + b.w, b.y + b.h); g.stroke();
    g.strokeStyle = PAL.asphalt; g.lineWidth = 0.3;
    for (let y = b.y + 1; y < b.y + b.h; y += 1.5) { g.beginPath(); g.moveTo(b.x + 1, y); g.lineTo(b.x + b.w - 1, y); g.stroke(); }
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
}

function overlaps(a: Rect, b: Rect, pad = 0) {
  return a.x - pad < b.x + b.w && b.x < a.x + a.w + pad && a.y - pad < b.y + b.h && b.y < a.y + a.h + pad;
}
function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function speckle(g: CanvasRenderingContext2D, r: Rect, seed: number, col: string, density: number) {
  g.fillStyle = col;
  for (let y = Math.floor(r.y); y < r.y + r.h; y++) for (let x = Math.floor(r.x); x < r.x + r.w; x++) {
    if (hash2(x, y, seed) < density) g.fillRect(x + 0.3, y + 0.3, 0.35, 0.35);
  }
}

/** Field texture by state (§22.6). Rows run along the field's long axis. */
function paintField(g: CanvasRenderingContext2D, f: FieldView, res: number) {
  const { x, y, w, h } = f.rect;
  const alongX = w >= h;
  const st = f.state;
  let base: string = PAL.stubble;
  if (st === 'CULTIVATED' || st === 'SOWN') base = PAL.cultivated;
  else if (st === 'PLOUGHED') base = PAL.ploughed;
  else if (st === 'GROW1' || st === 'GROW2' || st === 'GROW3' || st === 'READY') base = PAL.cultivated;
  else if (st.startsWith('GRASS')) base = PAL.fieldGrass;
  g.fillStyle = base;
  g.fillRect(x, y, w, h);

  const rows = (period: number, col: string, width: number, jitterSeed = 0) => {
    g.fillStyle = col;
    if (alongX) for (let yy = y + period / 2; yy < y + h; yy += period) g.fillRect(x, yy - width / 2, w, width);
    else for (let xx = x + period / 2; xx < x + w; xx += period) g.fillRect(xx - width / 2, y, width, h);
    void jitterSeed;
  };
  const dots = (period: number, along: number, col: string, size: number, seed: number, chance = 1) => {
    g.fillStyle = col;
    const L = alongX ? w : h, A = alongX ? h : w;
    for (let a = period / 2; a < A; a += period) {
      for (let l = along / 2; l < L; l += along) {
        const hv = hash2(Math.round(a * 10), Math.round(l * 10), seed + f.num);
        if (hv > chance) continue;
        const px = alongX ? x + l : x + a, py = alongX ? y + a : y + l;
        g.fillRect(px - size / 2, py - size / 2, size, size);
      }
    }
  };

  switch (st) {
    case 'STUBBLE':
      speckle(g, f.rect, 40 + f.num, PAL.stubbleDark, 0.18);
      if (res >= 6) dots(1.0, 0.6, PAL.stubbleTick, 0.22, 3, 0.7);
      break;
    case 'CULTIVATED':
      speckle(g, f.rect, 50 + f.num, PAL.cultivatedDark, 0.3);
      speckle(g, f.rect, 60 + f.num, PAL.cultivatedLight, 0.12);
      break;
    case 'PLOUGHED':
      rows(2, PAL.furrow, 0.9);
      break;
    case 'SOWN':
      speckle(g, f.rect, 50 + f.num, PAL.cultivatedDark, 0.25);
      rows(1, PAL.seedRow, 0.18);
      break;
    case 'GROW1':
      rows(1, PAL.seedRow, 0.18);
      dots(1, 0.8, f.cropGreen, 0.35, 7, 0.85);
      break;
    case 'GROW2':
      rows(1, f.cropGreen, 0.5);
      dots(1, 0.6, PAL.leafLight, 0.3, 9, 0.5);
      break;
    case 'GROW3':
      g.fillStyle = f.cropRipe; g.fillRect(x, y, w, h);
      rows(1, f.cropGreen, 0.35);
      dots(1, 0.5, PAL.leafLight, 0.25, 13, 0.35);
      break;
    case 'READY':
      g.fillStyle = f.cropRipe; g.fillRect(x, y, w, h);
      rows(1, f.cropRipeDark, 0.25);
      break;
    case 'GRASS_SHORT':
    case 'GRASS_MID':
    case 'GRASS_READY':
      rows(8, PAL.fieldGrassStripe, 4);
      speckle(g, f.rect, 70 + f.num, PAL.grassLight, 0.15);
      break;
  }
  // soft inner edge
  g.strokeStyle = 'rgba(60,40,20,0.18)'; g.lineWidth = 0.6;
  g.strokeRect(x + 0.3, y + 0.3, w - 0.6, h - 0.6);
}

