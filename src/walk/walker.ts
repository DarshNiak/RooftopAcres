// The farmer on foot (walk mode): where you are, how fast you're going, which way you face. Client-only
// and cosmetic — nothing here touches the farm simulation, so it can never desync co-op or break a save.
// Remove this folder (and the few `walker` lines in main.ts / world.ts / camera.ts) to take the feature out.
import { MAP_SIZE } from '../data/map';
import { sceneryHit } from '../sim/collide';

export const WALK_SPEED = 1.9, RUN_SPEED = 5.4, JUMP_V = 4.6, GRAVITY = 14;
const ACCEL = 22, R = 0.36;

/** A round obstacle (a machine's body circle) the farmer can't walk through. */
export interface Blob { x: number; y: number; r: number }

export class Walker {
  x: number; y: number; z = 0;
  vx = 0; vy = 0; vz = 0;
  /** facing (radians, world: 0 = +x) */
  face = 0;
  /** turn rate (rad/s) for leaning into turns */
  turn = 0;
  grounded = true;
  /** set when the farmer just landed from a jump (for the squash) */
  landed = 0;

  constructor(x: number, y: number, face = Math.PI / 2) { this.x = x; this.y = y; this.face = face; }

  get speed() { return Math.hypot(this.vx, this.vy); }

  /**
   * Step: `ix, iy` is the wanted direction in world metres (length 0..1: a light push walks, a full push
   * runs). `blocked(x, y, r)` says whether a spot is taken (scenery and machines by default).
   */
  step(dt: number, ix: number, iy: number, blocked: (x: number, y: number, r: number) => boolean = sceneryHit) {
    const m = Math.min(1, Math.hypot(ix, iy));
    // a light push walks; past halfway it breaks into a run
    const sp = m < 0.05 ? 0 : m < 0.6 ? WALK_SPEED * (0.35 + 0.65 * m / 0.6) : WALK_SPEED + (RUN_SPEED - WALK_SPEED) * (m - 0.6) / 0.4;
    const tx = m > 0.05 ? ix / m * sp : 0, ty = m > 0.05 ? iy / m * sp : 0;
    const a = Math.min(1, dt * (this.grounded ? ACCEL / Math.max(1, sp) : 3));
    this.vx += (tx - this.vx) * a; this.vy += (ty - this.vy) * a;
    // move, sliding along whatever is in the way
    const nx = this.x + this.vx * dt, ny = this.y + this.vy * dt;
    if (!blocked(nx, ny, R)) { this.x = nx; this.y = ny; }
    else if (!blocked(nx, this.y, R)) { this.x = nx; this.vy *= 0.5; }
    else if (!blocked(this.x, ny, R)) { this.y = ny; this.vx *= 0.5; }
    else { this.vx = 0; this.vy = 0; }
    this.x = Math.max(2, Math.min(MAP_SIZE - 2, this.x)); this.y = Math.max(2, Math.min(MAP_SIZE - 2, this.y));
    // turn to face where we're heading (quick, but not a snap)
    const prev = this.face;
    if (m > 0.05) {
      const want = Math.atan2(ty, tx);
      let d = want - this.face;
      while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      this.face += d * Math.min(1, dt * 12);
    }
    let dTurn = this.face - prev;
    while (dTurn > Math.PI) dTurn -= 2 * Math.PI; while (dTurn < -Math.PI) dTurn += 2 * Math.PI;
    this.turn += (dTurn / Math.max(dt, 1e-3) - this.turn) * Math.min(1, dt * 10);
    // jumping
    this.landed = 0;
    if (!this.grounded) {
      this.vz -= GRAVITY * dt; this.z += this.vz * dt;
      if (this.z <= 0) { this.landed = Math.min(1, -this.vz / JUMP_V); this.z = 0; this.vz = 0; this.grounded = true; }
    }
  }

  jump(): boolean {
    if (!this.grounded) return false;
    this.vz = JUMP_V; this.grounded = false;
    return true;
  }

  /** Put the farmer down at a free spot near (x, y), trying a few rings round it. */
  place(x: number, y: number, blocked: (x: number, y: number, r: number) => boolean = sceneryHit) {
    for (let ring = 0; ring < 6; ring++) for (let k = 0; k < 8; k++) {
      const a = k / 8 * Math.PI * 2, d = ring * 1.2;
      const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
      if (!blocked(px, py, R)) { this.x = px; this.y = py; this.vx = this.vy = this.vz = this.z = 0; this.grounded = true; return; }
    }
    this.x = x; this.y = y;
  }
}

/** Screen-space stick (right, up) → world direction for a camera looking along azimuth `az`. */
export function stickToWorld(sx: number, sy: number, az: number): [number, number] {
  // the camera sits at target + (cos az, sin az)·h, so "up the screen" is (−cos az, −sin az)
  const fx = -Math.cos(az), fy = -Math.sin(az), rx = Math.sin(az), ry = -Math.cos(az);
  return [fx * sy + rx * sx, fy * sy + ry * sx];
}
