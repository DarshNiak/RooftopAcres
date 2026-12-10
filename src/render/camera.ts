// Iso camera (§22.2): 2:1 dimetric projection with 90° rotation steps.
//   screenX = (rx − ry) × k,  screenY = (rx + ry) × k/2 − z × k,   k = S × zoom
// where (rx, ry) is the world point rotated about the map centre by `rot` × 90°.
import { MAP_SIZE, type Rect } from '../data/map';

export const S = 6; // px per metre at zoom 1
export const ZOOM_MIN = 0.3, ZOOM_MAX = 2.5;
const C = MAP_SIZE / 2;

// rotation as rx = r00 x + r01 y + tx ; ry = r10 x + r11 y + ty
const ROTS: [number, number, number, number, number, number][] = [
  [1, 0, 0, 1, 0, 0],
  [0, -1, 1, 0, 2 * C, 0],
  [-1, 0, 0, -1, 2 * C, 2 * C],
  [0, 1, -1, 0, 0, 2 * C],
];

export class Camera {
  x = 470; y = 730; // world point at screen centre
  zoom = 1;
  rot = 0; // 0..3
  W = 1; H = 1;

  get k() { return S * this.zoom; }

  rotPt(x: number, y: number): [number, number] {
    const r = ROTS[this.rot];
    return [r[0] * x + r[1] * y + r[4], r[2] * x + r[3] * y + r[5]];
  }
  unrotPt(rx: number, ry: number): [number, number] {
    // inverse rotation = rotation by (4 - rot)
    const r = ROTS[(4 - this.rot) % 4];
    return [r[0] * rx + r[1] * ry + r[4], r[2] * rx + r[3] * ry + r[5]];
  }
  /** Axis-aligned world rect → axis-aligned rect in rotated space. */
  rotRect(rc: Rect): Rect {
    const [ax, ay] = this.rotPt(rc.x, rc.y), [bx, by] = this.rotPt(rc.x + rc.w, rc.y + rc.h);
    return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
  }

  /** Rotated-space point → screen (CSS px). */
  isoR(rx: number, ry: number, z = 0): [number, number] {
    const k = this.k;
    const [cx, cy] = this.rotPt(this.x, this.y);
    return [this.W / 2 + (rx - cx - (ry - cy)) * k, this.H / 2 + (rx - cx + (ry - cy)) * k / 2 - z * k];
  }
  toScreen(x: number, y: number, z = 0): [number, number] {
    const [rx, ry] = this.rotPt(x, y);
    return this.isoR(rx, ry, z);
  }
  toWorld(sx: number, sy: number): [number, number] {
    const k = this.k;
    const [cx, cy] = this.rotPt(this.x, this.y);
    const u = (sx - this.W / 2) / k, v = (sy - this.H / 2) * 2 / k; // u = drx - dry, v = drx + dry
    const rx = cx + (u + v) / 2, ry = cy + (v - u) / 2;
    return this.unrotPt(rx, ry);
  }
  /** Depth key for painter's sort (bigger = closer to the viewer). */
  depth(x: number, y: number): number {
    const [rx, ry] = this.rotPt(x, y);
    return rx + ry;
  }
  /** Affine world→screen matrix for ctx.setTransform (CSS px; multiply by dpr outside). */
  matrix(): [number, number, number, number, number, number] {
    const r = ROTS[this.rot], k = this.k;
    const [cx, cy] = this.rotPt(this.x, this.y);
    const ox = this.W / 2 - k * (cx - cy), oy = this.H / 2 - (k / 2) * (cx + cy);
    return [
      k * (r[0] - r[2]), (k / 2) * (r[0] + r[2]),
      k * (r[1] - r[3]), (k / 2) * (r[1] + r[3]),
      k * (r[4] - r[5]) + ox, (k / 2) * (r[4] + r[5]) + oy,
    ];
  }
  /** World-space bounding box of what is on screen (plus margin in metres). */
  viewBounds(margin = 0): Rect {
    const pts = [this.toWorld(0, 0), this.toWorld(this.W, 0), this.toWorld(0, this.H), this.toWorld(this.W, this.H)];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return { x: x0 - margin, y: y0 - margin, w: x1 - x0 + 2 * margin, h: y1 - y0 + 2 * margin };
  }
  /** Pan by a screen-space delta (CSS px). */
  panScreen(dx: number, dy: number) {
    const [ax, ay] = this.toWorld(this.W / 2, this.H / 2);
    const [bx, by] = this.toWorld(this.W / 2 - dx, this.H / 2 - dy);
    this.x += bx - ax; this.y += by - ay;
    this.clamp();
  }
  /** Zoom keeping the world point under (sx, sy) fixed. */
  zoomAt(factor: number, sx: number, sy: number) {
    const before = this.toWorld(sx, sy);
    this.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, this.zoom * factor));
    const after = this.toWorld(sx, sy);
    this.x += before[0] - after[0]; this.y += before[1] - after[1];
    this.clamp();
  }
  rotate(dir: 1 | -1) {
    this.rot = (this.rot + dir + 4) % 4;
  }
  clamp() {
    this.x = Math.min(MAP_SIZE, Math.max(0, this.x));
    this.y = Math.min(MAP_SIZE, Math.max(0, this.y));
  }
}
