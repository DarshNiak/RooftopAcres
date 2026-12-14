// Hand driving (§1a.2 / §7.4a) driven by player input commands, with real but light
// physics (M5.5, physics.ts): mass, engine power, grip and rolling resistance by surface,
// tool draft, grip-limited turning, collisions that bounce and slide, trailed implements
// that swing on the hitch and stop at the drawbar — plus field work done by hand.
// Deterministic: + - * / sqrt only (rotSmall for turning).
import { CROPS, PLANTER_CROPS, SEEDER_CROPS, isBerry, isRoot, type CropId } from '../data/crops';
import { MACHINES, OFFROAD_FACTOR, OP_RUN_COST, OP_TOOL, pivotOffset, sowTool, turnRadius, type OpKind, type ToolType } from '../data/machines';
import { CELL, inRect, onRoad } from '../data/map';
import { isGood } from '../data/goods';
import { emit } from './events';
import { book } from './economy';
import { dailyProgress } from './daily';
import { completeOp, gridSize, markRect, opAllowed, workStrip } from './fields';
import { rotSmall, dot } from './fixed';
import { machineContact, machineHit } from './collide';
import { crash, struckMachine } from './wreck';
import { GEARS, LOW_LOADED, LOW_TOP, LOW_TORQUE, strainStep } from './engine';
import { bounce, lateral, longitudinal, rigOf, surfaceAt } from './physics';
import { credit, expectedYield, park, pausedManual, planJob, startJob, stopErrand } from './jobs';
import { pipeFlow, useHopper } from './grain';
import { mudDrag, mudStep, towLimit, towStep } from './mud';
import { store } from './market';
import { isParcel, parcelRule, workable } from './team';
import { addXp, fieldOpXp } from './progression';
import { noteStat } from './milestones';
import { rand } from './rng';
import { attach, byId, detach, pullImplement } from './vehicles';
import type { Field, FarmerId, GameState, Gear, Job, Vehicle } from './state';

const sq = (n: number) => n * n;

/** Bonus reputation for hand-driven work (§1a.4). */
export const HAND_XP = 1.25;
/** A hand job finishes (with a sweep-fill of the last bits) at this coverage. */
export const HAND_DONE = 0.97;
/** Perfect by hand: total area driven with the tool down ≤ this × the field (few overlaps). */
export const HAND_PERFECT_SWEEP = 1.35;
/** Hand driving with a tool down may go this much faster than the hired driver. */
const HAND_WORK_SPEED = 1.2;
const REVERSE_MAX = 3.2;

const TOOL_OP: Partial<Record<ToolType, OpKind>> = { plough: 'plough', cultivator: 'cultivate', seeder: 'sow', spreader: 'fertilise', harvester: 'harvest' };
/** Tools that need power (PTO / header drive) switched on to work. */
export function needsPower(tool: ToolType | undefined): boolean {
  return tool === 'seeder' || tool === 'harvester' || tool === 'spreader' || tool === 'mower' || tool === 'baler' || tool === 'forage' || tool === 'planter';
}

/** The working tool of a driven machine: its implement, or itself for a harvester. */
export function toolOf(s: GameState, v: Vehicle): Vehicle | undefined {
  if (v.kind === 'harvester') return v;
  const i = byId(s, v.implement);
  return i && i.kind === 'implement' ? i : undefined;
}
/** Is the tool down and (if it needs power) running? */
export function toolWorking(s: GameState, v: Vehicle): boolean {
  const t = toolOf(s, v);
  if (!t || !t.lowered) return false;
  // the hired driver always has the power on; by hand you switch it yourself
  return !v.drive || !needsPower(MACHINES[t.model].tool) || !!t.on;
}

/** Driving by hand with the tool up: grass and bare soil are almost as quick as the road (only working a field is slow). */
export const HAND_OFFROAD = 0.92;

/** Top speed forward right now (m/s). */
export function topSpeed(s: GameState, v: Vehicle): number {
  const d = MACHINES[v.model];
  const road = d.roadSpeed ?? 6;
  const t = toolOf(s, v);
  if (t && t.lowered) return (MACHINES[t.model].workSpeed || road * OFFROAD_FACTOR) * HAND_WORK_SPEED;
  return onRoad(v.pos.x, v.pos.y, 1) ? road : road * HAND_OFFROAD;
}

