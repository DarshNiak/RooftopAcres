// Fields worked patch by patch (v0.44, like the big farm sims): every 1 × 1 m cell of a field we
// work has its own ground (stubble / cultivated / ploughed / planted), fertiliser and plough marks,
// and — when planted — points at a "planting": one crop sown on one day, which grows on its own.
// Plough half a field, sow that half, and only that half grows; the combine cuts only ripe cells.
//
// A field's old one-word state (f.state, f.crop, f.growth …) is kept as a summary of its cells
// (the state most of it is in), so everything that only reads a field keeps working.
import { CROPS, isBerry, isRoot, type CropId } from '../data/crops';
import type { OpKind } from '../data/machines';
import { isGood } from '../data/goods';
import { emit } from './events';
import { seasonOf, type FarmerId, type Field, type FieldStateName, type GameState } from './state';

/** Ground of a cell (bits 0–1). */
export const STUBBLE = 0, CULTIVATED = 1, PLOUGHED = 2, PLANTED = 3;
const GROUND = 3, FERT = 4, PLO = 8, PSHIFT = 4;

export interface Planting {
  crop: CropId; growth: number; day: number; by?: FarmerId;
  /** sown in the crop's best season (+15% grain) */
  inSeason: boolean;
  /** how many cells point at it */
  n: number;
}

export const groundOf = (c: number) => c & GROUND;
export const fertOf = (c: number) => (c & FERT) !== 0;
export const plowOf = (c: number) => (c & 0b1000) !== 0;
/** Index into f.plants, or -1. */
export const plantOf = (c: number) => (c >> PSHIFT) - 1;
const pack = (ground: number, fert: boolean, plo: boolean, plant: number) => ground | (fert ? FERT : 0) | (plo ? PLO : 0) | ((plant + 1) << PSHIFT);

export function cellCount(f: Field): number { return Math.round(f.rect.w) * Math.round(f.rect.h); }

/** Growth stage of a crop at a growth value (§5.3); SOWN lasts a moment so sprouts pop right after sowing. */
export function stageOf(crop: CropId, g: number): FieldStateName {
  if (crop === 'grass') return g >= 1 ? 'GRASS_READY' : g >= 0.5 ? 'GRASS_MID' : 'GRASS_SHORT';
  if (g >= 1) return 'READY';
  if (g >= 0.5) return 'GROW3';
  if (g >= 0.25) return 'GROW2';
  if (g >= 0.004) return 'GROW1';
  return 'SOWN';
}

/** The look / state of one cell. */
export function cellState(f: Field, c: number): FieldStateName {
  const g = groundOf(c);
  if (g === STUBBLE) return 'STUBBLE';
  if (g === CULTIVATED) return 'CULTIVATED';
  if (g === PLOUGHED) return 'PLOUGHED';
  const p = f.plants?.[plantOf(c)];
  return p ? stageOf(p.crop, p.growth) : 'STUBBLE';
}

/** Give a field its cells (once): every cell as the field is now. */
export function ensureCells(f: Field): number[] {
  if (f.cells && f.cells.length === cellCount(f)) return f.cells;
  const n = cellCount(f);
  const st = f.state;
  let c: number;
  f.plants = [];
  if (st === 'STUBBLE') c = pack(STUBBLE, f.fertilised, false, -1);
  else if (st === 'CULTIVATED') c = pack(CULTIVATED, f.fertilised, false, -1);
  else if (st === 'PLOUGHED') c = pack(PLOUGHED, f.fertilised, true, -1);
  else {
    const crop: CropId = f.crop ?? (st.startsWith('GRASS') ? 'grass' : 'wheat');
    f.plants.push({ crop, growth: f.growth, day: f.sownDay ?? 0, by: f.sownBy, inSeason: f.inSeason, n });
    c = pack(PLANTED, f.fertilised, f.ploughed, 0);
  }
  f.cells = new Array(n).fill(c);
  f.rev = (f.rev ?? 0) + 1;
  return f.cells;
}

/** Can `kind` be done to this cell? (sow: `crop` is what the seeder holds) */
export function cellAllows(f: Field, c: number, kind: OpKind, crop?: CropId): boolean {
  const g = groundOf(c);
  const p = g === PLANTED ? f.plants?.[plantOf(c)] : undefined;
  switch (kind) {
    // the plough turns stubble, worked ground and grass sod; a growing crop is left alone (as before)
    // (ground already ploughed / cultivated needs nothing more from the same tool)
    case 'plough': return g === STUBBLE || g === CULTIVATED || (g === PLANTED && (!p || p.crop === 'grass'));
    // a cultivator works stubble and ploughed ground; it can't cut through grass sod (that needs the plough)
    case 'cultivate': return g === STUBBLE || g === PLOUGHED || (g === PLANTED && !p);
    case 'sow': return g === CULTIVATED || g === PLOUGHED;
    // fertiliser goes on worked ground or a growing crop, once per crop (+30% grain, §5.2)
    case 'fertilise': return !fertOf(c) && (g === CULTIVATED || g === PLOUGHED || (!!p && p.growth < 1 && p.crop !== 'grass' && !isBerry(p.crop)));
    case 'harvest': return !!p && p.growth >= 1 && p.crop !== 'grass' && (crop === undefined || p.crop === crop);
  }
}

