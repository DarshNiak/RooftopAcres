import { DECOR_BY_ID } from '../data/decor';
import { HOUSE_TIERS } from '../data/house';
// Production (§12, M10): buy a plant, it turns raw goods into dearer ones by itself — also while the game
// is closed. Everything is a command or part of the clock; nothing here uses real time.
import { GOODS } from '../data/goods';
import { CELLAR_COST, CELLAR_STEP, LIST_RATE, SHOP_COST, SHOP_RATE, MADE, PLANTS, PLANT_IDS, UPGRADE_SHARE, isMade, speedOf, type ItemId, type MadeId, type PlantId, type Recipe } from '../data/production';
import { ANIMALS } from '../data/animals';
import { book, spend } from './economy';
import { emit } from './events';
import { checkMilestones } from './milestones';
import type { FarmerId, GameState } from './state';

export interface Plant {
  id: PlantId;
  level: 1 | 2;
  /** recipes switched on (default: all) */
  off: string[];
  /** sell what it makes straight away (Valley Freight price × 0.95) instead of keeping it */
  auto: boolean;
  /** the batch being made: recipe id and game minutes still to go */
  cycle?: { recipe: string; left: number };
  /** what it is waiting for, for the card ("Needs wheat 1 000 L") */
  waiting?: string;
  /** rotates the recipes so each gets its turn */
  next: number;
  /** batches finished, lifetime */
  made: number;
}
export interface ProductionState { plants: Plant[]; stock: Partial<Record<MadeId, number>>; sold: number; shop?: boolean }

export const emptyProduction = (): ProductionState => ({ plants: [], stock: {}, sold: 0 });
const ensure = (s: GameState): ProductionState => (s.production ??= emptyProduction());
export const plantOf = (s: GameState, id: PlantId): Plant | undefined => s.production?.plants.find(p => p.id === id);
export const plantCount = (s: GameState) => s.production?.plants.length ?? 0;
export const plantUpkeep = (s: GameState) => (s.production?.plants ?? []).reduce((n, p) => n + PLANTS[p.id].upkeep, 0);

// ------------------------------------------------------------------ where things are kept
/** How much of an item the farm has: crops in the silo, animal products in the animals' store, the rest in the plants' stock. */
export function haveItem(s: GameState, item: ItemId): number {
  if (isMade(item)) return s.production?.stock[item] ?? 0;
  if (item in GOODS) return s.storage[item as 'wheat'] ?? 0;
  return s.animals?.stock[item as 'egg'] ?? 0;
}
function takeItem(s: GameState, item: ItemId, n: number) {
  if (isMade(item)) { ensure(s).stock[item] = haveItem(s, item) - n; return; }
  if (item in GOODS) { const k = item as 'wheat'; s.storage[k] = (s.storage[k] ?? 0) - n; if (!(s.storage[k]! > 0)) delete s.storage[k]; return; }
  s.animals!.stock[item as 'egg'] = haveItem(s, item) - n;
}
export const itemName = (i: ItemId) => (isMade(i) ? MADE[i].name : i in GOODS ? GOODS[i as 'wheat'].name : i === 'egg' ? 'Eggs' : i === 'wool' ? 'Wool' : i === 'milk' ? 'Milk' : 'Pork');
export const itemIcon = (i: ItemId) => (isMade(i) ? MADE[i].icon : i === 'strawberry' ? '🍓' : i in GOODS ? '🌾' : ({ egg: '🥚', wool: '🧶', milk: '🥛', pork: '🥩' } as Record<string, string>)[i] ?? '📦');
void ANIMALS;

/** The first input a recipe is missing (null = it can start). */
export function missing(s: GameState, r: Recipe): [ItemId, number] | null {
  for (const [item, n] of r.in) if (haveItem(s, item) + 1e-9 < n) return [item, n];
  return null;
}

