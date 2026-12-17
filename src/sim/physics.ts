// Hand-driving physics (M5.5): real masses, engine power, rolling resistance and
// tyre grip by surface, implement draft, brakes that have to stop the whole rig,
// sideways slip, and collisions that bounce and slide along what you hit.
// Cheap (a few dozen flops per driven machine per tick) and deterministic:
// + - * / sqrt only, so every peer computes identical bits (§3.4).
import { MACHINES, type MachineDef } from '../data/machines';
import { inRect, onRoad } from '../data/map';
import { byId } from './vehicles';
import { cellState } from './cells';
import type { GameState, Vec, Vehicle } from './state';

export const G = 9.81;
/** Driveline efficiency: share of rated hp that reaches the wheels. */
export const ETA = 0.8;
/** Grain, seed and goods: kg per litre. */
const KG_PER_L = 0.75;
/** Engine braking + driveline drag when you lift off (m/s²), on top of rolling resistance. */
const ENGINE_BRAKE = 0.8;
/** Below this share of road speed the gearbox gives no more pull (stops "rocket" starts). */
export const LOW_GEAR = 0.35;
/** Draft of a lowered tool: this share of its rated hp at work speed (the drivetrain, sim/drivetrain.ts,
 *  gives a plough or cultivator in the field range all the pull it needs; in the road range it lugs). */
const DRAFT_SHARE: Partial<Record<string, number>> = { plough: 0.6, cultivator: 0.5, mower: 0.12, spreader: 0.1 };

export interface Surface {
  /** rolling-resistance coefficient */ crr: number;
  /** tyre grip (traction and braking) */ mu: number;
  /** sideways grip before the machine slides, as a share of g (also keeps high tractors upright) */ lat: number;
  kind: 'road' | 'grass' | 'soil' | 'loose';
}
const ROAD: Surface = { crr: 0.02, mu: 0.8, lat: 0.42, kind: 'road' };
const GRASS: Surface = { crr: 0.05, mu: 0.6, lat: 0.36, kind: 'grass' };
const SOIL: Surface = { crr: 0.07, mu: 0.55, lat: 0.33, kind: 'soil' };
const LOOSE: Surface = { crr: 0.11, mu: 0.45, lat: 0.28, kind: 'loose' };

/** The pickup on its road tyres (narrow, high pressure): rolls easily and grips like a car on tarmac (0.8 g round a
 *  bend), but sinks into soft ground and slides on it — a tractor's big lugged tyres are the other way round. */
const CAR: Record<Surface['kind'], Surface> = {
  road: { crr: 0.015, mu: 0.85, lat: 0.8, kind: 'road' },
  grass: { crr: 0.06, mu: 0.5, lat: 0.45, kind: 'grass' },
  soil: { crr: 0.09, mu: 0.45, lat: 0.42, kind: 'soil' },
  loose: { crr: 0.15, mu: 0.38, lat: 0.34, kind: 'loose' },
};
/** The ground as this machine's tyres feel it. */
export function tyresOn(model: string, surf: Surface): Surface { return MACHINES[model]?.kind === 'pickup' ? CAR[surf.kind] : surf; }

/** The pickup: kerb mass with a driver and a full tank (kg), the share of it on the rear axle, the share of a load in
 *  the tub that rests on the rear axle (the tub sits behind the axle, so a little more than all of it: it lifts the front),
 *  the height of its centre of mass and its wheelbase (m). */
export const PICKUP = { kerb: 2100, rear: 0.43, bedRear: 1.1, cgH: 0.75, wb: 3.085 };

/** What the tyres are on at (x, y): road, grass, firm soil, or freshly worked loose soil. */
export function surfaceAt(s: GameState, x: number, y: number): Surface {
  for (const f of s.fields) {
    if (!inRect(x, y, f.rect)) continue;
    // worked patch by patch: the ground right here (v0.44)
    let st = f.state;
    if (f.cells) {
      const cols = Math.round(f.rect.w), k = Math.floor(x - f.rect.x), r = Math.floor(y - f.rect.y);
      const c = f.cells[(r < 0 ? 0 : r >= Math.round(f.rect.h) ? Math.round(f.rect.h) - 1 : r) * cols + (k < 0 ? 0 : k >= cols ? cols - 1 : k)];
      if (c !== undefined) st = cellState(f, c);
    }
    return st === 'PLOUGHED' || st === 'CULTIVATED' ? LOOSE : st.startsWith('GRASS') ? GRASS : SOIL;
  }
  return onRoad(x, y, 1) ? ROAD : GRASS;
}

