// Drivetrain (hand driving): a diesel engine with a real torque curve, a gearbox with a road range
// (D), a field range (L) and reverse, an automatic powershift that changes gear by revs and load,
// a clutch that slips while pulling away, engine braking, and a power take-off that loads the engine
// while a mower, seeder or combine header runs. The pedal still asks for a ground speed (pedal × top
// speed, as cruise control expects); what the engine and gears can give decides how quickly — or
// whether — the machine gets there.
//
// Overload it (a plough in the road range, a full trailer on ploughed land in D) and the engine lugs:
// full torque, revs sagging under the torque peak, the machine crawling or standing. Sim/engine.ts
// turns lugging a heavy tool in D into strain and a blown engine; the sound and smoke follow it too.
//
// Combines drive hydrostatically: no gear steps, the engine holds its revs and the pump trades speed
// for pull.
//
// The pickup is a road vehicle: a 2.8 L turbo diesel with its real torque curve, a torque converter (it
// slips and multiplies torque pulling away, a lock-up clutch ties the engine to the wheels when cruising),
// a six-speed automatic with a car's shift map and kickdown, a turbo that needs a moment to build boost,
// air drag, and part-time four-wheel drive: D is rear-wheel drive (2H), L is four-wheel drive low range (4L).
// Deterministic: + - * / and comparisons only, so every phone computes the same bits.
import { MACHINES, type ToolType } from '../data/machines';
import type { Gear } from './state';

const G = 9.81;
/** Driveline efficiency (engine flywheel → tyres). */
export const ETA = 0.8;
/** rad/s per rpm (2π/60). */
const W = 0.10471975511965977;
/** After a gear change, a moment before the box may change again (s): no hunting between two gears. */
const SETTLE = 0.4;
/** Friction in the driveline and tyres when nothing pushes (m/s²). */
const DRIVELINE_DRAG = 0.3;
/** Combines: how briskly the hydrostat lets the machine speed up (m/s²). */
const HYDRO_ACC = 1.0;

/** How an engine and gearbox are built. Gears are given as the ground speed (m/s) at rated revs. */
export interface Spec {
  idle: number; rated: number; peak: number; hi: number;
  /** torque at rated revs and at the torque peak (Nm) */ tRated: number; tPeak: number;
  /** flywheel and engine inertia (kg m²) */ inertia: number;
  road: number[]; field: number[]; rev: number;
  /** a gear change takes this long (s), and lets this share of the torque through meanwhile (a powershift 0.35, Old Rusty's crash box less) */
  shiftT: number; shiftTq: number;
  /** hydrostatic drive (combines): no gear steps */
  hydro: boolean;
  /** full-load torque as points (rpm, Nm) — a real engine's curve — instead of the farm diesel's parabola */
  curve?: [number, number][];
  /** torque converter automatic (the pickup): stall revs, torque ratio at stall, the first gear (index) with lock-up */
  tc?: { stall: number; tr: number; lockGear: number };
  /** air drag ½·ρ·Cd·A (N per (m/s)²) */
  aero?: number;
}

/** The engine as it runs right now (kept on the driven machine; not part of the farm check). */
export interface Eng {
  rpm: number;
  /** gear index in the current range */ gi: number;
  /** 'D' road range, 'L' field range, 'R' reverse, 'N' neutral */ range: 'D' | 'L' | 'R' | 'N';
  /** seconds left of the gear change (the last SETTLE of it is the box settling) */ shift: number;
  /** share of full-load torque in use 0..1 */ load: number;
  /** lugging 0..1 (eased): full load with the revs below the torque peak, the machine unable to keep going */ lug: number;
  /** the clutch is slipping (pulling away) */ slip: boolean;
  /** last step's acceleration along the drive (m/s²): the box changes down only when the rig is slowing */ acc: number;
}

const cache = new Map<string, Spec>();

/** The pickup's 2.8 L four-cylinder turbo diesel at full load: 500 Nm from 1 600 to 2 800 rpm, 150 kW (201 hp) at
 *  3 400 rpm, the fuel cut off at 4 400. Off boost, low down, it has little more than half of that. */
