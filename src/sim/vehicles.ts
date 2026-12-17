// Vehicle movement (§7.2/§7.3): pure-pursuit path following with a turn-rate
// limit (rotation in fixed angle units), acceleration, trailed implements.
// Hired drivers steer like a hand driver: the machine's own turning circle at full lock,
// widened by tyre grip at speed (physics.lateral), and they slow down for turns.
import { MACHINES, OFFROAD_FACTOR, turnRadius } from '../data/machines';
import { ANGLE_UNITS, cross, dot, norm, rot } from './fixed';
import { G, surfaceAt } from './physics';
import type { GameState, Vehicle, Vec } from './state';

export const LOOKAHEAD = 4;
const TURN_SPEED = 6.0, ACCEL = 3.0, BRAKE = 5.0;
/** angle units per radian */
const U_PER_RAD = ANGLE_UNITS / (2 * 3.141592653589793);

export function byId(s: GameState, id: number | undefined): Vehicle | undefined {
  if (id === undefined) return undefined;
  for (const v of s.vehicles) if (v.id === id) return v;
  return undefined;
}

/** What moves a load carrier: a pickup carries its own tub; a trailer goes with the tractor pulling it. */
export function haulerOf(s: GameState, tr: Vehicle): Vehicle | undefined {
  return tr.kind === 'pickup' ? tr : s.vehicles.find(v => v.implement === tr.id);
}
/** Can this hold a load of grain (a trailer, a pickup's tub)? */
export const carriesLoad = (v: Vehicle) => v.kind === 'trailer' || v.kind === 'pickup';
/** What to call it: "trailer" or "tub". */
export const binName = (v: Vehicle) => (v.kind === 'pickup' ? 'tub' : 'trailer');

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
  // a careful driver: no faster than the tyres can hold full lock on this ground
  const r = turnRadius(v.model);
  const aMax = surfaceAt(s, v.pos.x, v.pos.y).lat * G;
  const holdSpeed = Math.sqrt(aMax * r);
  // in the fields (work and headland turns) the tyres' grip counts, as for a hand driver;
  // on roads the driver just takes corners at turn speed (pure pursuit only sees 4 m ahead)
  const inField = (v.path[v.pathIdx]?.s ?? 0) >= 2;
  if (align < 0.7) target = Math.min(target, inField ? holdSpeed : TURN_SPEED);
  else if (inField && (v.path[v.pathIdx]?.s ?? 0) >= 3) target = Math.min(target, holdSpeed);
  if (last) target = Math.min(target, 0.5 + td * 0.9); // ease into the final point
  // the final point is inside the turning circle (e.g. a hitch point beside the tractor): a real
  // driver can't reach it going forward, so back up a little, steering the nose round, then go in
  const sgn = cross(v.dir, want) >= 0 ? 1 : -1;
  const cx = v.pos.x - v.dir.y * sgn * r - t.x, cy = v.pos.y + v.dir.x * sgn * r - t.y;
  const fromCentre = Math.sqrt(cx * cx + cy * cy);
  if (!last) delete v.shunt;
  else if (!v.shunt && fromCentre < r - 0.3 && align < 0.9) v.shunt = true;
  else if (v.shunt && fromCentre > r + 1) delete v.shunt;
  if (v.shunt) target = -1.2;
  const dv = target - v.speed;
  v.speed += dv > 0 ? Math.min(dv, ACCEL * dt) : Math.max(dv, -BRAKE * dt);

  // steer: the turn this tick is distance × curvature, curvature = 1/r at full lock, less if the
  // tyres can't hold it at this speed (same rule as hand driving). Whole angle units only; the
  // remainder carries over so slow turns aren't rounded tighter.
  const sp = v.speed < 0 ? -v.speed : v.speed;
  const kGrip = inField && sp > 0.5 ? aMax / (sp * sp) : 1e9;
  const k = 1 / r < kGrip ? 1 / r : kGrip;
  const budget = (v.turnAcc ?? 0) + sp * dt * k * U_PER_RAD;
  const maxK = Math.floor(budget);
  // (backing up, the wheels point the other way so the nose still swings toward the point)
  let used = 0;
  for (; used < maxK; used++) {
    const next = rot(v.dir, sgn);
    if (dot(next, want) <= dot(v.dir, want)) break;
    v.dir = next;
  }
  // keep the remainder only while still turning
  const acc = used < maxK ? 0 : budget - maxK;
  if (acc > 0) v.turnAcc = acc; else delete v.turnAcc;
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
