// Farm Book and Valley Legend (§15.4–15.5, M12): entries stamp themselves the moment their condition is true.
import { BOOK, LEGEND } from '../data/book';
import { book as ledger } from './economy';
import { emit } from './events';
import type { FarmerId, GameState } from './state';
import { stats } from './milestones';

export interface BookRec { id: string; day: number; by: FarmerId }

export const bookDone = (s: GameState) => s.book?.length ?? 0;
export const hasEntry = (s: GameState, id: string) => !!s.book?.some(r => r.id === id);

/** Stamp every entry whose condition is now true (each once). Cheap: runs with the milestone check. */
export function checkBook(s: GameState, by: FarmerId) {
  const t = stats(s);
  let n = 0;
  for (const e of BOOK) {
    if (hasEntry(s, e.id) || !e.done(s, t)) continue;
    (s.book ??= []).push({ id: e.id, day: s.clock.day, by });
    if (e.coins) { s.money += e.coins; ledger(s, 'milestones', e.coins); }
    emit({ k: 'book', id: e.id, by, coins: e.coins });
    n++;
  }
  return n;
}

export function legendProgress(s: GameState) {
  const d = bookDone(s);
  return LEGEND.map(l => ({ ...l, got: Math.min(l.have(s, d), l.need(s)), want: l.need(s) }));
}
export const legendDone = (s: GameState) => legendProgress(s).every(l => l.got >= l.want);