const PICKUP_CURVE: [number, number][] = [[500, 0], [750, 230], [1000, 300], [1200, 370], [1400, 450], [1600, 500], [2800, 500],
  [3000, 477], [3400, 421], [3800, 345], [4200, 200], [4400, 0]];
/** Its six-speed automatic, reverse, final drive, rolling radius of its 265/65 R17 tyres (m) and the low range of its transfer case. */
const AT6 = [3.6, 2.09, 1.488, 1.0, 0.687, 0.58], AT_REV = 3.732, FINAL = 3.909, TYRE_R = 0.375, LOW_RANGE = 2.566;
function pickupSpec(): Spec {
  const rated = 3400, at = rated * W * TYRE_R / FINAL; // ground speed (m/s) at rated revs in a 1:1 gear
  return {
    idle: 750, rated, peak: 2200, hi: 4400, tRated: 421, tPeak: 500, inertia: 0.25,
    road: AT6.map(r => at / r), field: AT6.map(r => at / r / LOW_RANGE), rev: at / AT_REV,
    // a converter automatic changes gear smoothly: a short torque dip, no clunk
    shiftT: 0.35, shiftTq: 0.6, hydro: false,
    curve: PICKUP_CURVE, tc: { stall: 2200, tr: 1.9, lockGear: 2 },
    // ½ × air 1.2 kg/m³ × Cd 0.42 × frontal area 2.75 m²
    aero: 0.5 * 1.2 * 0.42 * 2.75,
  };
}

/** Engine and gearbox of a model (built once). */
export function specOf(model: string): Spec {
  const hit = cache.get(model);
  if (hit) return hit;
  const d = MACHINES[model];
  if (d?.kind === 'pickup') { const p = pickupSpec(); cache.set(model, p); return p; }
  const hp = d?.hp ?? 100, road = d?.roadSpeed ?? 8;
  const old = model === 't_rusty', hydro = d?.kind === 'harvester';
  const big = hp >= 200;
  const idle = old ? 650 : hydro ? 900 : 800;
  const rated = old ? 1800 : big ? 2000 : 2200;
  const peak = old ? 1250 : rated * 0.68;
  const rise = old ? 0.2 : hydro ? 0.3 : big ? 0.4 : 0.35;
  const tRated = hp * 745.7 / (rated * W);
  // the road range starts tall (pulling away slips the clutch); the field range spans a crawl to a brisk trot
  const roadR = old ? [0.72, 0.86, 1] : [0.68, 0.79, 0.9, 1];
  const fieldR = old ? [0.18, 0.27, 0.38, 0.5, 0.62] : [0.16, 0.22, 0.29, 0.37, 0.46, 0.56, 0.64];
  const s: Spec = {
    idle, rated, peak, hi: rated * 1.07, tRated, tPeak: tRated * (1 + rise),
    inertia: old ? 1.1 : 0.4 + hp * 0.004,
    road: roadR.map(f => f * road), field: fieldR.map(f => f * road), rev: 3.4,
    shiftT: old ? 0.3 : 0.22, shiftTq: old ? 0.25 : 0.35, hydro,
  };
  cache.set(model, s);
  return s;
}

/** Full-load torque at these revs (Nm): rises to the peak, falls to rated, then the governor cuts it to nothing at high idle. */
export function torqueAt(s: Spec, rpm: number): number {
  if (s.curve) {
    const c = s.curve;
    if (rpm <= c[0][0] || rpm >= c[c.length - 1][0]) return 0;
    for (let i = 1; i < c.length; i++) if (rpm <= c[i][0]) return c[i - 1][1] + (c[i][1] - c[i - 1][1]) * (rpm - c[i - 1][0]) / (c[i][0] - c[i - 1][0]);
    return 0;
  }
  if (rpm <= s.idle * 0.5 || rpm >= s.hi) return 0;
  if (rpm >= s.rated) return s.tRated * (s.hi - rpm) / (s.hi - s.rated);
  const a = (s.tPeak - s.tRated) / ((s.rated - s.peak) * (s.rated - s.peak));
  const x = rpm - s.peak;
  // a flatter curve below the peak (diesels hold their torque low down)
  const t = s.tPeak - (x < 0 ? a * 0.6 : a) * x * x;
  return t > 0 ? t : 0;
}

