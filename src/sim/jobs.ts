// Jobs (§7.3/§7.6): pick machines, plan the drive (drop old tool → hitch →
// road to field → lanes → park at the gate), run it tick by tick.
import { CROPS, type CropId } from '../data/crops';
import { MACHINES, OFFROAD_FACTOR, OP_RUN_COST, OP_TOOL, type OpKind } from '../data/machines';
import { emit } from './events';
import { completeOp, gridSize, markRect, opAllowed } from './fields';
import { planLanes, TURN_RADIUS } from './lanes';
import { fieldGate, pathLength, route } from './nav';
import type { Field, FarmerId, GameState, Job, PathPt, Vec, Vehicle } from './state';
import { attach, byId, detach, drive, hitchPoint, pullImplement, trailOf } from './vehicles';

export interface JobPlan {
  ok: boolean; error?: string;
  tractor?: Vehicle; implement?: Vehicle;
  cost: number; seedCost: number; runCost: number;
  /** estimated real seconds at 1× */
  eta: number;
  area: number;
}

const TURN_SPEED = 6.0;

function busy(s: GameState, id: number): boolean {
  return s.jobs.some(j => j.tractor === id || j.implement === id);
}
export function fieldById(s: GameState, id: number): Field | undefined {
  for (const f of s.fields) if (f.id === id) return f;
  return undefined;
}

/** Choose the best free tractor + implement for an op and price it (§7.3 "the game picks the best owned free machine combo"). */
export function planJob(s: GameState, kind: OpKind, fieldId: number, crop?: CropId, prefer?: { tractor?: number; implement?: number }): JobPlan {
  const f = fieldById(s, fieldId);
  const fail = (error: string): JobPlan => ({ ok: false, error, cost: 0, seedCost: 0, runCost: 0, eta: 0, area: 0 });
  if (!f) return fail('No such field');
  if (!f.owned) return fail('We don’t own this field yet');
  if (s.jobs.some(j => j.fieldId === fieldId)) return fail('Someone is already working this field');
  if (!opAllowed(f, kind)) return fail(`Can’t ${kind} a field that is ${f.state.toLowerCase()}`);
  if (kind === 'sow') {
    if (!crop || !CROPS[crop]) return fail('Pick a crop');
    if (CROPS[crop].unlock > s.progression.level) return fail(`${CROPS[crop].name} unlocks at level ${CROPS[crop].unlock}`);
  }
  const tool = OP_TOOL[kind];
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
  const area = f.rect.w * f.rect.h;
  const runCost = Math.round(area * OP_RUN_COST[kind]);
  const seedCost = kind === 'sow' && crop ? Math.round(area * CROPS[crop].seedCost) : 0;
  const cost = runCost + seedCost;
  const eta = estimate(s, best.t, best.i, f);
  if (s.money < 0) return { ok: false, error: 'We’re in the red — sell something first', tractor: best.t, implement: best.i, cost, seedCost, runCost, eta, area };
  if (s.money < cost) return { ok: false, error: `Needs ${cost} coins`, tractor: best.t, implement: best.i, cost, seedCost, runCost, eta, area };
  return { ok: true, tractor: best.t, implement: best.i, cost, seedCost, runCost, eta, area };
}

function legTime(from: Vec, path: PathPt[], road: number): number {
  return pathLength(from, path, 0) / road + pathLength(from, path, 1) / (road * OFFROAD_FACTOR);
}

/** ETA = route length / speed + lane length / work speed + turns (§7.3). */
function estimate(s: GameState, t: Vehicle, i: Vehicle, f: Field): number {
  const road = MACHINES[t.model].roadSpeed ?? 6;
  let pos = t.pos, secs = 0;
  if (t.implement !== i.id) {
    const cur = byId(s, t.implement);
    if (cur?.home) { const p = route(pos, cur.home); secs += legTime(pos, p, road) + 3; pos = cur.home; }
    const h = hitchPoint(t.model, i);
    const p = route(pos, h.pos); secs += legTime(pos, p, road) + 3; pos = h.pos;
  }
  const def = MACHINES[i.model];
  const plan = planLanes(f.rect, def.width!, trailOf(t.model, i.model), pos);
  const r = route(pos, plan.entry);
  secs += legTime(pos, r, road);
  secs += pathLength(plan.entry, plan.path, 2) / (def.workSpeed || 3) + pathLength(plan.entry, plan.path, 3) / TURN_SPEED;
  return Math.round(secs);
}