/** An unhitched implement close enough behind this tractor to hitch (§7.4a Attach). */
export function hitchable(s: GameState, t: Vehicle): Vehicle | undefined {
  if (t.kind !== 'tractor' || t.implement !== undefined) return undefined;
  const tl = MACHINES[t.model].length;
  const rear = { x: t.pos.x - t.dir.x * tl / 2, y: t.pos.y - t.dir.y * tl / 2 };
  let best: Vehicle | undefined, bd = 3.2 * 3.2;
  for (const i of s.vehicles) {
    if ((i.kind !== 'implement' && i.kind !== 'trailer') || i.attachedTo !== undefined) continue;
    // busy on a hired job, or on another driver's hand job (our own hand job: it's ours to hitch back on)
    if (s.jobs.some(j => j.implement === i.id && !pausedManual(s, j) && !(j.phase === 'manual' && j.tractor === t.id))) continue;
    const il = MACHINES[i.model].length;
    const front = { x: i.pos.x + i.dir.x * (il / 2 + 0.4), y: i.pos.y + i.dir.y * (il / 2 + 0.4) };
    const dx = front.x - rear.x, dy = front.y - rear.y, d2 = dx * dx + dy * dy;
    if (d2 < bd && dot(t.dir, i.dir) > 0.3) { bd = d2; best = i; }
  }
  return best;
}

// ------------------------------------------------------------------ commands

export function enterDrive(s: GameState, by: FarmerId, id: number): string | null {
  const v = byId(s, id);
  if (!v) return 'No such machine';
  const d = MACHINES[v.model];
  if (d.npc) return 'That machine isn’t ours';
  if (v.kind !== 'tractor' && v.kind !== 'harvester') return 'Pick the tractor to drive';
  if (v.drive && v.drive.by !== by) return `${v.drive.by} is driving it`;
  if (v.wreck) return 'It’s in bits — walk up to it and repair it 🔧';
  if (v.engineOut) return 'Its engine is lying in the grass — walk up to it and fix it 🔧';
  for (const o of s.vehicles) { if (o !== v && o.drive?.by === by) leaveCab(s, o); if (o.rider === by) o.rider = undefined; }
  // taking over from the hired driver: work in progress becomes yours, the rest is called off
  const job = s.jobs.find(j => (j.tractor === v.id || j.implement === v.id) && !pausedManual(s, j));
  if (job) {
    if (!job.contractor && (job.phase === 'work' || (job.covered > 0 && !job.finished && job.phase !== 'exit'))) {
      job.phase = 'manual'; job.swept = job.covered; job.by = by; job.work = []; job.resume = undefined;
      const t = toolOf(s, v);
      if (t) t.on = true;
    } else {
      // never lose grain on board (cancelJob stores it)
      const t = byId(s, job.tractor);
      if (t?.tank?.good && t.tank.litres > 0 && job.phase !== 'work') { store(s, t.tank.good, t.tank.litres, job.startedBy); t.tank.litres = 0; }
      s.jobs.splice(s.jobs.indexOf(job), 1);
    }
  }
  if (v.errand) stopErrand(s, v.id);
  v.path = []; v.pathIdx = 0;
  v.drive = { by, steer: 0, throttle: 0 };
  v.user = by;
  v.mode = 'driving';
  return null;
}

/** Someone left the session (or the cab): park their machine where it stands. */
export function leaveCabOf(s: GameState, v: Vehicle) { leaveCab(s, v); }
/** Opening a saved farm (nobody is on it yet): everyone is out of the cabs, and a machine nobody is using
 *  carries no farmer's name (a save made mid-drive used to bring the driver's tag back for good). */
export function emptyCabs(s: GameState) {
  for (const v of s.vehicles) if (v.drive) leaveCab(s, v);
  for (const v of s.vehicles) {
    v.rider = undefined;
    // a hired driver's job keeps the name of who started it; a hand job left half done (paused) does not
    if (v.user && !v.errand && !s.jobs.some(j => (j.tractor === v.id || j.implement === v.id) && j.phase !== 'manual')) { v.lastDriver = v.user; v.user = undefined; }
  }
}
function leaveCab(s: GameState, v: Vehicle) {
  const by = v.drive?.by;
  v.drive = undefined;
  v.rider = undefined;
  v.steerA = 0;
  v.pipe = undefined;
  v.tow = undefined;
  park(s, v);
  if (by) v.lastDriver = by;
  const t = toolOf(s, v);
  if (t) t.lowered = false;
}

