// Jobs (§7.3/§7.6): pick machines, plan the drive (drop old tool → hitch →
// road to field → lanes → park at the gate), run it tick by tick.
import { CROPS, PLANTER_CROPS, SEEDER_CROPS, isBerry, isRoot, type CropId } from '../data/crops';
import { FERT_PRICE, HOPPER_RATE, feeOf, MACHINES, OFFROAD_FACTOR, OP_RUN_COST, OP_TOOL, sowTool, turnRadius, type OpKind } from '../data/machines';
import { isGood } from '../data/goods';
import { store } from './market';
import { emit } from './events';
import { book } from './economy';
import { gridSize, markRect, opAllowed, workStrip } from './fields';
import { cellAllows, cellCount, eligible, ensureCells, fieldLitres, ripeCrop } from './cells';
import { fieldFinished, workCells } from './fieldwork';
import { noteStat } from './milestones';
import { CELL } from '../data/map';
import { isParcel, parcelRule, workable } from './team';
import { planLanes, TURN_RADIUS } from './lanes';
import { fieldGate, pathLength, route } from './nav';
import type { Field, FarmerId, GameState, Job, PathPt, Vec, Vehicle } from './state';
import { attach, byId, detach, drive, hitchPoint, pullImplement, trailOf } from './vehicles';

/** Hired drivers (§1a.3): always available — money is the only gate (§1b) — paid per 30 s of work. */
export const DRIVER_WAGE = 15;
/** Wage for a job of `eta` real seconds at 1× (1 game hour = 30 real seconds). */
export function driverWage(eta: number): number { return Math.max(1, Math.ceil(eta / 30)) * DRIVER_WAGE; }

export interface JobPlan {
  ok: boolean; error?: string;
  /** hired driver's wage (included in cost) */
  wage?: number;
  tractor?: Vehicle; implement?: Vehicle;
  cost: number; seedCost: number; runCost: number;
  /** estimated real seconds at 1× */
  eta: number;
  area: number;
  /** harvest: expected litres for us (after any contractor share), and the share */
  litres?: number; fee?: number;
  contractor?: boolean;
  /** carries on a stopped job on this field (its progress is kept) */
  resume?: boolean;
}

/** Where harvesters stand to unload into the farmyard silo, and where Bill's Harvest Co. comes from. */
export const SILO_SPOT: Vec = { x: 516, y: 741 };
export const SILO_TOP = { x: 503, y: 739, z: 13 };
export const CONTRACT_SPAWN: Vec = { x: 1016, y: 900 };

/** §5.2 yield formula without the ±5% randomness (shown before Go). */
export function expectedYield(f: Field): number {
  if (f.cells) return fieldLitres(f); // worked patch by patch: what is planted, cell by cell
  if (!isGood(f.crop)) return 0;
  const area = f.rect.w * f.rect.h;
  return area * CROPS[f.crop].yield * (1 + f.soil) * (f.fertilised ? 1.3 : 1) * (f.ploughed ? 1.05 : 1)
    * (f.inSeason ? 1.15 : 1) * (f.perfect ? 1.1 : 1);
}

const TURN_SPEED = 6.0;

/** A hand-driven job whose driver has left the cab: the field's progress waits for anyone. */
export function pausedManual(s: GameState, j: Job): boolean {
  return j.phase === 'manual' && !byId(s, j.tractor)?.drive;
}
/** In use: on a running job, driven by hand right now, or on an errand (a hand-driven tractor is never handed to a hired driver). */
export function busy(s: GameState, id: number): boolean {
  if (s.jobs.some(j => (j.tractor === id || j.implement === id) && !pausedManual(s, j))) return true;
  const v = byId(s, id);
  // stuck in a mud hole: no hired driver can take it till it's towed out
  return !!v && (!!v.drive || !!v.errand || !!v.wreck || !!v.engineOut || !!v.mud?.stuck || !!v.mud?.towed);
}
export function fieldById(s: GameState, id: number): Field | undefined {
  for (const f of s.fields) if (f.id === id) return f;
  return undefined;
}