/** startJob command. Returns an error string, or null when the job started. */
export function startJob(s: GameState, by: FarmerId, kind: OpKind, fieldId: number, crop?: CropId, prefer?: { tractor?: number; implement?: number }): string | null {
  const plan = planJob(s, kind, fieldId, crop, prefer);
  if (!plan.ok) return plan.error!;
  const f = fieldById(s, fieldId)!;
  const t = plan.tractor!, i = plan.implement!;
  const { cols, rows } = gridSize(f);
  const job: Job = {
    id: s.nextId++, kind, fieldId, crop: kind === 'sow' ? crop : undefined,
    tractor: t.id, implement: i.id, by, startedBy: by,
    phase: 'route', mask: new Array(cols * rows).fill(0), covered: 0, total: cols * rows,
    cost: plan.cost, startedTick: s.tick, work: [],
  };
  s.money -= plan.cost;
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

export function cancelJob(s: GameState, by: FarmerId, jobId: number): string | null {
  const idx = s.jobs.findIndex(j => j.id === jobId);
  if (idx < 0) return 'No such job';
  const job = s.jobs[idx];
  void by;
  s.jobs.splice(idx, 1);
  const t = byId(s, job.tractor);
  if (t) park(s, t);
  return null;
}

/** Where the tractor stands so its implement ends up on its home spot. */
function approachHome(t: Vehicle, impl: Vehicle): Vec {
  const h = impl.home!;
  const off = MACHINES[t.model].length / 2 + 0.4 + MACHINES[impl.model].length / 2;
  return { x: h.x + h.dx * off, y: h.y + h.dy * off };
}

function setPath(v: Vehicle, p: PathPt[]) { v.path = p; v.pathIdx = 0; v.mode = p.length ? 'driving' : 'parked'; }

function park(s: GameState, t: Vehicle) {
  t.path = []; t.pathIdx = 0; t.speed = 0; t.mode = 'parked'; t.parkedTick = s.tick;
  if (t.user) t.lastDriver = t.user;
  t.user = undefined;
  const impl = byId(s, t.implement);
  if (impl) { impl.lowered = false; impl.speed = 0; }
}

function enterRoute(s: GameState, job: Job, t: Vehicle) {
  const f = fieldById(s, job.fieldId)!;
  const i = byId(s, job.implement)!;
  const plan = planLanes(f.rect, MACHINES[i.model].width!, trailOf(t.model, i.model), t.pos);
  job.work = plan.path;
  job.phase = 'route';
  setPath(t, route(t.pos, plan.entry));
}

/** Run all jobs for one tick of `dt` simulated seconds. */
export function tickJobs(s: GameState, dt: number) {
  for (const job of s.jobs.slice()) {
    const t = byId(s, job.tractor), i = byId(s, job.implement), f = fieldById(s, job.fieldId);
    if (!t || !i || !f) { s.jobs.splice(s.jobs.indexOf(job), 1); continue; }
    const arrived = drive(s, t, dt);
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
          const cells = markRect(f, job, i.pos, i.dir, MACHINES[i.model].width! * 1.1, 2 + t.speed * dt);
          if (cells.length) emit({ k: 'cells', fieldId: f.id, cells });
        }
        if (arrived || job.covered >= job.total * 0.995) finishWork(s, job, t, i, f);
        break;
      }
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

function finishWork(s: GameState, job: Job, t: Vehicle, i: Vehicle, f: Field) {
  const perfect = job.covered / job.total >= 0.99;
  completeOp(s, f, job);
  i.lowered = false;
  // the last few % "sweep-fill" (§7.1)
  job.mask.fill(1);
  job.covered = job.total;
  job.phase = 'exit';
  emit({ k: 'fieldDone', fieldId: f.id, kind: job.kind, perfect, by: job.startedBy });
  setPath(t, route(t.pos, fieldGate(f.rect)));
  t.mode = 'driving';
}

export { TURN_RADIUS };