/** Power a running tool takes from the engine through the PTO (W), as a share of what the tool needs. */
const PTO_SHARE: Partial<Record<ToolType, number>> = { mower: 0.55, seeder: 0.2, planter: 0.25, spreader: 0.15, harvester: 0.45, baler: 0.5, forage: 0.6 };
export function ptoPower(tool: ToolType | undefined, hpNeeded: number): number {
  return tool && PTO_SHARE[tool] ? PTO_SHARE[tool]! * hpNeeded * 745.7 : 0;
}

/** A gear change is going through right now (the drive half let go): the sound dips, the box clunks. */
export function shifting(e: Eng): boolean { return e.shift > SETTLE; }

export function newEng(s: Spec): Eng { return { rpm: s.idle, gi: 0, range: 'D', shift: 0, load: 0.1, lug: 0, slip: true, acc: 0 }; }

const RANGES: Eng['range'][] = ['D', 'L', 'R', 'N'];
/** The engine as numbers for a guest's pose (live sessions): every copy of the farm then holds the same engine. */
export function engToPose(e: Eng): number[] {
  return [e.rpm, e.gi, RANGES.indexOf(e.range), e.load, e.lug, e.slip ? 1 : 0, e.shift, e.acc];
}
/** …and back (undefined when the pose has none, or nonsense). */
export function engFromPose(p: number[], at: number): Eng | undefined {
  if (p.length < at + 8) return undefined;
  const [rpm, gi, r, load, lug, slip, shift, acc] = p.slice(at, at + 8);
  if (!(rpm >= 0 && rpm < 5000 && gi >= 0 && gi < 12 && r >= 0 && r < 4 && load >= 0 && load <= 1 && lug >= 0 && lug <= 1
    && shift > -2 && shift < 3 && acc > -100 && acc < 100)) return undefined;
  return { rpm, gi: Math.round(gi), range: RANGES[Math.round(r)], load, lug, slip: slip > 0.5, shift, acc };
}

const clamp01 = (x: number) => x < 0 ? 0 : x > 1 ? 1 : x;
const ease = (from: number, to: number, dt: number, tau: number) => from + (to - from) * (dt >= tau ? 1 : dt / tau);

export interface Load {
  /** whole rig mass (kg), what rests on the driven tyres (kg), what the brakes act on (kg) */
  mass: number; driven: number; braked: number;
  /** resistance of a tool in the ground, a mud hole… (N) */ draft: number;
  /** power the PTO draws (W) */ pto: number;
}
export interface Ground { crr: number; mu: number }

function gearsOf(s: Spec, range: Eng['range']): number[] { return range === 'R' ? [s.rev] : range === 'L' ? s.field : s.road; }

/** On a change of range, the gear that suits the speed. */
function gearForSpeed(gears: number[], v: number): number {
  for (let i = 0; i < gears.length; i++) if (gears[i] * 0.95 >= v) return i;
  return gears.length - 1;
}

/**
 * One step of the drivetrain. `target` is the ground speed asked for (m/s, + forward, − reverse; 0 = off
 * the gas), `brake` 0..1 the brake pedal (against the motion), `box` the selector (D / L / R / N), `rev`
 * the pedal 0..1 (for revving in neutral). Updates `e` and returns the new speed.
 */