/** Choose the best free tractor + implement for an op and price it (§7.3 "the game picks the best owned free machine combo"). */
export function planJob(s: GameState, kind: OpKind, fieldId: number, crop?: CropId, prefer?: { tractor?: number; implement?: number }, contractor = false): JobPlan {
  const f = fieldById(s, fieldId);
  const fail = (error: string): JobPlan => ({ ok: false, error, cost: 0, seedCost: 0, runCost: 0, eta: 0, area: 0 });
  if (!f) return fail('No such field');
  if (!workable(s, f)) return fail('We don’t own this field yet');
  if (s.jobs.some(j => j.fieldId === fieldId)) return fail('A hired driver is already working this field');
  if (kind !== 'harvest' && !todo(f, kind, crop)) return fail(`Nothing to ${kind} on this field`);
  const team = parcelRule(s, f, kind, true);
  if (team) return fail(team);
  if (kind === 'sow') {
    if (!crop || !CROPS[crop]) return fail('Pick a crop');
    if (!SEEDER_CROPS.includes(crop) && !PLANTER_CROPS.includes(crop)) return fail(`${CROPS[crop].name} can’t be sown by machine yet`);
  }
  if (kind === 'harvest') return planHarvest(s, f, contractor, prefer?.tractor);
  const tool = kind === 'sow' ? sowTool(crop) : OP_TOOL[kind];
  const impls = s.vehicles.filter(v => v.kind === 'implement' && MACHINES[v.model].tool === tool);
  if (!impls.length) return fail(`Needs a ${tool} — buy one in the Shop`);
  const freeImpls = impls.filter(v => !busy(s, v.id) && (v.attachedTo === undefined || !busy(s, v.attachedTo)));
  if (!freeImpls.length) return fail(`Our ${tool} is busy`);
  const tractors = s.vehicles.filter(v => v.kind === 'tractor' && !busy(s, v.id));
  if (!tractors.length) return fail('All tractors are busy');
  let best: { t: Vehicle; i: Vehicle; score: number } | null = null;
  for (const i of freeImpls) for (const t of tractors) {
    if ((MACHINES[t.model].hp ?? 0) < (MACHINES[i.model].hpNeeded ?? 0)) continue;
    if (i.attachedTo !== undefined && i.attachedTo !== t.id) continue;
    let score = (MACHINES[i.model].width ?? 0) * 100 + (MACHINES[t.model].hp ?? 0) / 10 + (t.implement === i.id ? 5 : 0);
    if (prefer?.tractor === t.id) score += 1e6;
    if (prefer?.implement === i.id) score += 1e6;
    if (!best || score > best.score) best = { t, i, score };
  }
  if (!best) {
    const need = Math.min(...freeImpls.map(i => MACHINES[i.model].hpNeeded ?? 0));
    return fail(`Needs ${need} hp`);
  }
  // only the part of the field that still needs this op is worked (and paid for)
  const area = todo(f, kind, crop) * cellArea(f);
  const resume = undefined;
  // the co-op pays fuel and seed on its own fields (team jobs); the driver is still ours
  const coop = isParcel(s, f);
  const runCost = coop ? 0 : Math.round(area * OP_RUN_COST[kind]);
  const seedCost = coop ? 0 : kind === 'sow' && crop ? Math.round(area * CROPS[crop].seedCost)
    : kind === 'fertilise' ? Math.round(area * HOPPER_RATE.spreader! * FERT_PRICE) : 0;
  const eta = estimate(s, best.t, best.i, f, kind, crop);
  const wage = driverWage(eta);
  const cost = runCost + seedCost + wage;
  if (s.money < 0) return { ok: false, error: 'We’re in the red — sell something first', tractor: best.t, implement: best.i, cost, seedCost, runCost, eta, area, wage };
  if (s.money < cost) return { ok: false, error: `Needs ${cost} coins`, tractor: best.t, implement: best.i, cost, seedCost, runCost, eta, area, wage };
  return { ok: true, tractor: best.t, implement: best.i, cost, seedCost, runCost, eta, area, wage, resume: !!resume };
}

/** A stopped (paused) job on this field that a new job of this kind would carry on. */
export function pausedJob(_s: GameState, _fieldId: number, _kind: OpKind, _crop?: CropId): Job | undefined { return undefined; }