export function exitDrive(s: GameState, by: FarmerId, id: number): string | null {
  const v = byId(s, id);
  if (!v?.drive || v.drive.by !== by) return 'You’re not driving that';
  leaveCab(s, v);
  return null;
}

/**
 * Resume auto (M8.7): hand this machine to a hired driver for the field it is on. From the cab
 * (you hop out) or for a parked machine: a paused hand job carries on where it stopped; otherwise
 * the job follows the tool (plough → plough, seeder → sow its seed, harvester → harvest).
 */
export function autoDrive(s: GameState, by: FarmerId, id: number): string | null {
  const v = byId(s, id);
  if (!v || MACHINES[v.model].npc) return 'No such machine';
  if (v.kind !== 'tractor' && v.kind !== 'harvester') return 'Pick a tractor or harvester';
  if (v.drive && v.drive.by !== by) return `${v.drive.by} is driving it`;
  if (v.errand) return 'It’s fetching a tool';
  if (v.mud?.stuck) return 'It’s stuck in the mud — tow it out first';
  const running = s.jobs.find(j => j.tractor === v.id && j.phase !== 'manual');
  if (running) return 'A hired driver already has it';
  const t = toolOf(s, v);
  if (!t) return v.implement !== undefined ? 'Trailers have no field work' : 'Hitch a tool first';
  const tool = MACHINES[t.model].tool;
  const own = s.jobs.find(j => j.phase === 'manual' && j.tractor === v.id);
  const f = own ? s.fields.find(f => f.id === own.fieldId) : s.fields.find(f => inRect(t.pos.x, t.pos.y, f.rect) || inRect(v.pos.x, v.pos.y, f.rect));
  if (!f) return 'Drive onto a field first';
  const kind = own?.kind ?? (tool ? TOOL_OP[tool] ?? (tool === 'planter' ? 'sow' : undefined) : undefined);
  if (!kind) return 'This tool has no field work';
  const crop = kind === 'sow' ? own?.crop ?? t.seed ?? 'wheat' : undefined;
  // check first with the cab empty (a hand-driven tractor counts as busy for the planner)
  const d = v.drive;
  v.drive = undefined;
  const plan = planJob(s, kind, f.id, crop, { tractor: v.id, implement: t.id });
  v.drive = d;
  if (!plan.ok) return plan.error ?? 'Can’t do that here';
  if (plan.tractor?.id !== v.id) return 'Can’t do that here';
  if (v.drive) leaveCab(s, v);
  return startJob(s, by, kind, f.id, crop, { tractor: v.id, implement: t.id });
}

/** Driver or rider: either can work the tool. */
function crew(s: GameState, by: FarmerId, id: number): Vehicle | string {
  const v = byId(s, id);
  if (v?.drive && (v.drive.by === by || v.rider === by)) return v;
  return 'You’re not in that cab';
}

/** Ride along: sit beside whoever is driving (M8.6). */
export function enterRide(s: GameState, by: FarmerId, id: number): string | null {
  const v = byId(s, id);
  if (!v?.drive) return 'Nobody is driving it';
  if (v.kind !== 'tractor' && v.kind !== 'harvester') return 'Ride in a tractor or harvester';
  if (v.drive.by === by) return 'You’re the driver';
  if (v.rider && v.rider !== by) return `${v.rider} is already riding`;
  for (const o of s.vehicles) { if (o.rider === by) o.rider = undefined; if (o.drive?.by === by) leaveCab(s, o); }
  v.rider = by;
  return null;
}

export function exitRide(s: GameState, by: FarmerId, id: number): string | null {
  const v = byId(s, id);
  if (v?.rider === by) v.rider = undefined;
  return null;
}

function mine(s: GameState, by: FarmerId, id: number): Vehicle | string {
  const v = byId(s, id);
  if (!v?.drive || v.drive.by !== by) return 'You’re not driving that';
  return v;
}

export function driveInput(s: GameState, by: FarmerId, id: number, steer: number, throttle: number): string | null {
  const v = mine(s, by, id);
  if (typeof v === 'string') return v;
  const q = (n: number) => { const r = Math.round(n); return r < -100 ? -100 : r > 100 ? 100 : r; };
  v.drive!.steer = q(steer);
  v.drive!.throttle = q(throttle);
  // inputs mean this copy drives it again (a guest who took the farm over, M8)
  if (v.drive!.remote) delete v.drive!.remote;
  return null;
}