export function driveStep(sp: number, target: number, brake: number, box: Gear, rev: number,
  e: Eng, s: Spec, L: Load, g: Ground, dt: number): number {
  const m = L.mass;
  const resist = s.aero ? g.crr * m * G + L.draft + s.aero * sp * sp : g.crr * m * G + L.draft;
  const grip = g.mu * L.driven * G;
  const span = s.rated - s.idle;
  const ptoOn = L.pto > 0;

  // ---- neutral: the pedal revs the engine, nothing reaches the wheels
  if (box === 'N') {
    e.range = 'N'; e.slip = true; e.shift = 0;
    const want = s.idle + rev * (s.hi - s.idle);
    e.load = want > e.rpm + 60 ? 0.3 + 0.5 * rev : 0.06 + (ptoOn ? 0.3 : 0);
    e.rpm = ease(e.rpm, want, dt, want > e.rpm ? 0.35 : 0.6);
    e.lug = ease(e.lug, 0, dt, 0.4);
    return coast(sp, (resist / m + (s.tc ? CAR_DRAG : DRIVELINE_DRAG)) * dt);
  }

  const range: Eng['range'] = target < 0 ? 'R' : box === 'L' ? 'L' : 'D';
  const sgn = range === 'R' ? -1 : 1;
  const gears = gearsOf(s, range);
  const v = sp * sgn > 0 ? sp * sgn : 0; // speed along the way the box drives
  if (e.range !== range) {
    // a new range: the gear that suits the speed (standing, the box picks its starting gear below)
    e.range = range; e.gi = gearForSpeed(gears, v); e.shift = v > 0.3 ? s.shiftT + SETTLE : 0;
  }
  if (e.gi >= gears.length) e.gi = gears.length - 1;

  // ---- braking: the brakes stop the rig; the clutch lets go as the revs fall to idle
  if (brake > 0 && (sp > 0.01 || sp < -0.01)) {
    const f = brake * g.mu * L.braked * G + resist;
    const out = coast(sp, f / m * dt);
    follow(e, s, gears, out * sgn > 0 ? out * sgn : 0, dt);
    e.load = 0.05; e.lug = ease(e.lug, 0, dt, 0.4);
    return out;
  }

  if (s.hydro) return hydroStep(sp, target, e, s, L, g, dt, resist, grip, range, sgn, v);
  if (s.tc) return tcStep(sp, target, e, s, L, dt, resist, grip, range, sgn, v, gears);

  const vt = target * sgn; // asked-for speed along the drive direction (0 = off the gas)
  const d = vt > 0 ? clamp01((vt - v) / (0.25 * vt > 0.6 ? 0.25 * vt : 0.6)) : 0;
  if (e.shift > 0) e.shift -= dt;

  // ---- the automatic box: up as the revs rise (later when you want to go or it's working hard),
  // down when they sag or the engine lugs; standing, it picks the gear to pull away in
  if (vt <= 0 && e.gi > 0 && e.shift <= 0 && s.rated * v / gears[e.gi] < s.idle + 0.2 * span) { e.gi--; e.shift = s.shiftT + SETTLE; }
  if (vt > 0) {
    const eff = Math.max(d, e.load > 0.85 ? (e.load - 0.85) / 0.15 : 0, ptoOn ? 1 : 0);
    const rw = (i: number) => s.rated * v / gears[i];
    const k = (i: number) => ETA * s.rated * W / gears[i];
    if (v < 0.3) {
      // pull away in the highest of the first few gears that still accelerates the rig briskly
      const launch = s.idle + 0.5 * span;
      let best = 0;
      const top = range === 'L' ? 2 : 0;
      for (let i = top; i > 0; i--) if (torqueAt(s, launch) * k(i) * 0.75 >= resist + m * 0.5) { best = i; break; }
      if (best !== e.gi) { e.gi = best; e.shift = 0; }
    } else if (e.shift <= 0) {
      const up = s.idle + (0.5 + 0.42 * eff) * span, dn = s.idle + (0.12 + 0.22 * eff) * span;
      const i = e.gi, ptoT = L.pto / (W * s.rated);
      // what's left of the speed once the change is through (an old box pulls little meanwhile)
      const after = v - resist / m * s.shiftT * (1 - s.shiftTq);
      const rwAfter = i < gears.length - 1 ? s.rated * (after > 0 ? after : 0) / gears[i + 1] : 0;
      // pulling hard, change up where the next gear (once the change is through) pulls the rig on harder than this one
      // still does — late on a heavy load, early when there's power to spare
      const accIn = (j: number, r: number) => {
        let f = (torqueAt(s, r) - ptoT) * k(j); if (f > grip) f = grip;
        const sw = s.rated * W / gears[j];
        return (f - resist) / (m + s.inertia * sw * sw);
      };
      const next = i + 1 < gears.length ? accIn(i + 1, rwAfter) : 0;
      const better = eff <= 0.5 || rw(i) >= s.rated * 1.02 || next >= accIn(i, rw(i)) * 0.95;
      // up: the revs are high and the next gear still pulls the load on (with some to spare unless it's on the governor already)
      if (i < gears.length - 1 && rw(i) > up && rwAfter >= s.idle * 1.15 && better
        && next >= (eff > 0.5 && rw(i) < s.rated * 1.02 ? 0.1 : 0.03)) { e.gi = i + 1; e.shift = s.shiftT + SETTLE; }
      // down: the revs sag while the rig slows (not while it's gathering speed), or the engine lugs;
      // never while the clutch still slips: pulling away is the clutch's job, not the box's
      else if (i > 0 && rw(i) >= s.idle * 1.08 && e.acc < 0.05
        && (rw(i) < dn || (e.lug > 0.3 && rw(i - 1) < s.rated * 0.98))) { e.gi = i - 1; e.shift = s.shiftT + SETTLE; }
    }
  }

  const V = gears[e.gi], k = ETA * s.rated * W / V;
  const rw = s.rated * v / V, lock = s.idle * 1.08;
  const changing = e.shift > SETTLE;
  // ---- engine revs: tied to the wheels once the clutch is home; slipping, the engine sits at its pull-away revs
  const launchRpm = s.idle + (0.2 + 0.4 * Math.max(d, e.load, ptoOn ? 0.9 : 0)) * span;
  if (rw >= lock && !changing) { e.slip = false; e.rpm = rw; }
  else if (rw >= lock) { e.slip = false; e.rpm = ease(e.rpm, rw, dt, s.shiftT * 0.5); }
  else { e.slip = true; e.rpm = ease(e.rpm, vt > 0 ? launchRpm : s.idle, dt, 0.3); }
  const full = torqueAt(s, e.rpm);
  const ptoT = ptoOn ? L.pto / (W * (e.rpm > s.idle ? e.rpm : s.idle)) : 0;
  const spare = full - ptoT > 0 ? full - ptoT : 0;
  const engage = e.slip ? clamp01((e.rpm - s.idle) / (launchRpm - s.idle + 40)) : 1;
  const through = (changing ? s.shiftTq : 1) * engage;
  let fMax = spare * k * through;
  if (fMax > grip) fMax = grip;
  // the engine's own inertia, felt through the gears (low gears feel it most)
  const me = m + (e.slip ? 0 : s.inertia * (s.rated * W / V) * (s.rated * W / V));

  let out: number, drive = 0;
  if (vt > 0 && v <= vt + 0.01) {
    // governor: as much torque as it takes to reach the asked-for speed, no more than there is
    const need = (vt - v) * me / dt + resist;
    drive = need < fMax ? (need > 0 ? need : 0) : fMax;
    const net = v > 0.01 ? drive - resist : (drive > resist ? drive - resist : 0);
    let nv = v + net / me * dt;
    if (nv < 0) nv = 0;
    out = nv * sgn;
    // (rolling the wrong way, e.g. after a bounce: drag it to a stop first)
    if (sp * sgn < -0.01) out = coast(sp, (resist / m + DRIVELINE_DRAG) * dt);
  } else {
    // off the gas, or faster than asked: engine braking in gear (strong in low gears), drag otherwise
    const eb = e.slip ? 0 : s.tRated * (0.1 + 0.12 * e.rpm / s.rated) * k;
    const dv = ((resist + eb) / me + DRIVELINE_DRAG) * dt;
    if (vt > 0) { const t2 = v - dv; out = (t2 < vt ? vt : t2) * sgn; }
    else out = coast(sp, dv);
  }
  // load: the torque in use (the PTO's share included) against the engine's peak — how hard it works
  const used = (through > 0 ? drive / (k * through) : 0) + ptoT;
  const pushing = vt > 0 && v <= vt + 0.01;
  e.load = pushing ? clamp01(used / s.tPeak) : ptoOn ? clamp01(ptoT / s.tPeak) : 0.02;
  const nvAbs = out * sgn > 0 ? out * sgn : 0;
  e.acc = (nvAbs - v) / dt;
  if (!e.slip && !changing) e.rpm = s.rated * nvAbs / V > s.idle * 0.6 ? s.rated * nvAbs / V : e.rpm;
  // lugging: all the torque there is and the rig hardly getting going — the revs sagging under the peak,
  // or the clutch slipping on and on to drag the load away (riding the clutch in too tall a gear)
  const sat = pushing && fMax < grip && drive >= fMax * 0.99;
  const accNow = (drive - resist) / me;
  const lugNow = sat && d > 0.3 && (e.slip ? accNow < 0.25 : accNow < 0.15 && e.rpm < s.peak);
  e.lug = ease(e.lug, lugNow ? 1 : 0, dt, lugNow ? 0.4 : 0.6);
  return out;
}

