// Vehicle movement (§7.2/§7.3): pure-pursuit path following with a turn-rate
// limit (rotation in fixed angle units), acceleration, trailed implements.
import { MACHINES, OFFROAD_FACTOR } from '../data/machines';
import { ANGLE_UNITS, cross, dot, norm, rot } from './fixed';
import type { GameState, Vehicle, Vec } from './state';

export const LOOKAHEAD = 4;
const TURN_SPEED = 6.0, ACCEL = 3.0, BRAKE = 5.0, MIN_RADIUS = 5.0;
/** angle units per radian */
const U_PER_RAD = ANGLE_UNITS / (2 * 3.141592653589793);

export function byId(s: GameState, id: number | undefined): Vehicle | undefined {
  if (id === undefined) return undefined;
  for (const v of s.vehicles) if (v.id === id) return v;
  return undefined;
}

/** Speed the vehicle wants for the current waypoint class. */
function targetSpeed(s: GameState, v: Vehicle): number {
  const def = MACHINES[v.model];
  const road = def.roadSpeed ?? 6;
  const wp = v.path[v.pathIdx];
  if (!wp) return 0;
  const impl = byId(s, v.implement);
  switch (wp.s) {
    case 0: return road;
    case 1: return road * OFFROAD_FACTOR;
    case 2: return impl ? (MACHINES[impl.model].workSpeed || road * OFFROAD_FACTOR) : def.workSpeed || road * OFFROAD_FACTOR;
    default: return TURN_SPEED;
  }
}

/**
 * Advance a driving vehicle along its path for dt seconds.
 * Returns true when it has reached the end of the path.
 */
export function drive(s: GameState, v: Vehicle, dt: number): boolean {
  const n = v.path.length;
  if (!n) { v.speed = 0; return true; }
  // pure pursuit: aim at the first waypoint at least LOOKAHEAD away
  // also skip waypoints already passed (prevents orbiting a point inside the turning circle)
  while (v.pathIdx < n - 1) {
    const p = v.path[v.pathIdx];
    const dx = p.x - v.pos.x, dy = p.y - v.pos.y;
    if (dx * dx + dy * dy <= LOOKAHEAD * LOOKAHEAD) { v.pathIdx++; continue; }
    const q = v.path[v.pathIdx + 1];
    const sx = q.x - p.x, sy = q.y - p.y;
    // passed if we're beyond p along the path direction and closer to the next point
    const ex = q.x - v.pos.x, ey = q.y - v.pos.y;
    if (-dx * sx - dy * sy > 0 && ex * ex + ey * ey < dx * dx + dy * dy + sx * sx + sy * sy) { v.pathIdx++; continue; }
    break;
  }
  const t = v.path[v.pathIdx];
  const tx = t.x - v.pos.x, ty = t.y - v.pos.y;
  const td = Math.sqrt(tx * tx + ty * ty);
  const last = v.pathIdx === n - 1;
  if (last && td < 0.8) { v.speed = 0; return true; }

  const want = td > 1e-9 ? { x: tx / td, y: ty / td } : v.dir;
  const align = dot(v.dir, want);
  let target = targetSpeed(s, v);
  if (align < 0.7) target = Math.min(target, TURN_SPEED);
  if (last) target = Math.min(target, 0.5 + td * 0.9); // ease into the final point
  const dv = target - v.speed;
  v.speed += dv > 0 ? Math.min(dv, ACCEL * dt) : Math.max(dv, -BRAKE * dt);

  // steer: rotate toward `want` by at most maxK angle units this tick
  const maxK = Math.max(1, Math.floor(Math.max(v.speed, 1) * dt / MIN_RADIUS * U_PER_RAD + 0.5));
  const sgn = cross(v.dir, want) >= 0 ? 1 : -1;
  for (let k = 0; k < maxK; k++) {
    const next = rot(v.dir, sgn);
    if (dot(next, want) <= dot(v.dir, want)) break;
    v.dir = next;
  }
  v.pos = { x: v.pos.x + v.dir.x * v.speed * dt, y: v.pos.y + v.dir.y * v.speed * dt };
  return false;
}

/** Keep a trailed implement behind its tractor (simple articulation). */
/** cos of the sharpest hitch angle (≈ 80°) and its sine. */
const JACKKNIFE = 0.17, JACK_S = 0.9854440623; // sqrt(1 - 0.17²)

export function pullImplement(s: GameState, tractor: Vehicle) {
  const impl = byId(s, tractor.implement);
  if (!impl) return;
  const tl = MACHINES[tractor.model].length, il = MACHINES[impl.model].length;
  const hitch = { x: tractor.pos.x - tractor.dir.x * tl / 2, y: tractor.pos.y - tractor.dir.y * tl / 2 };
  let d = norm({ x: hitch.x - impl.pos.x, y: hitch.y - impl.pos.y });
  // hand driving: the drawbar stops it folding into the tractor (jackknife) past ~80°
  const c = d.x * tractor.dir.x + d.y * tractor.dir.y;
  if (tractor.drive && c < JACKKNIFE) {
    const side = -d.x * tractor.dir.y + d.y * tractor.dir.x >= 0 ? 1 : -1;
    d = { x: tractor.dir.x * JACKKNIFE - tractor.dir.y * side * JACK_S, y: tractor.dir.y * JACKKNIFE + tractor.dir.x * side * JACK_S };
  }
  impl.dir = d;
  impl.pos = { x: hitch.x - d.x * (il / 2 + 0.4), y: hitch.y - d.y * (il / 2 + 0.4) };
  impl.speed = tractor.speed;
}

/** Distance from tractor centre to the working centre of an implement it pulls. */
export function trailOf(tractorModel: string, implModel: string): number {
  return MACHINES[tractorModel].length / 2 + 0.4 + MACHINES[implModel].length / 2;
}

/** Snap an implement onto a tractor (tractor already at the hitch point). */
export function attach(s: GameState, tractor: Vehicle, impl: Vehicle) {
  tractor.implement = impl.id;
  impl.attachedTo = tractor.id;
  impl.mode = 'driving';
  pullImplement(s, tractor);
}
export function detach(s: GameState, tractor: Vehicle) {
  const impl = byId(s, tractor.implement);
  tractor.implement = undefined;
  if (!impl) return;
  impl.attachedTo = undefined;
  impl.mode = 'parked';
  impl.lowered = false;
  impl.speed = 0;
  impl.parkedTick = s.tick;
}

/** Point where a tractor must stand (facing `home.d`) to hitch the implement parked there. */
export function hitchPoint(tractorModel: string, impl: Vehicle): { pos: Vec; dir: Vec } {
  const d = impl.dir;
  const off = MACHINES[tractorModel].length / 2 + 0.4 + MACHINES[impl.model].length / 2;
  return { pos: { x: impl.pos.x + d.x * off, y: impl.pos.y + d.y * off }, dir: { x: d.x, y: d.y } };
}