/** Cells of the field that `kind` would change (a field never worked counts as one piece). */
export function todo(f: Field, kind: OpKind, crop?: CropId): number {
  if (f.cells) return eligible(f, kind, crop);
  return opAllowed(f, kind) ? cellCount(f) : 0;
}
const cellArea = (f: Field) => (f.rect.w * f.rect.h) / cellCount(f);
/** The cells a hired driver has nothing to do on (marked done before the job starts). */
function skipMask(f: Field, kind: OpKind, crop?: CropId): number[] {
  const n = cellCount(f);
  if (!f.cells) return new Array(n).fill(opAllowed(f, kind) ? 0 : 1);
  return f.cells.map(c => (cellAllows(f, c, kind, crop) ? 0 : 1));
}
/** What the harvester would cut here: the ripe crop with the most cells. */
function ripeOf(f: Field, roots?: boolean): { crop?: CropId; cells: number; litres: number } {
  if (f.cells) return ripeCrop(f, roots);
  if (f.state !== 'READY' || !f.crop || (roots !== undefined && isRoot(f.crop) !== roots)) return { cells: 0, litres: 0 };
  return { crop: f.crop, cells: cellCount(f), litres: expectedYield(f) };
}

function planHarvest(s: GameState, f: Field, contractor: boolean, prefer?: number): JobPlan {
  const ripe = ripeOf(f);
  if (!ripe.crop) return { ok: false, error: 'Nothing ripe to harvest here', cost: 0, seedCost: 0, runCost: 0, eta: 0, area: 0 };
  const crop = ripe.crop;
  if (isBerry(crop)) contractor = true;               // berries are picked by hand: only the crew does it
  const area = ripe.cells * cellArea(f);
  const gross = Math.round(ripe.litres);
  if (contractor) {
    const fee = Math.round(gross * feeOf(crop));
    const bill = { id: -1, model: isBerry(crop) ? 'h_pickers' : 'h_contract', kind: 'harvester', pos: CONTRACT_SPAWN, dir: { x: -1, y: 0 } } as Vehicle;
    return { ok: true, cost: 0, seedCost: 0, runCost: 0, eta: estimate(s, bill, bill, f, 'harvest', crop), area, litres: gross - fee, fee, contractor: true };
  }
  const root = isRoot(crop);
  const mine = s.vehicles.filter(v => v.kind === 'harvester' && !MACHINES[v.model].npc && !!MACHINES[v.model].roots === root);
  if (!mine.length) return { ok: false, error: root ? 'No root harvester yet — buy an Ironoak Root Lifter or hire Bill’s Harvest Co.' : 'No harvester yet — hire Bill’s Harvest Co.', cost: 0, seedCost: 0, runCost: 0, eta: 0, area };
  const free = mine.filter(v => !busy(s, v.id)).sort((a, b) => (b.id === prefer ? 1e6 : 0) + (MACHINES[b.model].width ?? 0) - (a.id === prefer ? 1e6 : 0) - (MACHINES[a.model].width ?? 0));
  if (!free.length) return { ok: false, error: 'Our harvester is busy', cost: 0, seedCost: 0, runCost: 0, eta: 0, area };
  const h = free[0];
  const runCost = Math.round(area * OP_RUN_COST.harvest);
  const eta = estimate(s, h, h, f, 'harvest', crop), wage = driverWage(eta);
  const plan: JobPlan = { ok: true, tractor: h, implement: h, cost: runCost + wage, seedCost: 0, runCost, eta, area, litres: gross, fee: 0, wage, resume: false };
  if (s.money < plan.cost) return { ...plan, ok: false, error: `Needs ${plan.cost} coins` };
  return plan;
}

function legTime(from: Vec, path: PathPt[], road: number): number {
  return pathLength(from, path, 0) / road + pathLength(from, path, 1) / (road * OFFROAD_FACTOR);
}

