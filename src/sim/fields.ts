// Field coverage grid (§7.1) and field state transitions (§5.1).
import { CELL } from '../data/map';
import { CROPS, isBerry, type CropId } from '../data/crops';
import type { Field, FieldStateName, GameState, Job, Vec, Vehicle } from './state';
import type { MachineDef } from '../data/machines';
import { seasonOf } from './state';
import { noteStat, stats } from './milestones';

export function gridSize(f: Field): { cols: number; rows: number } {
  return { cols: Math.round(f.rect.w / CELL), rows: Math.round(f.rect.h / CELL) };
}

/**
 * Every cell whose centre lies inside the working rectangle centred at `c`, oriented along `dir`,
 * `width` wide and `depth` deep.
 */
export function rectCells(f: Field, c: Vec, dir: Vec, width: number, depth: number): number[] {
  const { cols, rows } = gridSize(f);
  const hw = width / 2, hd = depth / 2;
  const reach = Math.sqrt(hw * hw + hd * hd);
  const c0 = Math.max(0, Math.floor((c.x - reach - f.rect.x) / CELL)), c1 = Math.min(cols - 1, Math.floor((c.x + reach - f.rect.x) / CELL));
  const r0 = Math.max(0, Math.floor((c.y - reach - f.rect.y) / CELL)), r1 = Math.min(rows - 1, Math.floor((c.y + reach - f.rect.y) / CELL));
  const out: number[] = [];
  for (let r = r0; r <= r1; r++) {
    for (let k = c0; k <= c1; k++) {
      const dx = f.rect.x + (k + 0.5) * CELL - c.x, dy = f.rect.y + (r + 0.5) * CELL - c.y;
      const along = dx * dir.x + dy * dir.y, side = dx * -dir.y + dy * dir.x;
      if (along >= -hd && along <= hd && side >= -hw && side <= hw) out.push(r * cols + k);
    }
  }
  return out;
}

/** As rectCells, but only cells the job hasn't covered yet; marks them covered. Returns them. */
export function markRect(f: Field, job: Job, c: Vec, dir: Vec, width: number, depth: number): number[] {
  const out: number[] = [];
  for (const idx of rectCells(f, c, dir, width, depth)) {
    if (job.mask[idx]) continue;
    job.mask[idx] = 1;
    job.covered++;
    out.push(idx);
  }
  return out;
}

/**
 * The strip a working tool covers this tick (§7.1), as a centre + depth along `v.dir`.
 * Trailed / mounted tools work at their own position. A combine cuts at its header, which sits
 * well ahead of its middle: the strip runs from the middle forward to the cutter bar, so the crop
 * disappears as the header passes — not after the machine has driven over it.
 */
export function workStrip(v: Vehicle, def: MachineDef, speed: number, dt: number): { c: Vec; depth: number } {
  const step = 1 + (speed < 0 ? -speed : speed) * dt;
  if (def.kind !== 'harvester') return { c: v.pos, depth: 1 + step };
  const reach = def.length * 0.5 + 1.3; // middle → cutter bar
  const back = step; // a little behind the middle too, so nothing is missed between ticks
  const mid = (reach - back) / 2;
  return { c: { x: v.pos.x + v.dir.x * mid, y: v.pos.y + v.dir.y * mid }, depth: reach + back };
}

/** Which ops a field state allows. */
export function opAllowed(f: Field, kind: Job['kind']): boolean {
  switch (kind) {
    case 'plough': return f.state === 'STUBBLE' || f.state === 'CULTIVATED' || f.state === 'PLOUGHED' || f.state.startsWith('GRASS');
    case 'cultivate': return f.state === 'STUBBLE' || f.state === 'CULTIVATED' || f.state === 'PLOUGHED';
    case 'sow': return f.state === 'CULTIVATED' || f.state === 'PLOUGHED';
    // fertiliser goes on worked ground or a growing crop, once per crop (+30% yield, §5.2)
    case 'fertilise': return !f.fertilised && (f.state === 'CULTIVATED' || f.state === 'PLOUGHED' || f.state === 'SOWN' || f.state.startsWith('GROW')) && f.crop !== 'grass' && !isBerry(f.crop);
    case 'harvest': return f.state === 'READY' && !!f.crop && f.crop !== 'grass';
  }
}

/** The state the field turns into when `kind` completes. */
export function resultState(kind: Job['kind'], crop?: CropId): FieldStateName {
  if (kind === 'plough') return 'PLOUGHED';
  if (kind === 'cultivate') return 'CULTIVATED';
  if (kind === 'harvest') return 'STUBBLE';
  if (kind === 'fertilise') return 'SOWN'; // never used: fertilising leaves the field as it is (completeOp)
  return crop === 'grass' ? 'GRASS_SHORT' : 'SOWN';
}

/** Apply the completed op to the field (§5.1). */
export function completeOp(s: GameState, f: Field, job: Job, perfect = job.covered / job.total >= 0.99) {
  if (job.kind === 'fertilise') {
    f.fertilised = true;
    f.lastWorkedBy = job.startedBy;
    noteStat(s, job.startedBy, 'workedM2', f.rect.w * f.rect.h);
    return;
  }
  const prev = f.state, lifted = job.kind === 'harvest' ? f.crop : null;
  f.state = resultState(job.kind, job.crop);
  f.lastWorkedBy = job.startedBy;
  if (job.kind === 'harvest') {
    f.crop = null; f.growth = 0; f.fertilised = false; f.ploughed = false; f.perfect = false; f.inSeason = false;
    f.sownBy = undefined; f.sownDay = undefined;
  } else if (job.kind === 'plough' || job.kind === 'cultivate') {
    f.crop = null; f.growth = 0; f.fertilised = false;
    f.ploughed = job.kind === 'plough';
    f.perfect = perfect;
    f.sownBy = undefined; f.sownDay = undefined;
    if (prev.startsWith('GRASS')) f.perfect = perfect;
  } else {
    f.crop = job.crop ?? 'wheat';
    f.growth = 0;
    f.sownBy = job.startedBy; f.sownDay = s.clock.day;
    f.inSeason = CROPS[f.crop].bestSeason === seasonOf(s.clock.day);
    f.perfect = f.perfect && perfect;
  }
  // farm history (§1b): what got done, whoever drove
  noteStat(s, job.startedBy, job.kind === 'harvest' ? 'harvests' : job.kind === 'sow' ? 'sown' : 'tilled');
  if (lifted && job.yieldL) { const t = stats(s); (t.cropL ??= {})[lifted] = (t.cropL[lifted] ?? 0) + job.yieldL; }
  if (lifted === 'potato') noteStat(s, job.startedBy, 'potatoes');
  if (lifted === 'sugarbeet') noteStat(s, job.startedBy, 'beets');
  if (lifted === 'strawberry') noteStat(s, job.startedBy, 'berries');
  noteStat(s, job.startedBy, 'workedM2', f.rect.w * f.rect.h);
}
