// Weekly fun titles (§17.6, M13 step 2): every real week the journal hands out playful titles
// from each farmer's own week — never a leaderboard. One title per farmer; everyone who played
// gets at least "Thanks for farming". Deterministic: the week comes from the wall time in `hello`.
import { GOODS, type GoodId } from '../data/goods';
import { MACHINES } from '../data/machines';
import { emit, type SimEvent } from './events';
import type { FarmerId, GameState } from './state';
import { DAY_MS, log, wallWeek } from './presence';

export type TStat = 'harvest' | 'coins' | 'base' | 'night' | 'early' | 'animals' | 'spent' | 'perfect' | 'helped' | 'gifts';
export interface TitleDef { id: string; name: string; icon: string; why: string; score: (st: Partial<Record<TStat, number>>) => number }

/** In the order they are handed out (a farmer keeps the first one they win). */
export const TITLES: TitleDef[] = [
  { id: 'harvest', name: 'Harvest Hero', icon: '🌾', why: 'harvested the most', score: st => (st.harvest ?? 0) >= 1000 ? st.harvest! : 0 },
  { id: 'helper', name: 'Helping Hand', icon: '🤝', why: 'finished fields friends started', score: st => st.helped ?? 0 },
  { id: 'tidy', name: 'Tidy Farmer', icon: '✨', why: 'most perfect fields', score: st => st.perfect ?? 0 },
  // best average price against the base price, on at least 1 000 L
  { id: 'market', name: 'Market Wizard', icon: '🧙', why: 'sold at the best prices', score: st => (st.base ?? 0) >= 1000 && (st.coins ?? 0) > (st.base ?? 0) ? (st.coins! * 1000 / st.base!) | 0 : 0 },
  { id: 'animals', name: 'Cow Whisperer', icon: '🐄', why: 'looked after the animals', score: st => st.animals ?? 0 },
  { id: 'gifts', name: 'Gift Giver', icon: '🎁', why: 'left the most gifts', score: st => st.gifts ?? 0 },
  { id: 'night', name: 'Night Owl', icon: '🦉', why: 'farmed between midnight and 5 am', score: st => (st.night ?? 0) >= 10 ? st.night! : 0 },
  { id: 'early', name: 'Early Bird', icon: '🐦', why: 'farmed between 5 and 8 am', score: st => (st.early ?? 0) >= 10 ? st.early! : 0 },
  { id: 'spender', name: 'Big Spender', icon: '💸', why: 'bought the most for the farm', score: st => st.spent ?? 0 },
];
export const THANKS = { id: 'thanks', name: 'Thanks for farming', icon: '🌻', why: 'played this week' };
export const TITLE_BY_ID: Record<string, { id: string; name: string; icon: string; why: string }> = Object.fromEntries([...TITLES, THANKS].map(t => [t.id, t]));

export interface WeekStats { week: number; st: Record<FarmerId, Partial<Record<TStat, number>>> }
export interface FarmerTitle { id: string; week: number }

function wk(s: GameState): WeekStats {
  const p = s.presence!;
  const week = wallWeek(p.wall);
  if (!p.wk) p.wk = { week, st: {} };
  return p.wk;
}
export function tAdd(s: GameState, who: FarmerId | undefined, key: TStat, n: number) {
  if (!who || !(n > 0) || !s.presence) return;
  const st = (wk(s).st[who] ??= {});
  st[key] = (st[key] ?? 0) + n;
}

/** Feed the week's stats from this step's sim events (called with the journal). */
export function titleEvents(s: GameState, events: SimEvent[], from = 0) {
  for (let i = from; i < events.length; i++) {
    const e = events[i];
    switch (e.k) {
      case 'harvested': tAdd(s, e.by, 'harvest', e.litres); break;
      case 'sold': case 'delivered': {
        const base = GOODS[e.good as GoodId]?.base ?? 0;
        const coins = e.k === 'sold' ? e.coins : e.coins + e.tip;
        tAdd(s, e.by, 'coins', coins); tAdd(s, e.by, 'base', Math.round(base * e.litres));
        break;
      }
      case 'fieldDone': {
        const fin = e.fin ?? e.by;
        if (e.perfect) tAdd(s, fin, 'perfect', 1);
        if (fin !== e.by) tAdd(s, fin, 'helped', 1);
        break;
      }
      case 'collected': tAdd(s, e.by, 'animals', 1); break;
      case 'animalsBought': tAdd(s, e.by, 'animals', 1); break;
      case 'bought': {
        const cost = e.what === 'machine' ? MACHINES[s.vehicles.find(v => v.id === e.id)?.model ?? '']?.price ?? 0 : s.fields.find(f => f.id === e.id)?.price ?? 0;
        tAdd(s, e.by, 'spent', cost);
        break;
      }
    }
  }
}

/** A minute of play at this wall time (from `hello`, sent once a minute): night owl / early bird. */
export function playMinute(s: GameState, by: FarmerId, now: number, tz: number) {
  const local = now - tz * 60_000;
  const hour = Math.floor((((local % DAY_MS) + DAY_MS) % DAY_MS) / 3_600_000);
  if (hour < 5) tAdd(s, by, 'night', 1);
  else if (hour < 8) tAdd(s, by, 'early', 1);
}

/** Hand out last week's titles: one per farmer, everyone who played gets at least a thank-you. */
export function awardTitles(s: GameState, w: WeekStats, played: FarmerId[]): Record<FarmerId, string> {
  const got: Record<FarmerId, string> = {};
  const farmers = [...new Set([...played, ...Object.keys(w.st)])].filter(f => f === s.owner || s.members.includes(f)).sort();
  for (const t of TITLES) {
    let best: FarmerId | undefined, bv = 0;
    for (const f of farmers) {
      if (got[f]) continue;
      const v = t.score(w.st[f] ?? {});
      if (v > bv) { bv = v; best = f; }
    }
    if (best) got[best] = t.id;
  }
  for (const f of farmers) got[f] ??= THANKS.id;
  return got;
}

/** Week change (from `hello`, before the wall clock moves on): award and start a fresh week. */
export function rollWeek(s: GameState, oldWall: number, newWall: number) {
  const p = s.presence!;
  const nw = wallWeek(newWall);
  if (!p.wk) { p.wk = { week: nw, st: {} }; return; }
  if (p.wk.week >= nw) return;
  const old = p.wk;
  // only straight after the week ends (titles last one week: a farm left alone for weeks hands out nothing stale)
  const ended = oldWall > 0 && old.week === wallWeek(oldWall) && nw === old.week + 1;
  p.wk = { week: nw, st: {} };
  if (!ended) return;
  const played = Object.keys(p.played).filter(f => wallWeek(p.played[f]) === old.week);
  const got = awardTitles(s, old, played);
  if (!Object.keys(got).length) return;
  p.titles = {};
  for (const f in got) p.titles[f] = { id: got[f], week: old.week };
  log(s, s.owner, 'titles', { week: old.week, got });
  emit({ k: 'titles', got });
}

/** This farmer's title, if it is from last week (titles last one week). */
export function titleOf(s: GameState, f: FarmerId) {
  const p = s.presence;
  const t = p?.titles?.[f];
  if (!t || !p?.wk || t.week + 1 !== p.wk.week) return undefined;
  return TITLE_BY_ID[t.id];
}
