// Reputation (§15.1, reworked in M5.9 §1b): the old Farm XP/level, kept only as a light
// score of how much the farm has done. It unlocks nothing; it gently scales daily
// task / chest rewards (+3% per level, at most +30%).
import { emit } from './events';
import { pow06 } from './fixed';
import type { GameState } from './state';

/** XP needed to go from reputation L to L+1: round(120 × L^1.6). */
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
    emit({ k: 'reputation', level: p.level });
  }
}

/** Daily reward multiplier from reputation: 1.00 at 1, +0.03 a level, capped at 1.30. */
export function repMul(s: GameState): number {
  return Math.min(1.3, 1 + 0.03 * (s.progression.level - 1));
}

/** Field op XP: 1 per 100 m² (min 5), +20% for perfect coverage. */
export function fieldOpXp(area: number, perfect: boolean): number {
  const base = Math.max(5, Math.floor(area / 100));
  return perfect ? Math.floor(base * 1.2) : base;
}