/** Hydrostatic drive (combines): the engine holds its revs, the pump trades speed for pull; no steps. */
function hydroStep(sp: number, target: number, e: Eng, s: Spec, L: Load, g: Ground, dt: number,
  resist: number, grip: number, range: Eng['range'], sgn: number, v: number): number {
  const m = L.mass, span = s.rated - s.idle, ptoOn = L.pto > 0;
  const vt = target * sgn;
  const d = vt > 0 ? clamp01((vt - v) / (0.25 * vt > 0.6 ? 0.25 * vt : 0.6)) : 0;
  e.gi = 0; e.shift = 0; e.slip = false;
  const want = ptoOn ? s.rated : s.idle + (0.25 + 0.7 * Math.max(d, e.load)) * span;
  const droop = e.lug > 0 ? e.lug * (s.rated - s.peak) * 0.7 : 0;
  e.rpm = ease(e.rpm, want - droop, dt, 0.5);
  const full = torqueAt(s, e.rpm), ptoT = ptoOn ? L.pto / (W * e.rpm) : 0;
  const pav = (full - ptoT > 0 ? full - ptoT : 0) * e.rpm * W * 0.75;
  // the field range lets the pump push harder at a crawl
  const vMin = (range === 'L' ? 0.2 : 0.4) * (s.road[s.road.length - 1] || 7);
  let fMax = pav / (v > vMin ? v : vMin);
  if (fMax > grip) fMax = grip;
  let out: number, drive = 0;
  if (vt > 0 && v <= vt + 0.01) {
    // the hydrostat strokes up at its own pace: no harder than about 1 m/s² whatever the engine has
    const need = (vt - v < HYDRO_ACC * dt ? vt - v : HYDRO_ACC * dt) * m / dt + resist;
    drive = need < fMax ? (need > 0 ? need : 0) : fMax;
    const net = v > 0.01 ? drive - resist : (drive > resist ? drive - resist : 0);
    let nv = v + net / m * dt; if (nv < 0) nv = 0;
    out = sp * sgn < -0.01 ? coast(sp, (resist / m + DRIVELINE_DRAG) * dt) : nv * sgn;
  } else {
    // a hydrostat brakes hard when you ease off
    const dv = (resist / m + 1.1) * dt;
    if (vt > 0) { const t2 = v - dv; out = (t2 < vt ? vt : t2) * sgn; } else out = coast(sp, dv);
  }
  // load: power in use (drive + header) against the engine's power at these revs
  const pnow = full * e.rpm * W || 1;
  e.load = vt > 0 ? clamp01((drive * (v > vMin ? v : vMin) / 0.75 + ptoT * e.rpm * W) / pnow) : ptoOn ? clamp01(ptoT / (full || 1)) : 0.04;
  const lugNow = vt > 0 && d > 0.3 && drive >= fMax * 0.99 && fMax < grip && (drive - resist) / m < 0.3;
  e.lug = ease(e.lug, lugNow ? 1 : 0, dt, lugNow ? 0.5 : 0.6);
  return out;
}