/** ETA = route length / speed + lane length / work speed + turns (§7.3). */
function estimate(s: GameState, t: Vehicle, i: Vehicle, f: Field, kind: OpKind, crop?: CropId): number {
  const road = MACHINES[t.model].roadSpeed ?? 6;
  let pos = t.pos, secs = 0;
  if (t.id !== i.id && t.implement !== i.id) {
    const cur = byId(s, t.implement);
    if (cur?.home) { const p = route(pos, cur.home); secs += legTime(pos, p, road) + 3; pos = cur.home; }
    const h = hitchPoint(t.model, i);
    const p = route(pos, h.pos); secs += legTime(pos, p, road) + 3; pos = h.pos;
  }
  const def = MACHINES[i.model];
  const plan = planLanes(f.rect, def.width!, t.id === i.id ? 0 : trailOf(t.model, i.model), pos, turnRadius(t.model), laneDone(f, { mask: skipMask(f, kind, crop) } as Job));
  const r = route(pos, plan.entry);
  secs += legTime(pos, r, road);
  secs += pathLength(plan.entry, plan.path, 2) / (def.workSpeed || 3) + pathLength(plan.entry, plan.path, 3) / Math.min(TURN_SPEED, Math.sqrt(0.3 * 9.81 * turnRadius(t.model)));
  return Math.round(secs);
}

/** startJob command. Returns an error string, or null when the job started. */
export function startJob(s: GameState, by: FarmerId, kind: OpKind, fieldId: number, crop?: CropId, prefer?: { tractor?: number; implement?: number }, contractor = false): string | null {
  const plan = planJob(s, kind, fieldId, crop, prefer, contractor);
  if (!plan.ok) return plan.error!;
  const f = fieldById(s, fieldId)!;
  ensureCells(f);
  if (kind === 'harvest') return startHarvest(s, by, f, plan);
  const t = plan.tractor!, i = plan.implement!;
  // cells that don't need this op count as done from the start: the driver skips those lanes
  const mask = skipMask(f, kind, kind === 'sow' ? crop : undefined);
  const job: Job = {
    id: s.nextId++, kind, fieldId, crop: kind === 'sow' ? crop : undefined,
    tractor: t.id, implement: i.id, by, startedBy: by,
    phase: 'route', mask, covered: mask.reduce((a, b) => a + b, 0), total: mask.length,
    cost: plan.cost, startedTick: s.tick, work: [],
  };
  s.money -= plan.cost;
  book(s, 'work', -(plan.cost - (plan.wage ?? 0)));
  book(s, 'drivers', -(plan.wage ?? 0));
  s.jobs.push(job);
  t.user = by;
  if (t.implement === i.id) enterRoute(s, job, t);
  else if (t.implement !== undefined) {
    job.phase = 'drop';
    const cur = byId(s, t.implement)!;
    setPath(t, cur.home ? route(t.pos, approachHome(t, cur)) : []);
  } else {
    job.phase = 'hitch';
    setPath(t, route(t.pos, hitchPoint(t.model, i).pos));
  }
  emit({ k: 'jobStart', jobId: job.id, fieldId, tractor: t.id });
  return null;
}


function startHarvest(s: GameState, by: FarmerId, f: Field, plan: JobPlan): string | null {
  const crop = ripeOf(f).crop!;
  let h: Vehicle;
  if (plan.contractor) {
    h = {
      id: s.nextId++, model: isBerry(crop) ? 'h_pickers' : 'h_contract', kind: 'harvester', pos: { ...CONTRACT_SPAWN }, dir: { x: -1, y: 0 }, speed: 0,
      mode: 'driving', path: [], pathIdx: 0, lowered: false, parkedTick: s.tick, dirt: 0, user: isBerry(crop) ? 'Pickers' : 'Bill',
    };
    s.vehicles.push(h);
  } else {
    h = plan.tractor!;
    h.user = by;
  }
  // the grain: cell by cell as it is cut (§5.2 formula per cell), minus Bill's share
  if (!h.tank?.litres) h.tank = { good: isGood(crop) ? crop : undefined, litres: 0 };
  const mask = skipMask(f, 'harvest', crop);
  const job: Job = {
    id: s.nextId++, kind: 'harvest', fieldId: f.id, crop,
    tractor: h.id, implement: h.id, by, startedBy: by,
    phase: 'route', mask, covered: mask.reduce((a, b) => a + b, 0), total: mask.length,
    cost: plan.cost, startedTick: s.tick, work: [],
    contractor: plan.contractor, yieldL: plan.litres ?? 0, got: 0,
  };
  s.money -= plan.cost;
  book(s, 'work', -(plan.cost - (plan.wage ?? 0)));
  book(s, 'drivers', -(plan.wage ?? 0));
  s.jobs.push(job);
  enterRoute(s, job, h);
  emit({ k: 'jobStart', jobId: job.id, fieldId: f.id, tractor: h.id });
  return null;
}