/** Litres of grain one ripe cell gives (§5.2: crop yield × soil × fertilised × ploughed × in season × Perfect field). */
export function cellLitres(f: Field, c: number): number {
  const p = f.plants?.[plantOf(c)];
  if (!p || !isGood(p.crop)) return 0;
  const area = (f.rect.w * f.rect.h) / cellCount(f);
  return area * CROPS[p.crop].yield * (1 + f.soil) * (fertOf(c) ? 1.3 : 1) * (plowOf(c) ? 1.05 : 1) * (p.inSeason ? 1.15 : 1) * (f.perfect ? 1.1 : 1);
}

/** The planting sown cells join: today's of the same crop if it has barely started, else a new one. */
function plantingFor(s: GameState, f: Field, crop: CropId, by?: FarmerId): number {
  const ps = (f.plants ??= []);
  const day = s.clock.day;
  let free = -1;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    if (!p || p.n <= 0) { if (free < 0) free = i; continue; }
    // one sowing session is one planting: cells sown a little later catch up with it
    if (p.crop === crop && p.growth < 0.08) return i;
  }
  const np: Planting = { crop, growth: 0, day, by, inSeason: CROPS[crop].bestSeason === seasonOf(day), n: 0 };
  if (free >= 0) { ps[free] = np; return free; }
  ps.push(np);
  return ps.length - 1;
}

function leave(f: Field, c: number) {
  const i = plantOf(c);
  const p = i >= 0 ? f.plants?.[i] : undefined;
  if (p) p.n--;
}

/**
 * Do `kind` to cell `i` if it allows it. Returns the litres it gave (harvest), or -1 when nothing
 * was done. (Callers check room in the tank first.)
 */
export function workCell(s: GameState, f: Field, i: number, kind: OpKind, crop: CropId | undefined, by?: FarmerId): number {
  const cells = f.cells!;
  const c = cells[i];
  if (!cellAllows(f, c, kind, crop)) return -1;
  let out = 0;
  switch (kind) {
    case 'plough': leave(f, c); cells[i] = pack(PLOUGHED, false, true, -1); break;
    case 'cultivate': leave(f, c); cells[i] = pack(CULTIVATED, false, false, -1); break;
    case 'sow': cells[i] = pack(PLANTED, fertOf(c), plowOf(c), plantingFor(s, f, crop ?? 'wheat', by)); f.plants![plantOf(cells[i])]!.n++; break;
    case 'fertilise': cells[i] = c | FERT; break;
    case 'harvest': out = cellLitres(f, c); leave(f, c); cells[i] = pack(STUBBLE, false, false, -1); break;
  }
  f.rev = (f.rev ?? 0) + 1;
  return out;
}

/** How many cells allow `kind` (and, for harvest, of which crop most). */
export function eligible(f: Field, kind: OpKind, crop?: CropId): number {
  const cells = f.cells ?? ensureCells(f);
  let n = 0;
  for (let i = 0; i < cells.length; i++) if (cellAllows(f, cells[i], kind, crop)) n++;
  return n;
}

/** The ripe crop with the most cells (what a combine sent to this field cuts), and its litres. */
export function ripeCrop(f: Field, roots?: boolean): { crop?: CropId; cells: number; litres: number } {
  const cells = f.cells ?? ensureCells(f);
  const by = new Map<CropId, { cells: number; litres: number }>();
  for (const c of cells) {
    if (!cellAllows(f, c, 'harvest')) continue;
    const p = f.plants![plantOf(c)]!;
    if (roots !== undefined && isRoot(p.crop) !== roots) continue;
    const e = by.get(p.crop) ?? { cells: 0, litres: 0 };
    e.cells++; e.litres += cellLitres(f, c);
    by.set(p.crop, e);
  }
  let best: { crop?: CropId; cells: number; litres: number } = { cells: 0, litres: 0 };
  for (const [crop, e] of by) if (e.cells > best.cells) best = { crop, ...e };
  return best;
}

