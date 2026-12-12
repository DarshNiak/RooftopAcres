// Crop growth (§5.3): growth += dtDays / growthDays × seasonMul × weatherMul. Ready crops wait forever.
import { CROPS } from '../data/crops';
import { emit } from './events';
import { weatherGrowth, weatherOn } from './weather';
import type { Field, FieldStateName, GameState } from './state';

/** Stage of a sown crop for a growth value (§5.3); SOWN lasts a moment so sprouts pop right after sowing. */
export function stageFor(f: Field): FieldStateName {
  const g = f.growth;
  if (f.crop === 'grass') return g >= 1 ? 'GRASS_READY' : g >= 0.5 ? 'GRASS_MID' : 'GRASS_SHORT';
  if (g >= 1) return 'READY';
  if (g >= 0.5) return 'GROW3';
  if (g >= 0.25) return 'GROW2';
  if (g >= 0.004) return 'GROW1';
  return 'SOWN';
}

const GROWING = new Set<FieldStateName>(['SOWN', 'GROW1', 'GROW2', 'GROW3', 'GRASS_SHORT', 'GRASS_MID']);

/** Crop growth pace choices (the farm owner picks one): fraction of the quick default, and what it means for wheat. */
export const GROWTH_PACES: { v: number; name: string; note: string }[] = [
  { v: 1, name: 'Quick', note: 'wheat ≈ 36 min' },
  { v: 0.25, name: 'Relaxed', note: 'wheat ≈ 2.4 h' },
  { v: 0.1, name: 'Slow', note: 'wheat ≈ 6 h' },
  { v: 0.05, name: 'Real time', note: 'wheat ≈ 12 h, even while you are away' },
];
export const paceOf = (s: Pick<GameState, 'settings'>): number => (GROWTH_PACES.some(p => p.v === s.settings.growth) ? s.settings.growth! : 1);

/** Grow our fields by dtDays game days (NPC fields are scenery). */
export function tickGrowth(s: GameState, dtDays: number) {
  const winter = Math.floor(((s.clock.day - 1) % 24) / 6) === 3;
  const mul = (winter ? 0.6 : 1) * weatherGrowth(weatherOn(s.farmId, s.clock.day)) * paceOf(s);
  for (const f of s.fields) {
    if (!f.owned || !f.crop || !GROWING.has(f.state)) continue;
    if (s.jobs.some(j => j.fieldId === f.id)) continue;
    f.growth = Math.min(1, f.growth + (dtDays / CROPS[f.crop].growthDays) * mul);
    const st = stageFor(f);
    if (st !== f.state) {
      f.state = st;
      emit({ k: 'stage', fieldId: f.id, state: st });
    }
  }
}

/** Game days until a field is ready (ignoring season changes); 0 if ready. */
export function daysToReady(s: GameState, f: Field): number {
  if (!f.crop || f.growth >= 1) return 0;
  const winter = Math.floor(((s.clock.day - 1) % 24) / 6) === 3;
  return ((1 - f.growth) * CROPS[f.crop].growthDays) / ((winter ? 0.6 : 1) * paceOf(s));
}