/**
 * Stop a job. Work already done is never undone: a job that has covered part of the field is
 * kept as a paused job, so anyone can carry on by hand or send a hired driver for the rest.
 */
export function cancelJob(s: GameState, by: FarmerId, jobId: number): string | null {
  const idx = s.jobs.findIndex(j => j.id === jobId);
  if (idx < 0) return 'No such job';
  const job = s.jobs[idx];
  void by;
  const t = byId(s, job.tractor);
  const tool = byId(s, job.implement);
  // what was done stays done (it's in the field's cells): anyone can carry on, by hand or hired
  s.jobs.splice(idx, 1);
  // grain already on board is never lost (P6): it goes to the silo
  if (t?.tank?.good && t.tank.litres > 0) { store(s, t.tank.good, t.tank.litres, job.startedBy); t.tank.litres = 0; }
  if (tool && tool !== t) tool.lowered = false;
  if (t && job.contractor) s.vehicles.splice(s.vehicles.indexOf(t), 1);
  else if (t) park(s, t);
  if (t?.kind === 'harvester') t.lowered = false;
  return null;
}

/** Lane test for planLanes: is the strip `b0..b1` across the field already ≥ 90% done in this job? */
function laneDone(f: Field, job: Job): (b0: number, b1: number) => boolean {
  const { cols, rows } = gridSize(f);
  const alongX = f.rect.w >= f.rect.h;
  return (b0, b1) => {
    const n = alongX ? rows : cols, m = alongX ? cols : rows;
    const k0 = Math.max(0, Math.floor(b0 / CELL)), k1 = Math.min(n - 1, Math.ceil(b1 / CELL) - 1);
    let done = 0, all = 0;
    for (let k = k0; k <= k1; k++) for (let a = 0; a < m; a++) {
      all++;
      if (job.mask[alongX ? k * cols + a : a * cols + k]) done++;
    }
    return all > 0 && done >= all * 0.9;
  };
}

/** Where the tractor stands so its implement ends up on its home spot. */
function approachHome(t: Vehicle, impl: Vehicle): Vec {
  const h = impl.home!;
  const off = MACHINES[t.model].length / 2 + 0.4 + MACHINES[impl.model].length / 2;
  return { x: h.x + h.dx * off, y: h.y + h.dy * off };
}

function setPath(v: Vehicle, p: PathPt[]) { v.path = p; v.pathIdx = 0; v.mode = p.length ? 'driving' : 'parked'; }

export function park(s: GameState, t: Vehicle) {
  t.path = []; t.pathIdx = 0; t.speed = 0; t.mode = 'parked'; t.parkedTick = s.tick;
  if (t.user) t.lastDriver = t.user;
  t.user = undefined;
  const impl = byId(s, t.implement);
  if (impl) { impl.lowered = false; impl.speed = 0; }
}

function enterRoute(s: GameState, job: Job, t: Vehicle) {
  const f = fieldById(s, job.fieldId)!;
  const i = byId(s, job.implement)!;
  const plan = planLanes(f.rect, MACHINES[i.model].width!, t.id === i.id ? 0 : trailOf(t.model, i.model), t.pos, turnRadius(t.model), job.covered ? laneDone(f, job) : undefined);
  job.work = plan.path;
  job.phase = 'route';
  setPath(t, route(t.pos, plan.entry));
}

/**
 * Fetch a tool (M8.7): a parked tractor drives itself to an implement and hitches it, leaving
 * its old one at home first. Picks the nearest free tractor strong enough unless one is named.
 */