/** gear: D drive, N neutral, R reverse, L low (sim/engine.ts). */
export function setGear(s: GameState, by: FarmerId, id: number, gear: Gear): string | null {
  const v = mine(s, by, id);
  if (typeof v === 'string') return v;
  if (!GEARS.includes(gear)) return 'No such gear';
  v.drive!.gear = gear;
  return null;
}

export function hitchToggle(s: GameState, by: FarmerId, id: number): string | null {
  const v = mine(s, by, id);
  if (typeof v === 'string') return v;
  if (v.kind !== 'tractor') return 'Only tractors pull implements';
  if (v.implement !== undefined) {
    if (Math.abs(v.speed) > 0.6) return 'Stop first to unhitch';
    const i = byId(s, v.implement)!;
    detach(s, v);
    emit({ k: 'hitch', tractor: v.id, implement: i.id, off: true });
    return null;
  }
  const i = hitchable(s, v);
  if (!i) return 'Back up to an implement to hitch it';
  if ((MACHINES[v.model].hp ?? 0) < (MACHINES[i.model].hpNeeded ?? 0)) return `Needs ${MACHINES[i.model].hpNeeded} hp`;
  // a hand job left paused on this implement moves to this tractor
  for (const j of s.jobs) if (j.implement === i.id && pausedManual(s, j)) j.tractor = v.id;
  attach(s, v, i);
  i.lowered = false;
  emit({ k: 'hitch', tractor: v.id, implement: i.id });
  return null;
}

export function lowerTool(s: GameState, by: FarmerId, id: number, down: boolean): string | null {
  const v = crew(s, by, id);
  if (typeof v === 'string') return v;
  const t = toolOf(s, v);
  if (!t) return v.implement !== undefined ? 'Trailers don’t lower' : 'Hitch an implement first';
  if (t.lowered === down) return null;
  t.lowered = down;
  emit({ k: 'lower', vehicle: t.id, down });
  return null;
}

export function toolPower(s: GameState, by: FarmerId, id: number, on: boolean): string | null {
  const v = crew(s, by, id);
  if (typeof v === 'string') return v;
  const t = toolOf(s, v);
  if (!t || !needsPower(MACHINES[t.model].tool)) return 'This tool has nothing to switch on';
  t.on = on;
  emit({ k: 'power', vehicle: t.id, on });
  return null;
}

export function pickSeed(s: GameState, by: FarmerId, id: number, crop: CropId): string | null {
  // the seeder itself (from the job sheet), or the machine you're driving
  const direct = byId(s, id);
  const v = direct && direct.kind === 'implement' ? direct : crew(s, by, id);
  if (typeof v === 'string') return v;
  const t = v.kind === 'implement' ? v : toolOf(s, v);
  const tool = t ? MACHINES[t.model].tool : undefined;
  if (!t || (tool !== 'seeder' && tool !== 'planter')) return 'Hitch a seeder or planter first';
  if (!CROPS[crop]) return 'Unknown crop';
  if (!SEEDER_CROPS.includes(crop) && !PLANTER_CROPS.includes(crop)) return `${CROPS[crop].name} can’t be sown by machine yet`;
  if (sowTool(crop) !== tool) return `${CROPS[crop].name} needs a ${sowTool(crop)}`;
  t.seed = crop;
  return null;
}

// ------------------------------------------------------------------ physics

function approach(v: number, target: number, step: number): number {
  return v < target ? (v + step > target ? target : v + step) : (v - step < target ? target : v - step);
}

/** Advance every hand-driven machine by dt simulated seconds. */
export function tickManual(s: GameState, dt: number) {
  for (const v of s.vehicles) {
    if (!v.drive) continue;
    // a friend's machine in a live session moves on their own phone and arrives as `pose` (M8)
    if (v.drive.remote) continue;
    const impact = moveDriven(s, v, dt);
    hitBump(s, v, impact);
    if (lastStruck !== null) { crash(s, v, byId(s, lastStruck) ?? null, impact, x => leaveCab(s, x)); if (!v.drive) continue; }
    strainStep(s, v, dt, x => leaveCab(s, x));
    if (!v.drive) continue;
    mudStep(s, v, dt);
    towStep(s, v, dt);
    driveEffects(s, v, dt);
  }
}

/** A bump hard enough to feel: juice, and a mark against the trailer's freight. */
function hitBump(s: GameState, v: Vehicle, impact: number) {
  if (!(impact > 1.2)) return;
  emit({ k: 'bump', vehicle: v.id, strength: impact });
  const tr = byId(s, v.implement);
  if (tr?.trip) tr.trip.bumps++;
}

