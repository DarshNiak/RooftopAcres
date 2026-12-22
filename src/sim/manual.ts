// Hand driving (§1a.2 / §7.4a) driven by player input commands, with real but light
// physics (M5.5, physics.ts): mass, engine power, grip and rolling resistance by surface,
// tool draft, grip-limited turning, collisions that bounce and slide, trailed implements
// that swing on the hitch and stop at the drawbar — plus field work done by hand.
// Deterministic: + - * / sqrt only (rotSmall for turning).
import { CROPS, PLANTER_CROPS, SEEDER_CROPS, isBerry, isRoot, type CropId } from '../data/crops';
import { MACHINES, OFFROAD_FACTOR, pivotOffset, sowTool, turnRadius, type OpKind, type ToolType } from '../data/machines';
import { CELL, inRect, onRoad } from '../data/map';
import { type GoodId } from '../data/goods';
import { emit } from './events';
import { dailyProgress } from './daily';
import { rectCells, workStrip } from './fields';
import { cellAllows, cellState, ensureCells, plantOf } from './cells';
import { fieldFinished, workCells } from './fieldwork';
import { rotSmall, dot } from './fixed';
import { machineContact, machineHit } from './collide';
import { crash, struckMachine } from './wreck';
import { GEARS, LOW_TOP, strainStep } from './engine';
import { bounce, lateral, pickupDriven, rigOf, surfaceAt, tyresOn } from './physics';
import { driveStep, engFromPose, newEng, ptoPower, specOf } from './drivetrain';
import { park, planJob, startJob, stopErrand } from './jobs';
import { pipeFlow, useHopper } from './grain';
import { mudDrag, mudStep, towLimit, towStep } from './mud';
import { store } from './market';
import { isParcel, parcelRule, workable } from './team';
import { addXp, fieldOpXp } from './progression';
import { noteStat } from './milestones';
import { attach, byId, detach, pullImplement } from './vehicles';
import type { Field, FarmerId, GameState, Gear, Vehicle } from './state';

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

export const TOOL_OP: Partial<Record<ToolType, OpKind>> = { plough: 'plough', cultivator: 'cultivate', seeder: 'sow', planter: 'sow', spreader: 'fertilise', harvester: 'harvest' };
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

/** The pickup off the tarmac: the speed its springs and road tyres take on each ground (share of its 100 km/h). */
const PICKUP_GROUND = { road: 1, grass: 0.7, soil: 0.55, loose: 0.4 } as const;
/** …and in low range (4L): a crawl gear, 40 km/h at most. */
const PICKUP_4L = 11.1;

