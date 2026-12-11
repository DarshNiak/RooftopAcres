import { BOOK_BY_ID } from '../data/book';
// Farm milestones & stats (§1b, M5.9): history with small rewards, never unlocks.
import { MILESTONE, MILESTONES, emptyStats, type FarmStats } from '../data/milestones';
import { book } from './economy';
import { emit } from './events';
import { checkBook } from './book';
import type { FarmerId, GameState } from './state';

export interface MilestoneRec { id: string; day: number; by: FarmerId }

export function stats(s: GameState): FarmStats {
  if (!s.stats) s.stats = emptyStats();
  return s.stats;
}

/** Add to a farm stat, then see whether that completed any milestone. */
type NumStat = Exclude<{ [K in keyof FarmStats]: FarmStats[K] extends number | undefined ? K : never }[keyof FarmStats], undefined>;
export function noteStat(s: GameState, by: FarmerId | undefined, key: NumStat, amount = 1) {
  if (amount <= 0) return;
  const st = stats(s);
  st[key] = (st[key] ?? 0) + amount;
  checkMilestones(s, by ?? s.owner);
}

/** Record every milestone the farm has just reached (each one once), paying its small reward. */
export function checkMilestones(s: GameState, by: FarmerId) {
  checkBook(s, by);
  const st = stats(s);
  if (!s.milestones) s.milestones = [];
  for (const m of MILESTONES) {
    if (s.milestones.some(r => r.id === m.id) || !m.done(s, st)) continue;
    s.milestones.push({ id: m.id, day: s.clock.day, by });
    if (m.coins) { s.money += m.coins; book(s, 'milestones', m.coins); }
    if (m.title) s.title = m.title;
    emit({ k: 'milestone', id: m.id, by, coins: m.coins, title: m.title });
  }
}

/** Coins paid out by milestones so far (tests use it to check exact money flows). */
export function milestoneCoins(s: GameState): number {
  const m = (s.milestones ?? []).reduce((n, r) => n + (MILESTONE[r.id]?.coins ?? 0), 0);
  return m + (s.book ?? []).reduce((n, r) => n + (BOOK_BY_ID[r.id]?.coins ?? 0), 0);
}