/**
 * Hand-driving motion only (steering, speed, turning, collisions, the implement on the hitch):
 * changes the machine and its implement, nothing else in the state, emits nothing. Returns the
 * head-on impact speed of a collision (0 if none). A guest runs this on its own copy of its
 * machine every frame so driving never waits on the network (net/predict.ts).
 */
/** The machine the last moveDriven() ran into (id), or null: for crashes (sim/wreck.ts). */
export let lastStruck: number | null = null;
export function moveDriven(s: GameState, v: Vehicle, dt: number): number {
  lastStruck = null;
  const gear = v.drive!.gear ?? 'D';
  // neutral: the pedal only revs the engine, nothing reaches the wheels
  const thr = gear === 'N' ? 0 : v.drive!.throttle / 100;
  // steering follows the wheel with a little lag (power steering)
  v.steerA = approach(v.steerA ?? 0, v.drive!.steer / 100, dt * 3.2);

  // speed: real mass, engine power, grip, rolling resistance and tool draft (physics.ts)
  let top = topSpeed(s, v);
  let rig = rigOf(s, v);
  // low gear: slow, but twice the pull (still only as much as the tyres can grip)
  if (gear === 'L') {
    // the gear's own top speed; a lowered tool loads the engine and holds it a little below that (never faster than the tool may go)
    const road = MACHINES[v.model].roadSpeed ?? 6, free = (onRoad(v.pos.x, v.pos.y, 1) ? road : road * HAND_OFFROAD) * LOW_TOP;
    top = toolOf(s, v)?.lowered ? Math.min(top, free * LOW_LOADED) : free;
    rig = { ...rig, hp: rig.hp * LOW_TORQUE };
  }
  const surf = surfaceAt(s, v.pos.x, v.pos.y);
  // a mud hole drags on the whole rig (sim/mud.ts); stuck, or being dragged out, it doesn't drive at all
  const drag = mudDrag(s, v, rig.mass);
  if (drag) rig = { ...rig, draft: rig.draft + drag };
  if (v.mud?.stuck || v.mud?.towed) {
    v.steerA = approach(v.steerA ?? 0, v.drive!.steer / 100, dt * 3.2);
    v.speed = 0; v.slip = 0;
    return 0;
  }
  let sp = v.speed;
  if (thr > 0.02) sp = sp < -0.2 ? longitudinal(sp, 0, thr, rig, surf, dt) : longitudinal(sp, top * thr, 0, rig, surf, dt);
  else if (thr < -0.02) sp = sp > 0.2 ? longitudinal(sp, 0, -thr, rig, surf, dt) : longitudinal(sp, -REVERSE_MAX * -thr, 0, rig, surf, dt);
  else sp = longitudinal(sp, 0, 0, rig, surf, dt);

  // a tow rope that is tight: pull slowly — or, too heavy, it holds you where you are
  const rope = towLimit(s, v);
  const ropeT = rope && v.tow ? byId(s, v.tow.to) : undefined;
  if (rope && ropeT) {
    const cur = Math.sqrt(sq(v.pos.x - ropeT.pos.x) + sq(v.pos.y - ropeT.pos.y));
    if (cur >= v.tow!.len - 0.3) { const c = rope.cap; if (sp > c) sp = c; else if (sp < -c) sp = -c; }
  }
  // car-like turning (bicycle model) with grip-limited curvature: runs wide when it can't hold the line
  const r = turnRadius(v.model);
  const lat = lateral(sp, v.slip ?? 0, (v.steerA ?? 0) / r, surf, dt);
  const ang = lat.ang;
  const dir = ang !== 0 ? rotSmall(v.dir, ang) : v.dir;
  let slip = lat.slip;
  let impact = 0;
  // velocity = along the heading + sideways slip (side = heading turned a quarter clockwise on screen)
  let vx = dir.x * sp - dir.y * slip, vy = dir.y * sp + dir.x * slip;
  // it turns about the axle that does not steer (rear for a tractor, front for a combine): that
  // point moves with the velocity, so the centre also swings by (old heading − new heading) × offset
  const po = pivotOffset(v.model);
  const swing = { x: (v.dir.x - dir.x) * po, y: (v.dir.y - dir.y) * po };
  const pos = { x: v.pos.x + vx * dt + swing.x, y: v.pos.y + vy * dt + swing.y };
  const moving = vx * vx + vy * vy > 1e-6;
  const n = moving && machineHit(s, v, pos, dir) ? machineContact(s, v, pos, dir, { x: vx, y: vy }) : null;
  if (n) {
    // bounce off the head-on part, slide along the rest (scrape); bumps count the head-on speed only
    const b = bounce(vx, vy, n);
    impact = b.impact;
    lastStruck = struckMachine(s, v, pos, dir)?.id ?? null;
    vx = b.vx; vy = b.vy;
    const slid = { x: v.pos.x + vx * dt + swing.x, y: v.pos.y + vy * dt + swing.y };
    if (!machineHit(s, v, slid, dir)) { v.pos = slid; v.dir = dir; }
    else if (!machineHit(s, v, v.pos, dir)) v.dir = dir;
    else { vx = 0; vy = 0; }
    sp = vx * v.dir.x + vy * v.dir.y;
    slip = -vx * v.dir.y + vy * v.dir.x;
  } else if (moving) {
    // a rope too short to let you go further (too heavy to pull): you stay where you are
    const held = rope?.hold && ropeT && sq(pos.x - ropeT.pos.x) + sq(pos.y - ropeT.pos.y) > v.tow!.len * v.tow!.len
      && sq(pos.x - ropeT.pos.x) + sq(pos.y - ropeT.pos.y) > sq(v.pos.x - ropeT.pos.x) + sq(v.pos.y - ropeT.pos.y);
    if (held) { sp = 0; slip = 0; v.dir = dir; }
    else { v.pos = pos; v.dir = dir; }
  } else v.dir = dir;
  v.speed = sp;
  v.slip = slip > 0.01 || slip < -0.01 ? slip : 0;
  pullImplement(s, v);
  return impact;
}