/** Top speed forward right now (m/s). */
export function topSpeed(s: GameState, v: Vehicle): number {
  const d = MACHINES[v.model];
  const road = d.roadSpeed ?? 6;
  if (d.kind === 'pickup') {
    const top = road * PICKUP_GROUND[surfaceAt(s, v.pos.x, v.pos.y).kind];
    return v.drive?.gear === 'L' && top > PICKUP_4L ? PICKUP_4L : top;
  }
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
    if (s.jobs.some(j => j.implement === i.id)) continue; // a hired driver has it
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
  if (v.kind !== 'tractor' && v.kind !== 'harvester' && v.kind !== 'pickup') return 'Pick the tractor to drive';
  if (v.drive && v.drive.by !== by) return `${v.drive.by} is driving it`;
  if (v.wreck) return 'It’s in bits — walk up to it and repair it 🔧';
  if (v.engineOut) return 'Its engine is lying in the grass — walk up to it and fix it 🔧';
  for (const o of s.vehicles) { if (o !== v && o.drive?.by === by) leaveCab(s, o); if (o.rider === by) o.rider = undefined; }
  // taking over from the hired driver: what they did stays done (it's in the field's cells); you carry on
  const job = s.jobs.find(j => j.tractor === v.id || j.implement === v.id);
  if (job) {
    const t = byId(s, job.tractor);
    // grain on board stays with you while you're cutting; otherwise it goes to the silo (never lost)
    if (t?.tank?.good && t.tank.litres > 0 && job.phase !== 'work') { store(s, t.tank.good, t.tank.litres, job.startedBy); t.tank.litres = 0; }
    if (job.phase === 'work') { const tool = toolOf(s, v); if (tool) tool.on = true; }
    s.jobs.splice(s.jobs.indexOf(job), 1);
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
    // a hired driver's job keeps the name of who started it
    if (v.user && !v.errand && !s.jobs.some(j => j.tractor === v.id || j.implement === v.id)) { v.lastDriver = v.user; v.user = undefined; }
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
  if (v.kind !== 'tractor' && v.kind !== 'harvester') return v.kind === 'pickup' ? 'Hired hands drive tractors and combines' : 'Pick a tractor or harvester';
  if (v.drive && v.drive.by !== by) return `${v.drive.by} is driving it`;
  if (v.errand) return 'It’s fetching a tool';
  if (v.mud?.stuck) return 'It’s stuck in the mud — tow it out first';
  if (s.jobs.some(j => j.tractor === v.id)) return 'A hired driver already has it';
  const t = toolOf(s, v);
  if (!t) return v.implement !== undefined ? 'Trailers have no field work' : 'Hitch a tool first';
  const tool = MACHINES[t.model].tool;
  const f = s.fields.find(f => inRect(t.pos.x, t.pos.y, f.rect) || inRect(v.pos.x, v.pos.y, f.rect));
  if (!f) return 'Drive onto a field first';
  const kind = tool ? TOOL_OP[tool] ?? (tool === 'planter' ? 'sow' : undefined) : undefined;
  if (!kind) return 'This tool has no field work';
  const crop = kind === 'sow' ? t.seed ?? (tool === 'planter' ? 'potato' : 'wheat') : undefined;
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
  if (v.kind !== 'tractor' && v.kind !== 'harvester' && v.kind !== 'pickup') return 'Ride in a tractor, harvester or pickup';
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
  // a trailer's load (or what's in a pickup's tub) felt the knock
  const tr = v.kind === 'pickup' ? v : byId(s, v.implement);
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

  // speed: real mass, grip, rolling resistance and tool draft (physics.ts) through a real engine and gearbox
  // (drivetrain.ts): torque curve, road and field ranges, automatic powershift, clutch, engine braking, PTO
  const top = topSpeed(s, v);
  const rig = rigOf(s, v);
  const surf = tyresOn(v.model, surfaceAt(s, v.pos.x, v.pos.y));
  const spec = specOf(v.model);
  const eng = v.drive!.eng ??= newEng(spec);
  // the pickup drives its rear wheels in D (2H) — the weight on them is what grips — and all four in L (4L)
  if (v.kind === 'pickup') rig.driven = pickupDriven(v, gear === 'L', eng.acc);
  // a mud hole drags on the whole rig (sim/mud.ts); stuck, or being dragged out, it doesn't drive at all
  const drag = mudDrag(s, v, rig.mass);
  const tool = v.kind === 'harvester' ? v : toolOf(s, v);
  const tdef = tool ? MACHINES[tool.model] : undefined;
  // a running PTO tool (mower, seeder, combine header…) takes its power from the engine
  const pto = tool && toolWorking(s, v) && needsPower(tdef!.tool) ? ptoPower(tdef!.tool, tdef!.hpNeeded ?? (tool === v ? (MACHINES[v.model].hp ?? 0) : 0)) : 0;
  const load = { mass: rig.mass, driven: rig.driven, braked: rig.braked, draft: rig.draft + drag, pto };
  if (v.mud?.stuck || v.mud?.towed) {
    v.steerA = approach(v.steerA ?? 0, v.drive!.steer / 100, dt * 3.2);
    v.speed = 0; v.slip = 0;
    // the engine still runs: gas only spins the wheels in the hole
    driveStep(0, 0, 0, 'N', Math.abs(v.drive!.throttle) / 100, eng, spec, load, surf, dt);
    return 0;
  }
  // a combine's field range is a slower hydrostat setting: the pedal asks for less
  const hydroL = spec.hydro && gear === 'L';
  const fwd = hydroL ? Math.min(top, (onRoad(v.pos.x, v.pos.y, 1) ? MACHINES[v.model].roadSpeed ?? 6 : (MACHINES[v.model].roadSpeed ?? 6) * HAND_OFFROAD) * LOW_TOP) : top;
  let sp = v.speed;
  const rev = Math.abs(v.drive!.throttle) / 100;
  if (thr > 0.02) sp = sp < -0.2 ? driveStep(sp, 0, thr, gear, rev, eng, spec, load, surf, dt) : driveStep(sp, fwd * thr, 0, gear, rev, eng, spec, load, surf, dt);
  else if (thr < -0.02) sp = sp > 0.2 ? driveStep(sp, 0, -thr, gear, rev, eng, spec, load, surf, dt) : driveStep(sp, -REVERSE_MAX * -thr, 0, gear, rev, eng, spec, load, surf, dt);
  else sp = driveStep(sp, 0, 0, gear, rev, eng, spec, load, surf, dt);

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
  // already overlapping something where it stands (a hand-over, a laggy friend's pose, something parked on
  // it): every move would count as a crash and it could never leave, so it drives out through it instead
  const wedged = moving && machineHit(s, v, v.pos, v.dir);
  const n = moving && !wedged && machineHit(s, v, pos, dir) ? machineContact(s, v, pos, dir, { x: vx, y: vy }) : null;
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

/** Where a guest's machine is (pose command): [x, y, dirX, dirY, speed, slip, steerA, steer, throttle, bump, implX, implY, implDirX, implDirY, struck,
 *  rpm, gear, range, load, lug, clutch slipping, shift, accel] (the engine: drivetrain.ts engToPose). */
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
  // stuck in a hole or on a tow rope, the farm says where it is (the rope drags it), not the driver's phone
  const held = !!(v.mud?.stuck || v.mud?.towed);
  if (dl < 0.98 || dl > 1.02 || (!held && jx * jx + jy * jy > 36) || p[4] > 30 || p[4] < -30) return 'Bad pose';
  v.drive!.remote = true;
  if (!held) {
    v.pos = { x: p[0], y: p[1] }; v.dir = { x: p[2], y: p[3] };
    v.speed = p[4]; v.slip = p[5];
  }
  v.steerA = p[6];
  const q = (n: number) => { const r = Math.round(n); return r < -100 ? -100 : r > 100 ? 100 : r; };
  v.drive!.steer = q(p[7]); v.drive!.throttle = q(p[8]);
  // p[15..22]: the engine as it ran on the driver's phone (an older app sends none: lugging falls back to the gear rule)
  const eng = engFromPose(p, 15);
  if (eng) v.drive!.eng = eng; else delete v.drive!.eng;
  const impl = byId(s, v.implement);
  if (impl && !held) {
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
  if (!workable(s, f)) { hint('We don’t own this field yet'); return; }
  const team = parcelRule(s, f, kind, false);
  if (team) { hint(team); return; }
  const crop: CropId | undefined = kind === 'sow' ? (t.seed ?? (def.tool === 'planter' ? 'potato' : 'wheat')) : undefined;
  if (kind === 'harvest' && f.cells === undefined && isBerry(f.crop)) { hint('Strawberries are picked by the crew — send them from the field card'); return; }
  ensureCells(f);
  if (kind === 'harvest' && t.tank && t.tank.litres + 1 > (def.tank ?? Infinity)) {
    if (!fullShown.has(t.id)) { fullShown.add(t.id); emit({ k: 'full', vehicle: v.id }); }
    return;
  }
  if (!useHopper(t, 0)) {
    if (hintedEmpty.get(t.id) !== s.tick - 1) emitEmpty(s, v, t, by);
    hintedEmpty.set(t.id, s.tick);
    return;
  }
  const width = def.width! * 1.1;
  const strip = workStrip(t, def, v.speed, dt);
  const idxs = rectCells(f, strip.c, t.dir, width, strip.depth);
  // area driven with the tool down (overlaps count again): clean lines → Perfect
  if (!f.sweep || f.sweep.kind !== kind) f.sweep = { kind, by, swept: 0 };
  f.sweep.swept += (width / 1.1) * (v.speed < 0 ? -v.speed : v.speed) * dt / (CELL * CELL);
  const root = !!def.roots;
  const r = workCells(s, f, kind === 'harvest' ? idxs.filter(i => rootOk(f, i, root)) : idxs, kind, {
    by, pay: !isParcel(s, f), xp: HAND_XP, crop, harvester: kind === 'harvest' ? t : undefined, cap: kind === 'harvest' ? def.tank ?? Infinity : undefined,
  });
  if (r.full && !fullShown.has(t.id)) { fullShown.add(t.id); emit({ k: 'full', vehicle: v.id }); }
  if (!r.full && kind === 'harvest' && t.tank && t.tank.litres + 1 <= (def.tank ?? Infinity)) fullShown.delete(t.id);
  if (r.n) {
    useHopper(t, r.n);
    emit({ k: 'cells', fieldId: f.id, cells: r.worked });
    if (kind === 'harvest') {
      const h = f.harvest && f.harvest.day === s.clock.day && f.harvest.crop === t.tank?.good ? f.harvest : undefined;
      if (h) { h.litres += r.litres; h.fertL = (h.fertL ?? 0) + r.fertL; }
      else if (t.tank?.good) f.harvest = { crop: t.tank.good as CropId, litres: r.litres, by, day: s.clock.day, perfect: false, fertL: r.fertL };
    }
    if (fieldFinished(f, kind)) finishHand(s, kind, v, t, f, by);
  } else if (!idxs.some(i => cellAllows(f, f.cells![i], kind, kind === 'sow' ? crop : undefined))) {
    // nothing here for this tool: say why once per field
    const st = f.cells![idxs[0] ?? 0];
    if (st !== undefined) hint(kind === 'harvest' && !r.full ? 'Nothing ripe to cut here' : `Can’t ${kind} ${cellState(f, st).toLowerCase().replace('_', ' ')} ground`);
  }
}

/** A root harvester lifts only roots, a combine only the rest. */
function rootOk(f: Field, i: number, root: boolean): boolean {
  const p = f.plants?.[plantOf(f.cells![i])];
  return !p || isRoot(p.crop) === root;
}
/** Tank-full notice shown (until there's room again). */
const fullShown = new Set<number>();

/** The whole field is done by hand: XP and the Perfect check, the day's tasks, the farm's history. */
function finishHand(s: GameState, kind: OpKind, v: Vehicle, t: Vehicle, f: Field, by: FarmerId) {
  const area = f.rect.w * f.rect.h;
  const perfect = !!f.sweep && f.sweep.kind === kind && f.sweep.swept <= area / (CELL * CELL) * HAND_PERFECT_SWEEP;
  f.sweep = undefined;
  f.perfect = kind === 'plough' || kind === 'cultivate' ? perfect : kind === 'sow' ? f.perfect && perfect : f.perfect;
  if (kind === 'harvest' && f.harvest) {
    f.harvest.perfect = perfect;
    f.harvest.litres = Math.round(f.harvest.litres);
    f.harvest.fertL = Math.round(f.harvest.fertL ?? 0);
    emit({ k: 'harvested', fieldId: f.id, good: f.harvest.crop as GoodId, litres: f.harvest.litres, fee: 0, perfect, by });
    if (f.harvest.crop === 'potato') noteStat(s, by, 'potatoes');
    if (f.harvest.crop === 'sugarbeet') noteStat(s, by, 'beets');
    if (f.harvest.crop === 'strawberry') noteStat(s, by, 'berries');
  }
  // the hand bonus for a whole field arrives cell by cell (fieldwork.ts); Perfect adds its 20% now
  const xp = Math.floor(fieldOpXp(area, perfect) * HAND_XP);
  if (perfect) addXp(s, xp - Math.floor(fieldOpXp(area, false) * HAND_XP));
  t.lowered = false;
  emit({ k: 'fieldDone', fieldId: f.id, kind, perfect, by, hand: true, xp, fin: by });
  if (kind !== 'fertilise') noteStat(s, by, kind === 'harvest' ? 'harvests' : kind === 'sow' ? 'sown' : 'tilled');
  noteStat(s, by, 'handJobs');
  if (perfect) noteStat(s, by, 'perfects');
  dailyProgress(s, by, kind === 'sow' ? 'handSow' : kind === 'harvest' ? 'handHarvest' : 'handTill');
  if (perfect) dailyProgress(s, by, 'perfect');
  void v;
}
