// Hired hands and routines (§14, M11). A worker is paid by the day and carries up to three routine cards.
// Field routines start the same auto-driven jobs a hired driver does (so machines, fuel, seed and wages work
// exactly as before); morning routines feed and collect, and sell at a price the owner chose. Everything is a
// command or part of the clock — offline catch-up lets the hands carry on in the time the farm sat closed.
import { CROPS, PLANTER_CROPS, SEEDER_CROPS, type CropId } from '../data/crops';
import { GOODS, GOOD_IDS, QUICK_SELL } from '../data/goods';
import { MADE_IDS } from '../data/production';
import { CHECK_TICKS, MAX_ROUTINES, MAX_WORKERS, PER_WORKER, RULES, SELL_PCTS, KEEP_LITRES, WORKER_FACES, WORKER_NAMES, WORKER_WAGE, type RuleSpec } from '../data/workers';
import { animalMorning, collectPens, feedPen, sellProduct } from './animals';
import { book } from './economy';
import { emit } from './events';
import { fieldById, startJob } from './jobs';
import { price } from './market';
import { checkMilestones } from './milestones';
import { sellMade } from './production';
import type { FarmerId, GameState } from './state';

export interface Routine {
  id: number;
  kind: RuleSpec['kind'];
  field?: number; crop?: CropId; good?: string; pct?: number; keep?: number;
  /** what it is waiting for, for the card ("Needs 450 coins") */
  note?: string;
  /** times it did its job */
  runs: number;
}
export interface Worker {
  id: number; name: string; face: string; since: number; routines: Routine[];
  /** the job it is on at present */
  job?: number; tasks: number;
}
export interface CrewState { workers: Worker[]; hired: number; done: number; paid: number; nextRoutine: number }

export const emptyCrew = (): CrewState => ({ workers: [], hired: 0, done: 0, paid: 0, nextRoutine: 1 });
const ensure = (s: GameState): CrewState => (s.crew ??= emptyCrew());
export const crewOf = (s: GameState) => s.crew?.workers ?? [];
export const crewWages = (s: GameState) => crewOf(s).length * WORKER_WAGE;
export const routineCount = (s: GameState) => crewOf(s).reduce((n, w) => n + w.routines.length, 0);
export const workerOf = (s: GameState, id: number) => crewOf(s).find(w => w.id === id);

// ------------------------------------------------------------------ commands
export function hireWorker(s: GameState, by: FarmerId): string | null {
  const c = ensure(s);
  if (c.workers.length >= MAX_WORKERS) return `The farm has room for ${MAX_WORKERS} hands`;
  const n = c.hired++;
  const w: Worker = { id: s.nextId++, name: WORKER_NAMES[n % WORKER_NAMES.length], face: WORKER_FACES[n % WORKER_FACES.length], since: s.clock.day, routines: [], tasks: 0 };
  c.workers.push(w);
  emit({ k: 'crewHired', worker: w.name, by });
  checkMilestones(s, by);
  return null;
}
export function fireWorker(s: GameState, by: FarmerId, id: number): string | null {
  const c = ensure(s), i = c.workers.findIndex(w => w.id === id);
  if (i < 0) return 'No such worker';
  const [w] = c.workers.splice(i, 1);
  emit({ k: 'crewLeft', worker: w.name, by });
  return null;
}
export function addRoutine(s: GameState, _by: FarmerId, workerId: number, spec: RuleSpec): string | null {
  const w = workerOf(s, workerId);
  if (!w) return 'No such worker';
  if (!spec || !(spec.kind in RULES)) return 'Unknown routine';
  if (w.routines.length >= PER_WORKER) return `${w.name} already has ${PER_WORKER} routines`;
  if (routineCount(s) >= MAX_ROUTINES) return `The farm can run ${MAX_ROUTINES} routines`;
  const r: Routine = { id: ensure(s).nextRoutine++, kind: spec.kind, runs: 0 };
  switch (spec.kind) {
    case 'field': {
      const f = fieldById(s, Number(spec.field));
      if (!f?.owned) return 'Pick one of our fields';
      if (!spec.crop || !CROPS[spec.crop] || (!SEEDER_CROPS.includes(spec.crop) && !PLANTER_CROPS.includes(spec.crop)) || spec.crop === 'grass') return 'Pick a crop that can be sown by machine';
      if (crewOf(s).some(x => x.routines.some(q => q.kind === 'field' && q.field === f.id))) return 'Someone already looks after that field';
      r.field = f.id; r.crop = spec.crop;
      break;
    }
    case 'sell': {
      if (!spec.good || !GOOD_IDS.includes(spec.good)) return 'Pick a crop';
      if (!SELL_PCTS.includes(Number(spec.pct))) return 'Pick a price';
      const keep = spec.keep ?? 0;
      if (!KEEP_LITRES.includes(keep)) return 'Pick how much to keep';
      r.good = spec.good; r.pct = Number(spec.pct); r.keep = keep;
      break;
    }
    case 'animals': case 'goods':
      if (crewOf(s).some(x => x.routines.some(q => q.kind === spec.kind))) return 'That is already on someone’s list';
      break;
  }
  w.routines.push(r);
  return null;
}
export function removeRoutine(s: GameState, _by: FarmerId, workerId: number, id: number): string | null {
  const w = workerOf(s, workerId);
  if (!w) return 'No such worker';
  const i = w.routines.findIndex(r => r.id === id);
  if (i < 0) return 'No such routine';
  w.routines.splice(i, 1);
  return null;
}