/** Speed ratio (turbine / engine revs) where the converter stops multiplying torque and just couples. */
const TC_COUPLE = 0.85;
/** Seconds for the turbo to build full boost: the throttle the engine can use rises no faster than this. */
const TURBO_LAG = 0.45;
/** A car's driveline and wheel bearings when nothing pushes (m/s²): far freer than a tractor's. */
const CAR_DRAG = 0.08;
/** Torque the converter multiplies by at this speed ratio. */
function tcRatio(tr: number, sr: number): number { return sr < TC_COUPLE ? tr - (tr - 1) * sr / TC_COUPLE : 1; }
/** Torque the converter's pump takes from the engine (Nm): about c0·rpm² (its "K factor") until the turbine nearly
 *  catches up, then less and less — at equal revs nothing passes. */
function tcPump(c0: number, n: number, nt: number): number {
  const sr = nt / n;
  const cap = sr < 0.6 ? 1 : sr >= 1 ? 0 : 1 - (sr - 0.6) * (sr - 0.6) / 0.16;
  return c0 * cap * n * n;
}
/** Engine revs where the converter takes exactly what the engine gives at throttle u (bisection); never under idle —
 *  the idle governor gives what it takes to hold it there. */
function tcBalance(s: Spec, c0: number, nt: number, u: number): number {
  let lo = nt > s.idle ? nt : s.idle, hi = s.hi;
  for (let i = 0; i < 24; i++) { const mid = (lo + hi) * 0.5; if (u * torqueAt(s, mid) > tcPump(c0, mid, nt)) lo = mid; else hi = mid; }
  return (lo + hi) * 0.5;
}
/** Engine revs where the converter's turbine gives torque tt (it rises with the revs; bisection). */
function tcRevsFor(tr: number, c0: number, nt: number, tt: number, lo: number, hi: number): number {
  for (let i = 0; i < 24; i++) { const mid = (lo + hi) * 0.5; if (tcRatio(tr, nt / mid) * tcPump(c0, mid, nt) < tt) lo = mid; else hi = mid; }
  return (lo + hi) * 0.5;
}