/** What a driven machine does where it now stands: unloading at the silo, field work, daily stats. */
function driveEffects(s: GameState, v: Vehicle, dt: number) {
  // combine with its pipe out: grain pours into the trailer alongside or the silo (grain.ts) — it can keep cutting meanwhile
  const pouring = v.kind === 'harvester' && pipeFlow(s, v, dt);
  v.mode = toolWorking(s, v) ? 'working' : pouring ? 'unloading' : 'driving';
  dailyProgress(s, v.drive!.by, 'driveM', v.speed < 0 ? -v.speed * dt : v.speed * dt);
  handWork(s, v, dt);
}

/** Where a guest's machine is (pose command): [x, y, dirX, dirY, speed, slip, steerA, steer, throttle, bump, implX, implY, implDirX, implDirY]. */
export type Pose = number[];
/** Seconds of driving one pose stands for (the guest sends one per 10 Hz frame of its own). */
export const POSE_DT = 0.1;

/**
 * pose (live sessions, M8): a guest drives its machine on its own phone and sends where it got
 * to each tick; every copy takes it as given and does the field work for that stretch, so all
 * copies stay identical while the driver never waits for the network.
 */
export function drivePose(s: GameState, by: FarmerId, id: number, p: Pose): string | null {
  const v = mine(s, by, id);
  if (typeof v === 'string') return v;
  if (!Array.isArray(p) || p.length < 10 || p.some(n => typeof n !== 'number' || !Number.isFinite(n))) return 'Bad pose';
  const dl = p[2] * p[2] + p[3] * p[3];
  const jx = p[0] - v.pos.x, jy = p[1] - v.pos.y;
  // a heading must be a unit vector; nothing drives 6 m in a tenth of a second
  if (dl < 0.98 || dl > 1.02 || jx * jx + jy * jy > 36 || p[4] > 30 || p[4] < -30) return 'Bad pose';
  v.drive!.remote = true;
  v.pos = { x: p[0], y: p[1] }; v.dir = { x: p[2], y: p[3] };
  v.speed = p[4]; v.slip = p[5]; v.steerA = p[6];
  const q = (n: number) => { const r = Math.round(n); return r < -100 ? -100 : r > 100 ? 100 : r; };
  v.drive!.steer = q(p[7]); v.drive!.throttle = q(p[8]);
  const impl = byId(s, v.implement);
  if (impl) {
    if (p.length >= 14 && p[12] * p[12] + p[13] * p[13] > 0.98 && p[12] * p[12] + p[13] * p[13] < 1.02) {
      impl.pos = { x: p[10], y: p[11] }; impl.dir = { x: p[12], y: p[13] }; impl.speed = v.speed;
    } else pullImplement(s, v);
  }
  hitBump(s, v, p[9]);
  // p[14]: the machine it ran into on the driver's phone (-1 none) — only if it's right there
  const other = p.length >= 15 && p[14] >= 0 ? byId(s, Math.round(p[14])) : undefined;
  if (other && Math.abs(other.pos.x - v.pos.x) < 20 && Math.abs(other.pos.y - v.pos.y) < 20) {
    crash(s, v, other, p[9], x => leaveCab(s, x));
    if (!v.drive) return null;
  }
  strainStep(s, v, POSE_DT, x => leaveCab(s, x));
  if (!v.drive) return null;
  mudStep(s, v, POSE_DT);
  towStep(s, v, POSE_DT);
  driveEffects(s, v, POSE_DT);
  return null;
}