/** Empty mass of a machine (kg). */
export function machineMass(d: MachineDef): number {
  if (d.kind === 'tractor') return 1500 + (d.hp ?? 0) * 45;
  if (d.kind === 'harvester') return 6000 + (d.hp ?? 0) * 25;
  if (d.kind === 'utility') return 7000;
  if (d.kind === 'pickup') return PICKUP.kerb;
  if (d.kind === 'trailer') return 1500 + (d.capacity ?? 0) * 0.25;
  const w = d.width ?? 3;
  return d.tool === 'plough' ? 450 * w : d.tool === 'seeder' || d.tool === 'planter' ? 400 + 300 * w : 300 * w;
}

/** Mass with whatever is on board (kg). */
export function massOf(v: Vehicle): number {
  const d = MACHINES[v.model];
  let m = machineMass(d);
  // a load drags on whoever pulls it (trailers, full hoppers); a combine is built to carry its own tank
  if (v.tank && v.tank.litres > 0 && d.kind !== 'harvester' && (d.capacity ?? d.hopper ?? 0) < 1e8) m += v.tank.litres * KG_PER_L;
  return m;
}

/**
 * Weight on the pickup's driving wheels (kg). In D (2H) only the rear wheels drive: 43% of the truck, nearly all of
 * what's in the tub (and then some), and what accelerating (`acc`, m/s²) shifts back onto them (m·a·h / wheelbase) — so an empty
 * pickup spins its rear wheels on soft ground where a loaded one pulls. In L (4L) all four drive.
 */
export function pickupDriven(v: Vehicle, fourWheel: boolean, acc: number): number {
  const m = massOf(v);
  if (fourWheel) return m;
  const load = m - PICKUP.kerb;
  const shift = m * acc * PICKUP.cgH / PICKUP.wb / G;
  const r = PICKUP.kerb * PICKUP.rear + load * PICKUP.bedRear + shift;
  return r < m * 0.2 ? m * 0.2 : r > m ? m : r;
}

/** Resistance of a lowered tool pulled through the ground (N). */
export function draftOf(t: Vehicle): number {
  const d = MACHINES[t.model];
  if (!t.lowered || !d.hpNeeded || !d.workSpeed) return 0;
  return (DRAFT_SHARE[d.tool ?? ''] ?? 0.3) * d.hpNeeded * 746 * ETA / d.workSpeed;
}

export interface Rig {
  /** whole rig (kg) */ mass: number; /** on the driven wheels (the machine itself) */ driven: number;
  /** whose brakes help */ braked: number; /** tool draft (N) */ draft: number; hp: number; road: number;
}

/** The whole rig a driver controls: machine + what it pulls (a harvester is its own tool). */
export function rigOf(s: GameState, v: Vehicle): Rig {
  const d = MACHINES[v.model];
  const own = massOf(v);
  const i = byId(s, v.implement);
  const im = i ? massOf(i) : 0;
  const tool = v.kind === 'harvester' ? v : i?.kind === 'implement' ? i : undefined;
  // tractor brakes + a little of the trailer's (farm trailer brakes are weak): heavy loads push you on
  return { mass: own + im, driven: own, braked: own + im * 0.3, draft: tool ? draftOf(tool) : 0, hp: d.hp ?? 0, road: d.roadSpeed ?? 6 };
}

/**
 * Longitudinal dynamics for one tick. `target` is the governor speed (throttle × top
 * speed): the engine pulls as hard as power and grip allow to reach it, never past it.
 * `brake` 0..1 is the brake pedal. Returns the new speed (m/s, + forward).
 */