export function fetchTool(s: GameState, by: FarmerId, implId: number, tractorId?: number): string | null {
  const i = byId(s, implId);
  if (!i || (i.kind !== 'implement' && i.kind !== 'trailer')) return 'Pick a tool to hitch';
  if (busy(s, i.id) || (i.attachedTo !== undefined && busy(s, i.attachedTo))) return 'That tool is busy';
  if (i.attachedTo !== undefined) return `Already hitched to ${MACHINES[byId(s, i.attachedTo)?.model ?? '']?.name ?? 'a tractor'}`;
  const need = MACHINES[i.model].hpNeeded ?? 0;
  let best: Vehicle | undefined, bd = Infinity;
  for (const t of s.vehicles) {
    if (t.kind !== 'tractor' || MACHINES[t.model].npc || busy(s, t.id)) continue;
    if (tractorId !== undefined && t.id !== tractorId) continue;
    if ((MACHINES[t.model].hp ?? 0) < need) continue;
    const dx = t.pos.x - i.pos.x, dy = t.pos.y - i.pos.y;
    const d = dx * dx + dy * dy + (t.implement !== undefined ? 1e6 : 0);
    if (d < bd) { bd = d; best = t; }
  }
  if (!best) {
    if (tractorId !== undefined) { const t = byId(s, tractorId); if (t && (MACHINES[t.model].hp ?? 0) < need) return `Needs ${need} hp`; return 'That tractor is busy'; }
    return s.vehicles.some(t => t.kind === 'tractor' && !MACHINES[t.model].npc && (MACHINES[t.model].hp ?? 0) >= need) ? 'All tractors are busy' : `Needs a ${need} hp tractor`;
  }
  const t = best;
  // a hand job left paused on this tool moves to this tractor
  for (const j of s.jobs) if (j.implement === i.id && pausedManual(s, j)) j.tractor = t.id;
  t.user = by;
  if (t.implement !== undefined) {
    const cur = byId(s, t.implement)!;
    t.errand = { implement: i.id, phase: 'drop', by };
    setPath(t, cur.home ? route(t.pos, approachHome(t, cur)) : []);
  } else {
    t.errand = { implement: i.id, phase: 'hitch', by };
    setPath(t, route(t.pos, hitchPoint(t.model, i).pos));
  }
  if (!t.path.length) t.mode = 'driving';
  emit({ k: 'fetch', tractor: t.id, implement: i.id });
  return null;
}

/** Call an errand off: the tractor parks where it is. */
export function stopErrand(s: GameState, id: number) {
  const t = byId(s, id);
  if (!t?.errand) return;
  t.errand = undefined;
  park(s, t);
}

function tickErrands(s: GameState, dt: number) {
  for (const t of s.vehicles) {
    const e = t.errand;
    if (!e) continue;
    const i = byId(s, e.implement);
    // the tool went elsewhere meanwhile (sold, hitched by someone else, taken by a job)
    if (!i || (i.attachedTo !== undefined && i.attachedTo !== t.id) || s.jobs.some(j => j.implement === i.id && !pausedManual(s, j))) { stopErrand(s, t.id); continue; }
    const arrived = drive(s, t, dt);
    pullImplement(s, t);
    if (!arrived) continue;
    if (e.phase === 'drop') {
      const cur = byId(s, t.implement);
      if (cur?.home) { cur.pos = { x: cur.home.x, y: cur.home.y }; cur.dir = { x: cur.home.dx, y: cur.home.dy }; }
      detach(s, t);
      e.phase = 'hitch';
      setPath(t, route(t.pos, hitchPoint(t.model, i).pos));
      continue;
    }
    const h = hitchPoint(t.model, i);
    t.pos = h.pos; t.dir = h.dir; t.speed = 0;
    attach(s, t, i);
    i.lowered = false;
    emit({ k: 'hitch', tractor: t.id, implement: i.id });
    t.errand = undefined;
    park(s, t);
  }
}