/**
 * Torque-converter automatic (the pickup). The shift map changes up later the harder you press and kicks down
 * (several gears at once) when you press for more; the converter slips and multiplies torque up to 1.9× pulling
 * away, and its lock-up clutch ties the engine to the wheels from 3rd when cruising. e.load is the throttle the
 * engine runs at; e.slip means the converter is unlocked.
 */
function tcStep(sp: number, target: number, e: Eng, s: Spec, L: Load, dt: number,
  resist: number, grip: number, range: Eng['range'], sgn: number, v: number, gears: number[]): number {
  const tc = s.tc!, m = L.mass;
  const c0 = torqueAt(s, tc.stall) / (tc.stall * tc.stall);
  const vt = target * sgn;
  const d = vt > 0 ? clamp01((vt - v) / (0.25 * vt > 0.6 ? 0.25 * vt : 0.6)) : 0;
  if (e.shift > 0) e.shift -= dt;
  const nt = (i: number) => s.rated * v / gears[i];
  // how hard the driver asks (the pedal, not what the engine gives: traction control may be holding it back)
  const ud = d;
  // ---- the shift map (turbine revs against how hard you press); standing, it waits in 1st
  if (range !== 'R') {
    if (v < 0.3) { if (e.gi !== 0) { e.gi = 0; e.shift = 0; } }
    else if (e.shift <= 0) {
      const up = 1450 + 2450 * ud, dn = 900 + 1100 * ud, i = e.gi, top = gears.length - 1;
      if (i < top && nt(i) > up && nt(i + 1) > dn + 100) {
        let j = i + 1;
        while (j < top && nt(j) > up && nt(j + 1) > dn + 100) j++;
        e.gi = j; e.shift = s.shiftT + SETTLE;
      } else if (i > 0 && nt(i) < dn && nt(i - 1) < up - 150) {
        let j = i - 1;
        while (j > 0 && nt(j) < dn && nt(j - 1) < up - 150) j--;
        e.gi = j; e.shift = s.shiftT + SETTLE;
      }
    }
  }
  const changing = e.shift > SETTLE;
  const V = gears[e.gi], k = ETA * s.rated * W / V, ntNow = s.rated * v / V;
  // lock-up: from 3rd in the high range, cruising; it lets go when you press hard (the converter then multiplies again)
  const locked = range === 'D' && e.gi >= tc.lockGear && !changing && ntNow >= 1250 && (e.slip ? ud < 0.5 : ud < 0.85);
  // engine, flywheel and converter turn with the wheels when locked; wheels, shafts and diff always (+4%)
  const me = m * 1.04 + (locked ? s.inertia * (s.rated * W / V) * (s.rated * W / V) : 0);
  const through = changing ? s.shiftTq : 1;
  // the turbo builds boost over a moment: the engine can open up no faster than that
  const uMax = e.load + dt / TURBO_LAG > 1 ? 1 : e.load + dt / TURBO_LAG;
  let out: number, drive = 0, u = 0, n: number;
  if (vt > 0 && v <= vt + 0.01) {
    // the governor: the torque it takes to reach the asked-for speed — and traction control: never more than the tyres take
    const need = (vt - v) * me / dt + resist;
    const want = need > grip ? grip : need > 0 ? need : 0;
    const ttWant = want / (k * through);
    if (locked) {
      n = ntNow;
      const full = torqueAt(s, n);
      u = full > 0 ? (ttWant < full * uMax ? ttWant / full : uMax) : 0;
      drive = u * full * k * through;
    } else {
      const nTop = tcBalance(s, c0, ntNow, uMax);
      const ttTop = tcRatio(tc.tr, ntNow / nTop) * tcPump(c0, nTop, ntNow);
      if (ttWant >= ttTop) { n = nTop; const tq = torqueAt(s, n); u = tq > 0 ? clamp01(tcPump(c0, n, ntNow) / tq) : 0; drive = ttTop * k * through; }
      else {
        n = tcRevsFor(tc.tr, c0, ntNow, ttWant, ntNow > 1 ? ntNow : 1, nTop);
        if (n < s.idle) n = s.idle;
        const tq = torqueAt(s, n);
        u = tq > 0 ? clamp01(tcPump(c0, n, ntNow) / tq) : 0;
        drive = ttWant * k * through;
      }
    }
    if (drive > grip) drive = grip;
    const net = v > 0.01 ? drive - resist : (drive > resist ? drive - resist : 0);
    let nv = v + net / me * dt;
    if (nv < 0) nv = 0;
    out = sp * sgn < -0.01 ? coast(sp, (resist / m + CAR_DRAG) * dt) : nv * sgn;
  } else {
    // off the gas, or over the asked-for speed: the engine drags through the lock-up clutch, weakly through the converter
    n = locked ? ntNow : ntNow * 0.97 > s.idle ? ntNow * 0.97 : s.idle;
    const eb = (locked ? 1 : 0.35) * s.tRated * (0.1 + 0.08 * n / s.rated) * k;
    const dv = ((resist + eb) / me + CAR_DRAG) * dt;
    if (vt > 0) { const t2 = v - dv; out = (t2 < vt ? vt : t2) * sgn; } else out = coast(sp, dv);
  }
  e.slip = !locked;
  e.rpm = ease(e.rpm, n, dt, n > e.rpm ? 0.15 : 0.1);
  e.load = vt > 0 && v <= vt + 0.01 ? u : 0.02;
  const nvAbs = out * sgn > 0 ? out * sgn : 0;
  e.acc = (nvAbs - v) / dt;
  // can't get going: flat out (the converter at stall) or the tyres spinning, and the pickup hardly moves
  const lugNow = d > 0.3 && (u > 0.9 || drive >= grip * 0.99) && v < 3 && (drive - resist) / me < 0.2;
  e.lug = ease(e.lug, lugNow ? 1 : 0, dt, lugNow ? 0.5 : 0.6);
  return out;
}

