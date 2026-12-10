// Farm XP & level (§15.1): shared by the farm, small and frequent.
import { emit } from './events';
import { pow06 } from './fixed';
import type { GameState } from './state';

/** XP needed to go from level L to L+1: round(120 × L^1.6). */
export function xpToNext(level: number): number {
  return Math.round(120 * level * pow06(level));
}

export function addXp(s: GameState, xp: number) {
  if (xp <= 0) return;
  const p = s.progression;
  p.xp += Math.floor(xp);
  while (p.level < 50 && p.xp >= xpToNext(p.level)) {
    p.xp -= xpToNext(p.level);
    p.level++;
    emit({ k: 'levelUp', level: p.level });
  }
}

/** Field op XP: 1 per 100 m² (min 5), +20% for perfect coverage. */
export function fieldOpXp(area: number, perfect: boolean): number {
  const base = Math.max(5, Math.floor(area / 100));
  return perfect ? Math.floor(base * 1.2) : base;
}