export function longitudinal(sp: number, target: number, brake: number, rig: Rig, surf: Surface, dt: number): number {
  const m = rig.mass;
  const resist = surf.crr * m * G + rig.draft; // always against motion
  const dirn = sp > 0.01 ? 1 : sp < -0.01 ? -1 : 0;
  if (brake > 0 && dirn !== 0) {
    // brakes: grip-limited, only the braked share of the rig's weight helps
    const f = brake * surf.mu * rig.braked * G + resist;
    const dv = f / m * dt;
    return dirn > 0 ? (sp - dv > 0 ? sp - dv : 0) : (sp + dv < 0 ? sp + dv : 0);
  }
  if (target !== 0 && (target > 0 ? sp < target + 0.01 : sp > target - 0.01)) {
    // engine: constant power above the low-gear speed, grip-limited traction
    const vabs = sp < 0 ? -sp : sp;
    const vEff = vabs > rig.road * LOW_GEAR ? vabs : rig.road * LOW_GEAR;
    let f = rig.hp * 746 * ETA / vEff;
    const grip = surf.mu * rig.driven * G; // the machine's own weight on its tyres, not the trailer's
    if (f > grip) f = grip;
    const sgn = target > 0 ? 1 : -1;
    // governor: no more than it takes to reach the target this tick
    const need = (target - sp) * sgn * m / dt + resist * (sp * sgn > 0 ? 1 : -1);
    const drive = f < need ? f : need > 0 ? need : 0;
    const net = drive - resist * (sp * sgn > 0.01 ? 1 : 0);
    const out = sp + sgn * net / m * dt;
    // drag (deep mud, a heavy tool) can stop the rig but never push it backwards against the gas
    return sp * sgn >= 0 && out * sgn < 0 ? 0 : out;
  }
  // coasting / over target: rolling resistance, draft and engine braking
  const dv = (resist / m + ENGINE_BRAKE) * dt;
  if (target !== 0 && dirn === (target > 0 ? 1 : -1)) {
    // above the governor speed (e.g. a tool lowered at road speed): settle down to it
    const t2 = sp - dirn * dv;
    return dirn > 0 ? (t2 < target ? target : t2) : (t2 > target ? target : t2);
  }
  return dirn > 0 ? (sp - dv > 0 ? sp - dv : 0) : dirn < 0 ? (sp + dv < 0 ? sp + dv : 0) : 0;
}

/**
 * Turning with limited grip. `k` is the curvature the front wheels ask for (1/m).
 * Returns the yaw angle to turn this tick and the new sideways slip (m/s, + = left of heading):
 * past the tyres' sideways grip the machine runs wide, and any slip (after a sharp flick,
 * a scrape along a wall, a slippery patch) is scrubbed off by the tyres over a moment.
 */
export function lateral(sp: number, slip: number, k: number, surf: Surface, dt: number): { ang: number; slip: number } {
  const aMax = surf.lat * G;
  const v = sp < 0 ? -sp : sp;
  // understeer: the yaw rate the tyres can actually hold at this speed
  const kGrip = v > 0.5 ? aMax / (v * v) : 1e9;
  const kAbs = k < 0 ? -k : k;
  const kEff = kAbs < kGrip ? k : (k < 0 ? -kGrip : kGrip);
  const want = sp * kEff; // yaw rate (rad/s)
  const ang = want * dt;
  // sideways velocity in the new heading frame: velocity stays put while the body yaws a bit more,
  // then tyre grip scrubs it towards zero
  let lat = slip;
  const scrub = surf.mu * G * dt;
  lat = lat > scrub ? lat - scrub : lat < -scrub ? lat + scrub : 0;
  return { ang, slip: lat };
}

/** Eight unit directions (no trig at runtime). */
const R2 = 0.7071067811865476;
const DIRS: Vec[] = [{ x: 1, y: 0 }, { x: R2, y: R2 }, { x: 0, y: 1 }, { x: -R2, y: R2 }, { x: -1, y: 0 }, { x: -R2, y: -R2 }, { x: 0, y: -1 }, { x: R2, y: -R2 }];

/**
 * Contact normal (unit, pointing away from what was hit) near a point, from which of eight
 * probes around it are blocked. `blocked` tests one probe point. Null if nothing is blocked.
 */
export function contactNormal(x: number, y: number, r: number, blocked: (x: number, y: number) => boolean): Vec | null {
  let nx = 0, ny = 0;
  for (const d of DIRS) if (blocked(x + d.x * r, y + d.y * r)) { nx -= d.x; ny -= d.y; }
  const l = Math.sqrt(nx * nx + ny * ny);
  return l > 1e-9 ? { x: nx / l, y: ny / l } : null;
}

/** Restitution of a hit (how much of the head-on speed bounces back) and scrape friction along it. */
export const RESTITUTION = 0.2;
const SCRAPE = 0.25;

/**
 * Velocity after hitting a surface with normal n: the head-on part bounces back a little,
 * the part along the wall keeps going (minus scrape friction). Returns the new velocity and
 * the impact speed (head-on part only — a graze barely counts).
 */
export function bounce(vx: number, vy: number, n: Vec): { vx: number; vy: number; impact: number } {
  const vn = vx * n.x + vy * n.y;
  if (vn >= 0) return { vx, vy, impact: 0 };
  const tx = vx - vn * n.x, ty = vy - vn * n.y;
  const tl = Math.sqrt(tx * tx + ty * ty);
  const lose = -vn * SCRAPE;
  const keep = tl > lose ? (tl - lose) / tl : 0;
  return { vx: tx * keep - vn * RESTITUTION * n.x, vy: ty * keep - vn * RESTITUTION * n.y, impact: -vn };
}
