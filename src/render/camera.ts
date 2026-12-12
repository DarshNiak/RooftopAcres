// 3D orbit camera (§22.2, 3D renderer). Keeps the old iso camera's interface so
// input, HUD and juice code are unchanged: (x, y) is the world point the camera
// looks at, `zoom` sets the distance, `rot` steps the view in 90° turns (animated).
// World metres map to three.js as (x, height, y): +X east, +Y up, +Z south.
import { PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from 'three';
import { MAP_SIZE, type Rect } from '../data/map';

export const ZOOM_MIN = 0.3, ZOOM_MAX = 5;
const FOV = 34;
const BASE_DIST = 210; // metres from the target at zoom 1

const ground = new Plane(new Vector3(0, 1, 0), 0);
const ray = new Raycaster();
const ndc = new Vector2();
const tmp = new Vector3();

/** How far the chase camera draws (m); fog fades out before it. */
export const CHASE_FAR = 430;

export class Camera {
  x = 470; y = 730;
  zoom = 1;
  /** target view step 0..3 (90° each); the shown yaw glides toward it */
  rot = 0;
  /** continuous yaw in quarter turns (follows `rot`) */
  yaw = 0;
  W = 1; H = 1;
  /** chase view while hand driving (§1a.2): azimuth of the camera around the target (radians), null = orbit view */
  chaseAz: number | null = null;
  chaseDist = 30;
  /** extra look-around angle from dragging in the chase view; springs back */
  chaseLook = 0;
  /** walk mode: following the farmer on foot from this distance (m); null = not walking */
  walkDist: number | null = null;
  /** following a vehicle (or driving): zoom keeps it centred instead of zooming toward the pointer */
  tracking = false;
  private key = '';
  readonly three = new PerspectiveCamera(FOV, 1, 1, 4000);

  get dist() { return this.chaseAz !== null ? this.chaseDist : this.walkDist ?? BASE_DIST / this.zoom; }
  /** Pitch above the horizon: steeper when far out, lower when close in. */
  get pitch() {
    if (this.chaseAz !== null) return (15 + this.chaseDist * 0.3) * Math.PI / 180;
    if (this.walkDist !== null) return Math.min(56, 38 + this.walkDist * 0.35) * Math.PI / 180;
    const t = Math.min(1, Math.max(0, (this.zoom - 0.3) / (ZOOM_MAX - 0.3)));
    return (56 - 22 * Math.sqrt(t)) * Math.PI / 180;
  }
  /** Approx. screen pixels per metre at the target (kept for sizing 2D overlays). */
  get k() { return this.H / (2 * this.dist * Math.tan((FOV / 2) * Math.PI / 180)); }

  setSize(W: number, H: number) { this.W = W; this.H = H; this.three.aspect = W / Math.max(1, H); this.sync(); }

  /** Animate yaw toward the chosen step. Returns true while moving. */
  update(dt: number): boolean {
    let d = this.rot - this.yaw;
    if (d > 2) d -= 4; else if (d < -2) d += 4;
    if (Math.abs(d) < 0.001) { if (this.yaw !== this.rot) { this.yaw = this.rot; this.sync(); } return false; }
    this.yaw += d * Math.min(1, dt * 7);
    this.yaw = (this.yaw + 4) % 4;
    this.sync();
    return true;
  }

  /** Place the three.js camera from (x, y, zoom, yaw). */
  private keyNow() { return `${this.x}|${this.y}|${this.zoom}|${this.yaw}|${this.W}|${this.H}|${this.chaseAz}|${this.chaseDist}|${this.chaseLook}|${this.walkDist}`; }
  sync() {
    this.key = this.keyNow();
    const c = this.three;
    // rot 0 looks from the south-east (like the old iso view); each step turns 90°
    const chase = this.chaseAz !== null;
    const az = chase ? this.chaseAz! + this.chaseLook : Math.PI / 4 - this.yaw * Math.PI / 2;
    const p = this.pitch, d = this.dist;
    const h = Math.cos(p) * d;
    c.position.set(this.x + Math.cos(az) * h, Math.sin(p) * d + (chase ? 1.5 : 0), this.y + Math.sin(az) * h);
    c.lookAt(this.x, chase ? 1.6 : this.walkDist !== null ? 0.8 : 0, this.y);
    // the chase view looks along the ground: draw ~420 m (fogged out) so far chunks are culled
    c.near = Math.max(0.5, d * 0.02); c.far = chase ? CHASE_FAR : d * 6 + 2500;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }

  /** Re-place the camera if x / y / zoom were set directly since the last sync. */
  private ensure() { if (this.key !== this.keyNow()) this.sync(); }
  toScreen(x: number, y: number, z = 0): [number, number] {
    this.ensure();
    tmp.set(x, z, y).project(this.three);
    return [(tmp.x + 1) / 2 * this.W, (1 - tmp.y) / 2 * this.H];
  }
  /** Is a world point in front of the camera? */
  inFront(x: number, y: number, z = 0): boolean {
    this.ensure();
    tmp.set(x, z, y).project(this.three);
    return tmp.z > -1 && tmp.z < 1;
  }
  /** Screen point → ground point (metres). Above the horizon it clamps far away. */
  toWorld(sx: number, sy: number): [number, number] {
    this.ensure();
    ndc.set((sx / this.W) * 2 - 1, -(sy / this.H) * 2 + 1);
    ray.setFromCamera(ndc, this.three);
    const hit = ray.ray.intersectPlane(ground, tmp);
    if (!hit || hit.distanceTo(this.three.position) > this.dist * 5) {
      const d = ray.ray.direction;
      const l = Math.hypot(d.x, d.z) || 1;
      return [this.three.position.x + d.x / l * this.dist * 4, this.three.position.z + d.z / l * this.dist * 4];
    }
    return [hit.x, hit.z];
  }
  viewBounds(margin = 0): Rect {
    const pts = [this.toWorld(0, 0), this.toWorld(this.W, 0), this.toWorld(0, this.H), this.toWorld(this.W, this.H)];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return { x: x0 - margin, y: y0 - margin, w: x1 - x0 + 2 * margin, h: y1 - y0 + 2 * margin };
  }
  /** Pan by a screen-space drag (CSS px): the ground under the finger stays under it. */
  panScreen(dx: number, dy: number) {
    if (this.chaseAz !== null) { this.chaseLook = Math.max(-Math.PI, Math.min(Math.PI, this.chaseLook - dx * 0.006)); this.sync(); return; }
    const cx = this.W / 2, cy = this.H * 0.55;
    const [ax, ay] = this.toWorld(cx, cy);
    const [bx, by] = this.toWorld(cx - dx, cy - dy);
    this.x += bx - ax; this.y += by - ay;
    this.clamp(); this.sync();
  }
  zoomAt(factor: number, sx: number, sy: number) {
    if (this.chaseAz !== null) { this.chaseDist = Math.min(70, Math.max(11, this.chaseDist / factor)); this.sync(); return; }
    if (this.walkDist !== null) { this.walkDist = Math.min(60, Math.max(6, this.walkDist / factor)); this.sync(); return; }
    const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, this.zoom * factor));
    // following a machine: zoom in / out on it, it stays centred
    if (this.tracking) { this.zoom = z; this.sync(); return; }
    // otherwise the ground under the pointer stays under it
    const before = this.toWorld(sx, sy);
    this.zoom = z;
    this.sync();
    const after = this.toWorld(sx, sy);
    this.x += before[0] - after[0]; this.y += before[1] - after[1];
    this.clamp(); this.sync();
  }
  rotate(dir: 1 | -1) { this.rot = (this.rot + dir + 4) % 4; }
  clamp() {
    this.x = Math.min(MAP_SIZE, Math.max(0, this.x));
    this.y = Math.min(MAP_SIZE, Math.max(0, this.y));
  }
}