// ------------------------------------------------------------------ field work by hand

/** Remembers which field a "can't do that here" hint was shown for (not saved; UI hint only). */
const hinted = new Map<number, number>();
/** Tick a tool last stood empty on a field (a run of empty ticks gives one hint). */
const hintedEmpty = new Map<number, number>();
function emitEmpty(s: GameState, v: Vehicle, t: Vehicle, by: FarmerId) {
  const tool = MACHINES[t.model].tool;
  emit({ k: 'error', by, text: `The ${tool === 'spreader' ? 'spreader is out of fertiliser' : `${tool} is out of seed`} — fill it at the silo in the yard` });
  void s; void v;
}

function handWork(s: GameState, v: Vehicle, dt: number) {
  const t = toolOf(s, v);
  if (!t || !t.lowered) return;
  const def = MACHINES[t.model];
  const kind = def.tool ? TOOL_OP[def.tool] : undefined;
  if (!kind) return;
  const powered = !needsPower(def.tool) || !!t.on;
  const f = s.fields.find(f => inRect(t.pos.x, t.pos.y, f.rect));
  if (!f) { hinted.delete(v.id); return; }
  const by = v.drive!.by;
  const hint = (text: string) => { if (hinted.get(v.id) !== f.id) { hinted.set(v.id, f.id); emit({ k: 'error', by, text }); } };
  if (!powered) { hint(`Switch the ${def.tool === 'harvester' ? 'header' : def.tool} on ⚙`); return; }
  let job = s.jobs.find(j => j.fieldId === f.id);
  if (job && !(job.phase === 'manual' && job.kind === kind && (job.tractor === v.id || pausedManual(s, job)) && (kind !== 'sow' || job.crop === (t.seed ?? 'wheat')))) {
    if (!pausedManual(s, job)) { hint('Someone is already working this field'); return; }
    s.jobs.splice(s.jobs.indexOf(job), 1); // a paused job of another kind is dropped
    job = undefined;
  }
  if (!job) {
    const made = startHandJob(s, v, t, f, kind, by);
    if (typeof made === 'string') { hint(made); return; }
    job = made;
  }
  job.tractor = v.id; job.implement = t.id;
  // the last strip brings in the rest of the field at once: it has to fit in the tank too
  const rest = kind === 'harvest' && job.covered >= job.total * HAND_DONE ? job.yieldL! - job.got! : 0;
  if (kind === 'harvest' && t.tank && t.tank.litres + (rest > 0 ? rest : 1) > (def.tank ?? Infinity)) {
    if (!job.full) { job.full = true; emit({ k: 'full', vehicle: v.id }); }
    return;
  }
  job.full = false;
  if (!useHopper(t, 0)) {
    if (hintedEmpty.get(t.id) !== s.tick - 1) emitEmpty(s, v, t, by);
    hintedEmpty.set(t.id, s.tick);
    return;
  }
  const width = def.width! * 1.1;
  const strip = workStrip(t, def, v.speed, dt);
  const cells = markRect(f, job, strip.c, t.dir, width, strip.depth);
  // area driven with the tool down, in cells (overlaps count again): clean lines → Perfect
  job.swept = (job.swept ?? 0) + (width / 1.1) * (v.speed < 0 ? -v.speed : v.speed) * dt / (CELL * CELL);
  if (cells.length) {
    useHopper(t, cells.length);
    emit({ k: 'cells', fieldId: f.id, cells });
    // grain comes in as the field is cut, but never more than the tank holds (the rest waits in the field)
    if (kind === 'harvest') credit(job, t, Math.min(Math.floor((job.yieldL! * job.covered) / job.total) - job.got!, Math.floor((def.tank ?? Infinity) - t.tank!.litres)));
  }
  if (job.covered >= job.total * HAND_DONE) finishHand(s, job, v, t, f);
}