/** Slow towards a stop by dv this step (never through it). */
function coast(sp: number, dv: number): number {
  return sp > 0 ? (sp - dv > 0 ? sp - dv : 0) : sp < 0 ? (sp + dv < 0 ? sp + dv : 0) : 0;
}

/** Revs while braking or rolling: tied to the wheels in gear, idling once the clutch lets go. */
function follow(e: Eng, s: Spec, gears: number[], v: number, dt: number) {
  if (s.hydro) { e.rpm = ease(e.rpm, s.idle, dt, 0.5); return; }
  const rw = s.rated * v / gears[e.gi];
  if (rw >= s.idle * 1.08) { e.rpm = rw; e.slip = false; }
  else { e.slip = true; e.rpm = ease(e.rpm, s.idle, dt, 0.3); }
  if (e.shift > 0) e.shift -= dt;
  // the box changes down as you slow, ready to pull away again
  if (e.gi > 0 && e.shift <= 0 && rw < s.idle + 0.2 * (s.rated - s.idle)) { e.gi--; e.shift = s.shiftT + SETTLE; }
}

/** The gear as the driver sees it: "D2", "L4", "R", "N". */
export function gearLabel(e: Eng | undefined, box: Gear, hydro: boolean): string {
  if (box === 'N' || !e) return box;
  if (e.range === 'R' || e.range === 'N') return e.range;
  return hydro ? e.range : `${e.range}${e.gi + 1}`;
}