// ------------------------------------------------------------------ the day's work
const did = (s: GameState, w: Worker, r: Routine, what: string, d: { field?: number; coins?: number; good?: string; n?: number } = {}) => {
  r.runs++; w.tasks++;
  const c = ensure(s); c.done++;
  emit({ k: 'crewDid', worker: w.name, what, field: d.field, coins: d.coins, good: d.good, n: d.n, by: s.owner });
  checkMilestones(s, s.owner);
};

/** Look round: every idle hand tries its field routines. Returns how many jobs it started. */
export function tickWorkers(s: GameState): number {
  const c = s.crew;
  if (!c?.workers.length) return 0;
  let started = 0;
  for (const w of c.workers) {
    if (w.job !== undefined && !s.jobs.some(j => j.id === w.job)) w.job = undefined;
    if (w.job !== undefined) continue;
    for (const r of w.routines) {
      if (r.kind !== 'field') continue;
      if (fieldRoutine(s, w, r)) { started++; break; }
    }
  }
  return started;
}

function fieldRoutine(s: GameState, w: Worker, r: Routine): boolean {
  const f = fieldById(s, r.field!);
  if (!f?.owned) { r.note = 'We no longer own this field'; return false; }
  const kinds = f.state === 'READY' ? (['harvest'] as const) : f.state === 'STUBBLE' ? (['plough', 'cultivate'] as const)
    : f.state === 'CULTIVATED' || f.state === 'PLOUGHED' ? (['sow'] as const) : null;
  if (!kinds) { r.note = undefined; return false; }                       // growing: nothing to do yet
  let first: string | null = null;
  for (const kind of kinds) {
    let err = startJob(s, s.owner, kind, f.id, kind === 'sow' ? r.crop : undefined);
    if (err && kind === 'harvest' && /harvester/i.test(err)) err = startJob(s, s.owner, 'harvest', f.id, undefined, undefined, true);   // no harvester of our own: Bill’s crew
    if (!err) {
      r.note = undefined;
      w.job = s.jobs[s.jobs.length - 1].id;
      did(s, w, r, kind, { field: f.num });
      return true;
    }
    first ??= err;
  }
  r.note = first ?? undefined;
  return false;
}

/** 06:00: the hands' morning round, around the animals' own morning (feed → they make things → collect). */
export function morningRound(s: GameState) {
  const hands = crewOf(s);
  const rule = (k: string) => { for (const w of hands) for (const r of w.routines) if (r.kind === k) return { w, r }; return null; };
  const rounds = rule('animals');
  if (rounds) for (const p of s.animals?.pens ?? []) if (p.count > 0) feedPen(s, s.owner, p.animal);
  animalMorning(s);
  if (rounds) {
    const before = s.animals ? Object.values(s.animals.stock).reduce((n, v) => n + (v ?? 0), 0) : 0;
    collectPens(s, s.owner);
    const after = s.animals ? Object.values(s.animals.stock).reduce((n, v) => n + (v ?? 0), 0) : 0;
    rounds.r.note = undefined;
    did(s, rounds.w, rounds.r, 'animals', { n: Math.round(after - before) });
  }
  for (const w of hands) for (const r of w.routines) {
    if (r.kind === 'sell') sellRoutine(s, w, r);
  }
  const g = rule('goods');
  if (g) {
    const m0 = s.money;
    if (s.animals) for (const k of Object.keys(s.animals.stock) as 'egg'[]) if ((s.animals.stock[k] ?? 0) >= 1) sellProduct(s, s.owner, k);
    for (const i of MADE_IDS) sellMade(s, s.owner, i);
    if (s.money > m0) did(s, g.w, g.r, 'goods', { coins: s.money - m0 });
  }
}

function sellRoutine(s: GameState, w: Worker, r: Routine) {
  const g = r.good as keyof typeof GOODS;
  const today = price(s, g), want = Math.round(GOODS[g].base * (r.pct ?? 100) / 100);
  const l = Math.floor((s.storage[g] ?? 0) - (r.keep ?? 0));
  if (l < 1) { r.note = 'Nothing to sell'; return; }
  if (today < want) { r.note = `Waiting for ${want} a tonne (today ${today})`; return; }
  const coins = Math.round((l / 1000) * today * QUICK_SELL);
  s.storage[g] = (s.storage[g] ?? 0) - l;
  if (!s.storage[g]) delete s.storage[g];
  s.money += coins;
  book(s, 'sales', coins);
  r.note = undefined;
  did(s, w, r, 'sell', { coins, good: g, n: l });
}