/** Run all jobs for one tick of `dt` simulated seconds. */
export function tickJobs(s: GameState, dt: number) {
  tickErrands(s, dt);
  for (const job of s.jobs.slice()) {
    if (job.phase === 'manual') continue; // driven by hand: see manual.ts
    const t = byId(s, job.tractor), i = byId(s, job.implement), f = fieldById(s, job.fieldId);
    if (!t || !i || !f) { s.jobs.splice(s.jobs.indexOf(job), 1); continue; }
    const arrived = job.phase === 'unload' ? false : drive(s, t, dt);
    pullImplement(s, t);
    switch (job.phase) {
      case 'drop':
        if (arrived) {
          const cur = byId(s, t.implement);
          if (cur?.home) { cur.pos = { x: cur.home.x, y: cur.home.y }; cur.dir = { x: cur.home.dx, y: cur.home.dy }; }
          detach(s, t);
          job.phase = 'hitch';
          setPath(t, route(t.pos, hitchPoint(t.model, i).pos));
        }
        break;
      case 'hitch':
        if (arrived) {
          const h = hitchPoint(t.model, i);
          t.pos = h.pos; t.dir = h.dir; t.speed = 0;
          attach(s, t, i);
          emit({ k: 'hitch', tractor: t.id, implement: i.id });
          enterRoute(s, job, t);
        }
        break;
      case 'route':
        if (arrived) { job.phase = 'work'; setPath(t, job.work); t.mode = 'working'; }
        break;
      case 'work': {
        const wp = t.path[t.pathIdx];
        const down = !!wp && wp.low === 1;
        if (down !== i.lowered) { i.lowered = down; emit({ k: 'lower', vehicle: i.id, down }); }
        if (down) {
          // forgiving coverage: the strip counted is 10% wider than the tool (§7.1 "no gaps")
          const strip = workStrip(i, MACHINES[i.model], t.speed, dt);
          const cells = markRect(f, job, strip.c, i.dir, MACHINES[i.model].width! * 1.1, strip.depth);
          if (cells.length) {
            const r = hiredWork(s, job, f, t, cells);
            if (r.worked.length) emit({ k: 'cells', fieldId: f.id, cells: r.worked });
            if (r.full) {
              // the tank filled: the cells it couldn't take are left for when it comes back
              const done = new Set(r.worked);
              for (const c of cells) if (!done.has(c) && cellAllows(f, f.cells![c], 'harvest', job.crop)) { job.mask[c] = 0; job.covered--; }
            }
          }
        }
        if (arrived || job.covered >= job.total * 0.995) finishWork(s, job, t, i, f);
        else if (job.kind === 'harvest' && t.tank!.litres + 1 >= (MACHINES[t.model].tank ?? Infinity)) {
          // tank full (§7.5): default "Go to silo", then come back and carry on
          job.resume = Math.max(0, t.pathIdx - 2);
          i.lowered = false;
          emit({ k: 'full', vehicle: t.id });
          job.phase = 'toSilo';
          setPath(t, route(t.pos, SILO_SPOT));
        }
        break;
      }
      case 'toSilo':
        if (arrived) { job.phase = 'unload'; t.mode = 'unloading'; t.speed = 0; }
        break;
      case 'unload': {
        const tank = t.tank!;
        const n = Math.min(tank.litres, Math.ceil((MACHINES[t.model].unloadRate ?? 400) * dt));
        if (n > 0 && tank.good) { store(s, tank.good, n, job.startedBy); tank.litres -= n; }
        if (tank.litres <= 0) {
          tank.litres = 0;
          emit({ k: 'stored', good: tank.good!, litres: job.got! });
          if (!job.finished) {
            job.phase = 'return';
            setPath(t, route(t.pos, job.work[job.resume ?? 0]));
          } else if (job.contractor) {
            job.phase = 'leave';
            setPath(t, route(t.pos, CONTRACT_SPAWN));
          } else {
            park(s, t);
            s.jobs.splice(s.jobs.indexOf(job), 1);
            emit({ k: 'jobDone', jobId: job.id, fieldId: f.id, tractor: t.id });
          }
        }
        break;
      }
      case 'return':
        if (arrived) { job.phase = 'work'; t.path = job.work; t.pathIdx = job.resume ?? 0; t.mode = 'working'; }
        break;
      case 'leave':
        if (arrived) {
          s.vehicles.splice(s.vehicles.indexOf(t), 1);
          s.jobs.splice(s.jobs.indexOf(job), 1);
          emit({ k: 'jobDone', jobId: job.id, fieldId: f.id, tractor: t.id });
        }
        break;
      case 'exit':
        if (arrived) {
          park(s, t);
          s.jobs.splice(s.jobs.indexOf(job), 1);
          emit({ k: 'jobDone', jobId: job.id, fieldId: f.id, tractor: t.id });
        }
        break;
    }
  }
}

