// Working cells (v0.44): the one place a tool changes a field, for hand driving and hired drivers
// alike. A strip of cells comes in; each that the op allows is changed (sim/cells.ts), grain goes
// into the tank (never past its capacity), and fuel / seed / XP are counted per square metre.
import { CROPS, type CropId } from '../data/crops';
import { OP_RUN_COST, type OpKind } from '../data/machines';
import { isGood } from '../data/goods';
import { book } from './economy';
import { addXp } from './progression';
import { noteStat, stats } from './milestones';
import { cellAllows, cellCount, cellLitres, fertOf, groundOf, PLANTED, PLOUGHED, CULTIVATED, plantOf, summarize, workCell } from './cells';
import type { FarmerId, Field, GameState, Vehicle } from './state';

/** XP per m² of field work (fieldOpXp: area / 100). */
export const XP_PER_M2 = 0.01;

export interface WorkOpts {
  by: FarmerId;
  /** pay fuel (and seed when sowing) per m² as it is done (hand driving); hired drivers paid up front */
  pay: boolean;
  /** XP per m² multiplier (hand driving gets a bonus); 0 = no XP here */
  xp: number;
  /** what the sower holds */
  crop?: CropId;
  /** the harvester: its tank fills, up to `cap` litres */
  harvester?: Vehicle; cap?: number;
  /** Bill's share of the grain (0..1) */
  fee?: number;
}

/** fertL: the part of `litres` the fertiliser added (§5.2: ×1.3 on fertilised cells) */
export interface WorkResult { n: number; litres: number; fertL: number; full: boolean; worked: number[] }

/** Do `kind` to the cells `idxs` of field `f`. */
export function workCells(s: GameState, f: Field, idxs: number[], kind: OpKind, o: WorkOpts): WorkResult {
  const res: WorkResult = { n: 0, litres: 0, fertL: 0, full: false, worked: [] };
  const cells = f.cells;
  if (!cells || !idxs.length) return res;
  const area = (f.rect.w * f.rect.h) / cellCount(f);
  const h = o.harvester;
  for (const i of idxs) {
    const c = cells[i];
    if (kind === 'harvest') {
      // a full tank stops the cutting; a tank with grain in it only takes the same grain
      const want = h?.tank?.litres ? h.tank.good as CropId | undefined : undefined;
      if (!cellAllows(f, c, 'harvest', want)) continue;
      const lit = cellLitres(f, c) * (1 - (o.fee ?? 0));
      if (h?.tank && o.cap !== undefined && h.tank.litres + (h.tank.frac ?? 0) + lit > o.cap) { res.full = true; break; }
      const crop = f.plants![plantOf(c)]!.crop;
      if (workCell(s, f, i, 'harvest', want) < 0) continue;
      res.litres += lit;
      if (fertOf(c)) res.fertL += lit * (0.3 / 1.3);
      if (h) {
        h.tank ??= { litres: 0 };
        if (!h.tank.litres) h.tank.good = isGood(crop) ? crop : undefined;
        const tot = (h.tank.frac ?? 0) + lit, whole = Math.floor(tot);
        h.tank.litres += whole; h.tank.frac = tot - whole;
      }
      const t = stats(s); (t.cropL ??= {})[crop] = (t.cropL[crop] ?? 0) + lit;
    } else if (workCell(s, f, i, kind, o.crop, o.by) < 0) continue;
    res.n++;
    res.worked.push(i);
  }
  if (!res.n) return res;
  const m2 = res.n * area;
  f.lastWorkedBy = o.by;
  noteStat(s, o.by, 'workedM2', m2);
  const carry = (s.carry ??= { coins: 0, xp: 0 });
  if (o.pay) {
    carry.coins += m2 * (OP_RUN_COST[kind] + (kind === 'sow' ? CROPS[o.crop ?? 'wheat'].seedCost : 0));
    const whole = Math.floor(carry.coins);
    if (whole > 0) { carry.coins -= whole; s.money -= whole; book(s, 'work', -whole); }
  }
  if (o.xp > 0) {
    carry.xp += m2 * XP_PER_M2 * o.xp;
    const whole = Math.floor(carry.xp);
    if (whole > 0) { carry.xp -= whole; addXp(s, whole); }
  }
  summarize(f);
  return res;
}

/** Is this cell done for the op (ploughed / cultivated / sown / fertilised / cut)? */
function cellDone(f: Field, c: number, kind: OpKind): boolean {
  const g = groundOf(c);
  switch (kind) {
    case 'plough': return g === PLOUGHED;
    case 'cultivate': return g === CULTIVATED;
    case 'sow': return g === PLANTED;
    case 'fertilise': return !!fertOf(c) || !cellAllows(f, c, 'fertilise');
    // cut: nothing ripe left, and no crop still growing to come back for (grass is a meadow, not a crop to cut)
    case 'harvest': return !(g === PLANTED && f.plants?.[plantOf(c)]?.crop !== 'grass');
  }
  return true;
}

/** Is the whole field done for this op (every cell ploughed / cultivated / sown / fertilised / cut)? */
export function fieldFinished(f: Field, kind: OpKind): boolean {
  const cells = f.cells;
  if (!cells) return false;
  for (const c of cells) if (!cellDone(f, c, kind)) return false;
  return true;
}

/** Share of the field done for this op, 0..1 — the cab's progress bar. Reads only: a field with no cells yet is 0. */
export function doneShare(f: Field, kind: OpKind): number {
  const cells = f.cells;
  if (!cells || !cells.length) return 0;
  let n = 0;
  for (const c of cells) if (cellDone(f, c, kind)) n++;
  return n / cells.length;
}
