// Market & storage (§8, §9.2): daily prices from a mean-reverting random walk,
// farmyard silo, and Valley Freight quick-sell trucks that drive to town.
import { GOODS, GOOD_IDS, HISTORY_DAYS, QUICK_SELL, seasonMul, type GoodId } from '../data/goods';
import { emit } from './events';
import { book } from './economy';
import { dailyProgress, eventMul } from './daily';
import { route } from './nav';
import { gaussish } from './rng';
import { addXp } from './progression';
import { noteStat } from './milestones';
import type { FarmerId, GameState, Vec } from './state';
import { byId, drive } from './vehicles';

const season = (day: number) => Math.floor(((day - 1) % 24) / 6);

/** Today's price per 1 000 L at the co-op / town (§9.2). */
export function price(s: GameState, g: GoodId, day = s.clock.day): number {
  return Math.round(GOODS[g].base * seasonMul(g, season(day)) * (s.market.trend[g] ?? 1) * (day === s.clock.day ? eventMul(s, g) : 1));
}

function walk(s: GameState, g: GoodId) {
  let t = s.market.trend[g] ?? 1;
  t += (1 - t) * 0.25 + gaussish(s) * 0.12; // gauss-ish in ±0.06 (§9.2)
  s.market.trend[g] = t < 0.75 ? 0.75 : t > 1.3 ? 1.3 : t;
}

/** Seed trends and a believable 24-day history for a new farm. */
export function initMarket(s: GameState) {
  for (const g of GOOD_IDS) {
    s.market.trend[g] = 1;
    s.market.history[g] = [];
  }
  // pretend the market ran for the last 24 days (days -23 … 0)
  for (let d = -HISTORY_DAYS + 1; d <= 0; d++) {
    for (const g of GOOD_IDS) {
      walk(s, g);
      s.market.history[g].push(price(s, g, d + 24));
    }
  }
}

/** Once per game day at midnight: prices move, history scrolls. */
export function dailyMarket(s: GameState) {
  for (const g of GOOD_IDS) {
    walk(s, g);
    const h = s.market.history[g];
    h.push(price(s, g));
    while (h.length > HISTORY_DAYS) h.shift();
  }
}

export function capacityFor(s: GameState, g: GoodId): number {
  return GOODS[g].store === 'silo' ? s.capacity.silo : s.capacity.root;
}
export function used(s: GameState, store: 'silo' | 'root'): number {
  let n = 0;
  for (const g of GOOD_IDS) if (GOODS[g].store === store) n += s.storage[g] ?? 0;
  return n;
}

/**
 * Put litres into farmyard storage. What doesn't fit is sold straight away at the
 * quick-sell price so nothing is ever lost (P6). Returns the litres stored.
 */
export function store(s: GameState, g: GoodId, litres: number, by: FarmerId): number {
  const room = Math.max(0, capacityFor(s, g) - used(s, GOODS[g].store));
  const put = Math.min(room, litres);
  if (put > 0) s.storage[g] = (s.storage[g] ?? 0) + put;
  const extra = litres - put;
  if (extra > 0) {
    const coins = Math.round((extra / 1000) * price(s, g) * QUICK_SELL);
    s.money += coins;
    book(s, 'sales', coins);
    addXp(s, Math.floor(coins / 100));
    emit({ k: 'overflow', good: g, litres: extra, coins, by });
    noteStat(s, by, 'soldL', extra);
  }
  return put;
}

// Valley Freight: from the farmyard's gravel lane, down the south road to town
export const YARD_GATE: Vec = { x: 494, y: 700 };
export const TOWN_DROP: Vec = { x: 880, y: 902 };

/** Quick sell (§8.3): load a truck now, coins arrive when it reaches town. */
export function sell(s: GameState, by: FarmerId, g: GoodId, litres: number): string | null {
  if (!(g in GOODS)) return 'Unknown good';
  const have = s.storage[g] ?? 0;
  const l = Math.floor(litres);
  if (l <= 0) return 'Pick an amount';
  if (l > have) return `Only ${have} L in storage`;
  s.storage[g] = have - l;
  if (!s.storage[g]) delete s.storage[g];
  const coins = Math.round((l / 1000) * price(s, g) * QUICK_SELL);
  const v = {
    id: s.nextId++, model: 'npc_truck', kind: 'utility' as const, pos: { ...YARD_GATE }, dir: { x: -1, y: 0 }, speed: 0,
    mode: 'driving' as const, path: route(YARD_GATE, TOWN_DROP), pathIdx: 0, lowered: false, parkedTick: s.tick, dirt: 0,
    tank: { good: g, litres: l },
  };
  s.vehicles.push(v);
  s.trucks.push({ id: s.nextId++, vehicle: v.id, good: g, litres: l, coins, by });
  emit({ k: 'truck', good: g, litres: l, coins, by });
  return null;
}

export function tickTrucks(s: GameState, dt: number) {
  for (const t of s.trucks.slice()) {
    const v = byId(s, t.vehicle);
    if (!v || drive(s, v, dt)) {
      s.money += t.coins;
      book(s, 'sales', t.coins);
      addXp(s, Math.floor(t.coins / 100));
      s.trucks.splice(s.trucks.indexOf(t), 1);
      if (v) s.vehicles.splice(s.vehicles.indexOf(v), 1);
      emit({ k: 'sold', good: t.good, litres: t.litres, coins: t.coins, by: t.by });
      noteStat(s, t.by, 'soldL', t.litres);
      dailyProgress(s, t.by, 'sellL', t.litres);
      dailyProgress(s, t.by, 'earn', t.coins);
    }
  }
}