export function credit(job: Job, t: Vehicle, n: number) {
  if (n <= 0) return;
  job.got! += n;
  t.tank!.litres += n;
}

/** A hired driver (or Bill) works these cells: no fuel / seed per m² (paid up front), XP as it goes. */
function hiredWork(s: GameState, job: Job, f: Field, t: Vehicle, cells: number[], noCap = false) {
  const harvest = job.kind === 'harvest';
  const r = workCells(s, f, cells, job.kind, {
    by: job.startedBy, pay: false, xp: job.contractor ? 0 : 1, crop: job.crop,
    harvester: harvest ? t : undefined, cap: harvest && !noCap ? MACHINES[t.model].tank ?? Infinity : undefined,
    fee: job.contractor ? feeOf(job.crop ?? null) : 0,
  });
  if (harvest) { job.got = (job.got ?? 0) + r.litres; job.gotFert = (job.gotFert ?? 0) + r.fertL; }
  return r;
}

function finishWork(s: GameState, job: Job, t: Vehicle, i: Vehicle, f: Field) {
  // hired / auto-driven work is never Perfect: that is the reward for driving yourself (§1a.4)
  const perfect = false;
  // the last few % "sweep-fill" (§7.1): cells the lanes just missed are done too
  const rest: number[] = [];
  for (let k = 0; k < job.mask.length; k++) if (!job.mask[k]) rest.push(k);
  if (rest.length) { const r = hiredWork(s, job, f, t, rest, true); if (r.worked.length) emit({ k: 'cells', fieldId: f.id, cells: r.worked }); }
  if (job.kind === 'harvest') {
    const good = t.tank!.good!;
    // the last part of a litre goes in too
    if (t.tank!.frac) { t.tank!.litres += Math.round(t.tank!.frac); t.tank!.frac = 0; }
    const net = Math.round(job.got ?? 0);
    const gross = job.contractor ? Math.round(net / (1 - feeOf(job.crop ?? null))) : net;
    f.harvest = { crop: job.crop ?? (good as CropId), litres: net, by: job.startedBy, day: s.clock.day, perfect: false, fertL: Math.round(job.gotFert ?? 0) };
    emit({ k: 'harvested', fieldId: f.id, good, litres: net, fee: gross - net, perfect: false, by: job.startedBy });
  }
  if (fieldFinished(f, job.kind)) {
    if (job.kind === 'plough' || job.kind === 'cultivate') f.perfect = false;
    if (job.kind !== 'fertilise') noteStat(s, job.startedBy, job.kind === 'harvest' ? 'harvests' : job.kind === 'sow' ? 'sown' : 'tilled');
    if (job.kind === 'harvest' && job.crop === 'potato') noteStat(s, job.startedBy, 'potatoes');
    if (job.kind === 'harvest' && job.crop === 'sugarbeet') noteStat(s, job.startedBy, 'beets');
    if (job.kind === 'harvest' && job.crop === 'strawberry') noteStat(s, job.startedBy, 'berries');
  }
  i.lowered = false;
  job.mask.fill(1);
  job.covered = job.total;
  emit({ k: 'fieldDone', fieldId: f.id, kind: job.kind, perfect, by: job.startedBy });
  if (job.kind === 'harvest') {
    job.finished = true;
    job.phase = 'toSilo';
    setPath(t, route(t.pos, SILO_SPOT));
  } else {
    job.phase = 'exit';
    setPath(t, route(t.pos, fieldGate(f.rect)));
  }
  t.mode = 'driving';
}

export { TURN_RADIUS };