function startHandJob(s: GameState, v: Vehicle, t: Vehicle, f: Field, kind: OpKind, by: FarmerId): Job | string {
  if (!workable(s, f)) return 'We don’t own this field yet';
  if (!opAllowed(f, kind)) return `Can’t ${kind} a field that is ${f.state.toLowerCase().replace('_', ' ')}`;
  const team = parcelRule(s, f, kind, false);
  if (team) return team;
  const crop: CropId | undefined = kind === 'sow' ? (t.seed ?? (MACHINES[t.model].tool === 'planter' ? 'potato' : 'wheat')) : undefined;
  const area = f.rect.w * f.rect.h;
  // the co-op pays fuel and seed on its own fields (team jobs)
  const cost = isParcel(s, f) ? 0 : Math.round(area * OP_RUN_COST[kind]) + (crop ? Math.round(area * CROPS[crop].seedCost) : 0);
  if (s.money < cost) return `Needs ${cost} coins`;
  if ((kind === 'sow' ? sowTool(crop) : OP_TOOL[kind]) !== MACHINES[t.model].tool) return 'Wrong tool';
  if (kind === 'harvest' && isBerry(f.crop)) return 'Strawberries are picked by the crew — send them from the field card';
  if (kind === 'harvest' && !!MACHINES[t.model].roots !== isRoot(f.crop)) return isRoot(f.crop) ? 'Roots need a root harvester' : 'A root harvester only lifts potatoes and beet';
  const { cols, rows } = gridSize(f);
  const job: Job = {
    id: s.nextId++, kind, fieldId: f.id, crop, tractor: v.id, implement: t.id, by, startedBy: by,
    phase: 'manual', mask: new Array(cols * rows).fill(0), covered: 0, total: cols * rows,
    cost, startedTick: s.tick, work: [], swept: 0,
  };
  if (kind === 'harvest') {
    job.yieldL = Math.round(expectedYield(f) * (0.95 + rand(s) * 0.1));
    job.got = 0;
    t.tank = { good: isGood(f.crop) ? f.crop : undefined, litres: t.tank?.litres ?? 0 };
    if (t.tank.litres > 0 && t.tank.good !== f.crop) return 'Empty the tank at the silo first';
  }
  s.money -= cost;
  book(s, 'work', -cost);
  s.jobs.push(job);
  emit({ k: 'jobStart', jobId: job.id, fieldId: f.id, tractor: v.id });
  return job;
}

function finishHand(s: GameState, job: Job, v: Vehicle, t: Vehicle, f: Field) {
  const perfect = (job.swept ?? 0) <= job.total * HAND_PERFECT_SWEEP;
  const area = f.rect.w * f.rect.h;
  if (job.kind === 'harvest') {
    credit(job, t, job.yieldL! - job.got!); // sweep-fill: the whole field's grain
    f.harvest = { crop: f.crop!, litres: job.yieldL!, by: job.startedBy, day: s.clock.day, perfect: f.perfect };
    emit({ k: 'harvested', fieldId: f.id, good: t.tank!.good!, litres: job.yieldL!, fee: 0, perfect: f.perfect, by: job.startedBy });
  }
  const rest: number[] = [];
  for (let i = 0; i < job.mask.length; i++) if (!job.mask[i]) { job.mask[i] = 1; rest.push(i); }
  if (rest.length) emit({ k: 'cells', fieldId: f.id, cells: rest });
  job.covered = job.total;
  completeOp(s, f, job, perfect);
  const xp = Math.floor(fieldOpXp(area, perfect) * HAND_XP);
  addXp(s, xp);
  s.jobs.splice(s.jobs.indexOf(job), 1);
  t.lowered = false;
  const who = v.drive?.by ?? job.by;
  emit({ k: 'fieldDone', fieldId: f.id, kind: job.kind, perfect, by: job.startedBy, hand: true, xp, fin: who });
  noteStat(s, who, 'handJobs');
  if (perfect) noteStat(s, who, 'perfects');
  dailyProgress(s, who, job.kind === 'sow' ? 'handSow' : job.kind === 'harvest' ? 'handHarvest' : 'handTill');
  if (perfect) dailyProgress(s, who, 'perfect');
  void v;
}
