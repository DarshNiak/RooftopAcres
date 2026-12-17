// Delivery runs & orders (§1a.5, §10): hitch the trailer, load grain at the silo,
// drive it yourself to the Riverside Mill, the Grain Co-op or town. Driving it
// pays better than Valley Freight, orders pay a bonus, and a smooth trip (no
// bumps) earns a driving-score tip (§1a.4).
import { grandpaName } from '../data/grandpa';
import { GOODS, GOOD_IDS, type GoodId } from '../data/goods';
import { MACHINES } from '../data/machines';
import { POIS, inRect } from '../data/map';
import { book } from './economy';
import { dailyProgress, farmSize } from './daily';
import { emit } from './events';
import { SILO_SPOT } from './jobs';
import { price } from './market';
import { addXp } from './progression';
import { noteStat } from './milestones';
import { rand } from './rng';
import { binName, byId, haulerOf } from './vehicles';
import type { FarmerId, GameState, Vehicle } from './state';

export type DropId = 'mill' | 'coop' | 'town';
export const DROPS: DropId[] = ['mill', 'coop', 'town'];
export const DROP_NAME: Record<DropId, string> = { mill: 'Riverside Mill', coop: 'Grain Co-op', town: 'Willowbrook Town' };
/** Price paid when you drive it there yourself (Valley Freight pays 95%). */
export const SELF_DELIVERY = 1.05;
const CUSTOMERS: Record<DropId, string[]> = { mill: ['Tomasz', 'Mabel'], coop: ['{gp}', 'Dr. Vale'], town: ['Priti', 'Rosa', 'Ollie', 'Juno'] };

export interface Order { id: number; drop: DropId; who: string; good: GoodId; litres: number; coins: number; xp: number }

/** Keep three orders on the board, one per place, sized to the farm. */
export function refillOrders(s: GameState) {
  if (!s.orders) s.orders = [];
  for (const drop of DROPS) {
    if (s.orders.some(o => o.drop === drop)) continue;
    // customers want what this farm grows or has in the silo (§1b), else the common grains
    const ours = GOOD_IDS.filter(g => GOODS[g].store === 'silo' && ((s.storage[g] ?? 0) > 0 || s.fields.some(f => f.owned && f.crop === g)));
    const goods: GoodId[] = ours.length ? ours : ['wheat', 'barley'];
    const good = goods[Math.floor(rand(s) * goods.length)];
    const litres = Math.round((2 + Math.floor(rand(s) * 3)) * 1000 * farmSize(s) / 500) * 500;
    const bonus = 1.25 + Math.floor(rand(s) * 4) * 0.05;
    const list = CUSTOMERS[drop].map(n => n === '{gp}' ? grandpaName(s.farmId) : n);
    s.orders.push({
      id: s.nextId++, drop, who: list[Math.floor(rand(s) * list.length)], good, litres,
      coins: Math.round((litres / 1000) * GOODS[good].base * bonus / 10) * 10, xp: 20 + Math.floor(litres / 200),
    });
  }
}

/** What carries a driven machine's load: the trailer a tractor is pulling, or a pickup's own tub. */
export function trailerOf(s: GameState, v: Vehicle): Vehicle | undefined {
  if (v.kind === 'pickup') return v;
  const t = byId(s, v.implement);
  return t && t.kind === 'trailer' ? t : undefined;
}
export function nearSilo(v: Vehicle): boolean {
  const dx = v.pos.x - SILO_SPOT.x, dy = v.pos.y - SILO_SPOT.y;
  return dx * dx + dy * dy < 16 * 16;
}
/** Which delivery place a point is in. */
export function dropAt(x: number, y: number): DropId | undefined {
  for (const p of POIS) if ((p.kind === 'mill' || p.kind === 'coop' || p.kind === 'town') && inRect(x, y, p.rect, 6)) return p.kind;
  return undefined;
}

export function loadTrailer(s: GameState, by: FarmerId, id: number, good: GoodId): string | null {
  const v = byId(s, id);
  if (!v?.drive || v.drive.by !== by) return 'You’re not driving that';
  const tr = trailerOf(s, v);
  if (!tr) return 'Hitch a trailer first';
  if (!nearSilo(v)) return 'Drive to the silo to load';
  if (v.speed > 0.5 || v.speed < -0.5) return 'Stop to load';
  if (!(good in GOODS)) return 'Unknown good';
  const have = s.storage[good] ?? 0;
  const cap = MACHINES[tr.model].capacity ?? 0;
  const cur = tr.tank?.litres ?? 0;
  if (cur > 0 && tr.tank!.good !== good) return `The ${binName(tr)} has something else in it`;
  if (tr.loading) return 'Already loading';
  if (tr.tipping) return 'It’s tipping into the silo';
  if (Math.min(have, cap - cur) <= 0) return have <= 0 ? `No ${GOODS[good].name.toLowerCase()} in the silo` : `The ${binName(tr)} is full`;
  // the grain now runs from the silo into the trailer over a few seconds (tickLoading), as long as we stay put
  tr.loading = { good, sofar: 0 };
  if (!tr.tank || !tr.tank.litres) tr.tank = { good, litres: 0 };
  tr.trip = { bumps: 0, start: s.tick };
  return null;
}