/** Grain still to come off the field: every planted cell (ripe or not) of grain crops. */
export function fieldLitres(f: Field): number {
  if (!f.cells) return 0;
  let l = 0;
  for (const c of f.cells) if (groundOf(c) === PLANTED) l += cellLitres(f, c);
  return l;
}

/** Share of the field in each state, biggest first (for the field card). */
export function breakdown(f: Field): { state: FieldStateName; crop?: CropId; n: number; share: number; fert: number }[] {
  const cells = f.cells;
  if (!cells) return [{ state: f.state, crop: f.crop ?? undefined, n: 1, share: 1, fert: f.fertilised ? 1 : 0 }];
  const m = new Map<string, { state: FieldStateName; crop?: CropId; n: number; fert: number }>();
  for (const c of cells) {
    const st = cellState(f, c);
    const p = groundOf(c) === PLANTED ? f.plants?.[plantOf(c)] : undefined;
    const k = st + (p ? p.crop : '');
    const e = m.get(k) ?? { state: st, crop: p?.crop, n: 0, fert: 0 };
    e.n++; if (fertOf(c)) e.fert++;
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.n - a.n).map(e => ({ ...e, share: e.n / cells.length, fert: e.fert / e.n }));
}

/**
 * Bring the one-word summary up to date with the cells: the state most of the field is in (and its
 * crop / growth), fertilised / ploughed if most of it is. Emits a stage event when it changes.
 */
export function summarize(f: Field) {
  const cells = f.cells;
  if (!cells) return;
  const count = new Map<FieldStateName, number>();
  let fert = 0, plo = 0;
  for (const c of cells) {
    const st = cellState(f, c);
    count.set(st, (count.get(st) ?? 0) + 1);
    if (fertOf(c)) fert++;
    if (plowOf(c)) plo++;
  }
  let state: FieldStateName = 'STUBBLE', best = -1;
  for (const [st, n] of count) if (n > best) { best = n; state = st; }
  // drop plantings nothing points at any more
  const ps = f.plants ?? [];
  for (let i = 0; i < ps.length; i++) if (ps[i] && ps[i]!.n <= 0) ps[i] = null;
  while (ps.length && !ps[ps.length - 1]) ps.pop();
  // the crop: the biggest planting, if most of the field is planted with something
  let big: Planting | null = null;
  for (const p of ps) if (p && (!big || p.n > big.n)) big = p;
  const planted = !['STUBBLE', 'CULTIVATED', 'PLOUGHED'].includes(state);
  const prev = f.state;
  f.state = state;
  f.crop = planted && big ? big.crop : null;
  f.growth = planted && big ? big.growth : 0;
  f.sownBy = planted && big ? big.by : undefined;
  f.sownDay = planted && big ? big.day : undefined;
  f.inSeason = planted && !!big && big.inSeason;
  f.fertilised = fert * 2 > cells.length;
  f.ploughed = plo * 2 > cells.length;
  if (prev !== state) emit({ k: 'stage', fieldId: f.id, state });
}

/** Is every cell of the field in `state` now? */
export function uniform(f: Field, state: FieldStateName): boolean {
  if (!f.cells) return f.state === state;
  for (const c of f.cells) if (cellState(f, c) !== state) return false;
  return true;
}

/**
 * Fertiliser on a field, for the field card (reads only): the share of the field it is spread on,
 * the grain it adds to what's growing now, the grain still to gain by spreading the rest (§5.2: +30 %),
 * and how many m² could still take it.
 */
export function fertInfo(f: Field): { share: number; extraL: number; missedL: number; openM2: number } {
  const area = f.rect.w * f.rect.h;
  if (!f.cells) {
    const l = f.crop && f.state !== 'STUBBLE' && f.state !== 'CULTIVATED' && f.state !== 'PLOUGHED' && isGood(f.crop)
      ? area * CROPS[f.crop].yield * (1 + f.soil) * (f.ploughed ? 1.05 : 1) * (f.inSeason ? 1.15 : 1) * (f.perfect ? 1.1 : 1) : 0;
    return { share: f.fertilised ? 1 : 0, extraL: f.fertilised ? l * 0.3 : 0, missedL: f.fertilised ? 0 : l * 0.3, openM2: f.fertilised ? 0 : area };
  }
  const cellA = area / f.cells.length;
  let n = 0, extra = 0, missed = 0, open = 0;
  for (const c of f.cells) {
    if (fertOf(c)) { n++; extra += cellLitres(f, c) * (0.3 / 1.3); continue; }
    if (!cellAllows(f, c, 'fertilise')) continue;
    open++;
    if (groundOf(c) === PLANTED) missed += cellLitres(f, c) * 0.3;
  }
  return { share: n / f.cells.length, extraL: extra, missedL: missed, openM2: open * cellA };
}