// ------------------------------------------------------------------ commands
export function buildPlant(s: GameState, by: FarmerId, id: PlantId): string | null {
  const d = PLANTS[id];
  if (!d) return 'Unknown building';
  const st = ensure(s);
  if (plantOf(s, id)) return `We already have a ${d.name.toLowerCase()}`;
  const err = spend(s, 'plants', d.cost);
  if (err) return err;
  st.plants.push({ id, level: 1, off: [], auto: false, next: 0, made: 0 });
  emit({ k: 'plantBuilt', plant: id, by });
  checkMilestones(s, by);
  return null;
}
export function buyRootStore(s: GameState, by: FarmerId): string | null {
  const n = Math.round(s.capacity.root / CELLAR_STEP);
  if (n >= CELLAR_COST.length) return 'The root cellar is as big as it gets';
  const err = spend(s, 'plants', CELLAR_COST[n]);
  if (err) return err;
  s.capacity.root += CELLAR_STEP;
  emit({ k: 'plantBuilt', plant: 'cellar', by });
  return null;
}
export const madeRate = (s: GameState) => (s.production?.shop ? SHOP_RATE : LIST_RATE);
export function buyFarmShop(s: GameState, by: FarmerId): string | null {
  if (s.production?.shop) return 'We already have a farm shop';
  const err = spend(s, 'plants', SHOP_COST);
  if (err) return err;
  ensure(s).shop = true;
  emit({ k: 'plantBuilt', plant: 'shop', by });
  return null;
}
export function upgradeHouse(s: GameState, by: FarmerId): string | null {
  const n = s.house ?? 0;
  if (n >= HOUSE_TIERS.length) return 'The manor is as grand as it gets';
  const err = spend(s, 'house', HOUSE_TIERS[n].cost);
  if (err) return err;
  s.house = n + 1;
  emit({ k: 'plantBuilt', plant: 'house', by });
  checkMilestones(s, by);
  return null;
}
export function buyDecor(s: GameState, by: FarmerId, id: string): string | null {
  const d = DECOR_BY_ID[id];
  if (!d) return 'Unknown decoration';
  if (s.decor?.includes(id)) return `We already have the ${d.name.toLowerCase()}`;
  const err = spend(s, 'decor', d.cost);
  if (err) return err;
  (s.decor ??= []).push(id);
  emit({ k: 'plantBuilt', plant: 'decor', by });
  checkMilestones(s, by);
  return null;
}
export function upgradePlant(s: GameState, by: FarmerId, id: PlantId): string | null {
  const p = plantOf(s, id);
  if (!p) return 'Build it first';
  if (p.level >= 2) return 'Already upgraded';
  const err = spend(s, 'plants', Math.round(PLANTS[id].cost * UPGRADE_SHARE));
  if (err) return err;
  p.level = 2;
  emit({ k: 'plantBuilt', plant: id, by });
  return null;
}
export function setRecipe(s: GameState, _by: FarmerId, id: PlantId, recipe: string, on: boolean): string | null {
  const p = plantOf(s, id);
  if (!p) return 'Build it first';
  if (!PLANTS[id].recipes.some(r => r.id === recipe)) return 'Unknown recipe';
  p.off = p.off.filter(x => x !== recipe);
  if (!on) p.off.push(recipe);
  return null;
}
export function setAuto(s: GameState, _by: FarmerId, id: PlantId, auto: boolean): string | null {
  const p = plantOf(s, id);
  if (!p) return 'Build it first';
  p.auto = !!auto;
  return null;
}
export function sellMade(s: GameState, by: FarmerId, item: MadeId, amount?: number): string | null {
  const d = MADE[item];
  if (!d) return 'Unknown product';
  const have = Math.floor(haveItem(s, item));
  const n = amount === undefined ? have : Math.min(have, Math.floor(amount));
  if (n < 1) return `No ${d.name.toLowerCase()} to sell`;
  const coins = Math.round(n * d.price * madeRate(s));
  takeItem(s, item, n);
  s.money += coins;
  book(s, 'sales', coins);
  ensure(s).sold += coins;
  emit({ k: 'soldMade', item, n, coins, by });
  return null;
}

// ------------------------------------------------------------------ the clock
function finish(s: GameState, p: Plant, r: Recipe) {
  const [item, n] = r.out;
  p.made++;
  if (p.auto) {
    const coins = Math.round(n * MADE[item].price * madeRate(s));
    s.money += coins; book(s, 'sales', coins); ensure(s).sold += coins;
  } else {
    const st = ensure(s);
    st.stock[item] = (st.stock[item] ?? 0) + n;
  }
  emit({ k: 'made', plant: p.id, item, n });
  checkMilestones(s, s.owner);
}

/** Run every plant for `minutes` of game time (called each tick, and for the time crossed while away). */
export function tickProduction(s: GameState, minutes: number) {
  const plants = s.production?.plants;
  if (!plants?.length) return;
  for (const p of plants) {
    const d = PLANTS[p.id];
    let left = minutes * speedOf(p.level);
    for (let guard = 0; left > 1e-9 && guard < 400; guard++) {
      if (!p.cycle) {
        // pick the next recipe (rotating) that is switched on and has everything it needs
        const n = d.recipes.length;
        let start: Recipe | null = null, firstWait: string | undefined;
        for (let k = 0; k < n; k++) {
          const r = d.recipes[(p.next + k) % n];
          if (p.off.includes(r.id)) continue;
          const miss = missing(s, r);
          if (!miss) { start = r; p.next = (p.next + k + 1) % n; break; }
          firstWait ??= `Needs ${itemName(miss[0]).toLowerCase()} ${Math.round(miss[1]).toLocaleString('en').replace(/,/g, ' ')} ${isMade(miss[0]) ? MADE[miss[0]].unit : miss[0] === 'egg' ? 'eggs' : 'L'}`;
        }
        if (!start) { p.waiting = firstWait ?? 'Everything is switched off'; break; }
        p.waiting = undefined;
        for (const [item, k] of start.in) takeItem(s, item, k);
        p.cycle = { recipe: start.id, left: start.min };
      }
      const r = d.recipes.find(x => x.id === p.cycle!.recipe)!;
      const dt = Math.min(left, p.cycle.left);
      p.cycle.left -= dt; left -= dt;
      if (p.cycle.left <= 1e-9) { p.cycle = undefined; finish(s, p, r); }
    }
  }
}
export { PLANT_IDS };