/** Litres per second that flow from the silo into a trailer. */
export const LOAD_RATE = 1200;
/**
 * Fill trailers that are being loaded: grain leaves the silo and the trailer fills a little every tick.
 * Driving off (or leaving the silo) stops it with whatever has been loaded so far.
 */
export function tickLoading(s: GameState, dt: number) {
  for (const tr of s.vehicles) {
    const ld = tr.loading;
    if (!ld) continue;
    const tractor = haulerOf(s, tr);
    const cap = MACHINES[tr.model].capacity ?? 0;
    const have = s.storage[ld.good] ?? 0, cur = tr.tank?.litres ?? 0;
    const away = !tractor || !nearSilo(tractor) || Math.abs(tractor.speed) > 0.5;
    const n = away ? 0 : Math.min(Math.round(LOAD_RATE * dt), have, cap - cur);
    if (n > 0) {
      s.storage[ld.good] = have - n;
      if (!(s.storage[ld.good]! > 0)) delete s.storage[ld.good];
      tr.tank = { good: ld.good, litres: cur + n };
      ld.sofar += n;
    }
    if (away || n <= 0 || cur + n >= cap - 1e-6 || have - n <= 0) {
      tr.loading = undefined;
      if (ld.sofar > 0) emit({ k: 'loaded', vehicle: tr.id, good: ld.good, litres: ld.sofar });
    }
  }
}

/** 1–3 stars: no bumps = 3, a couple = 2, more = 1. */
export function tripStars(bumps: number): number { return bumps === 0 ? 3 : bumps <= 2 ? 2 : 1; }

export function deliver(s: GameState, by: FarmerId, id: number): string | null {
  const v = byId(s, id);
  if (!v?.drive || v.drive.by !== by) return 'You’re not driving that';
  const tr = trailerOf(s, v);
  if (tr?.loading) return `Wait until the ${binName(tr)} is loaded`;
  if (tr?.tipping) return 'It’s tipping into the silo';
  if (!tr || !tr.tank?.good || tr.tank.litres <= 0) return `The ${tr ? binName(tr) : 'trailer'} is empty`;
  const drop = dropAt(tr.pos.x, tr.pos.y) ?? dropAt(v.pos.x, v.pos.y);
  if (!drop) return 'Drive to the Mill, the Co-op or town';
  if (v.speed > 0.5 || v.speed < -0.5) return 'Stop to unload';
  const good = tr.tank.good, litres = tr.tank.litres;
  const stars = tripStars(tr.trip?.bumps ?? 0);
  let coins = Math.round((litres / 1000) * price(s, good) * SELF_DELIVERY);
  let order: Order | undefined;
  const oi = (s.orders ?? []).findIndex(o => o.drop === drop && o.good === good && litres >= o.litres);
  let xp = Math.floor(coins / 100);
  if (oi >= 0) {
    order = s.orders.splice(oi, 1)[0];
    // the order pays its price for its litres; any extra sells at the self-delivery price
    const extra = litres - order.litres;
    coins = order.coins + Math.round((extra / 1000) * price(s, good) * SELF_DELIVERY);
    xp += order.xp;
  }
  const tip = Math.round(coins * 0.05 * stars / 10) * 10;
  coins += tip;
  tr.tank = { litres: 0 };
  tr.trip = undefined;
  s.money += coins;
  book(s, 'deliveries', coins);
  addXp(s, xp);
  emit({ k: 'delivered', by, drop, good, litres, coins, tip, stars, order: order ? order.who : undefined, xp });
  noteStat(s, by, 'soldL', litres);
  noteStat(s, by, 'deliveries');
  if (order) noteStat(s, by, 'orders');
  dailyProgress(s, by, 'deliver');
  dailyProgress(s, by, 'sellL', litres);
  dailyProgress(s, by, 'earn', coins);
  if (order) refillOrders(s);
  return null;
}
