// Animals (§11, M9): pens, feeding, daily production, collecting, selling, petting, naming.
// Everything is a command; the day's work happens at 06:00 (also while the farm was closed).
import { ANIMALS, ANIMAL_IDS, BASKET_DAYS, FEED_GRAINS, PRODUCTS, TROUGH_DAYS, VISIBLE, type AnimalId, type ProductId } from '../data/animals';
import { book, spend } from './economy';
import { dailyProgress } from './daily';
import { checkMilestones } from './milestones';
import { emit } from './events';
import { addXp } from './progression';
import type { FarmerId, GameState } from './state';

export interface Pen {
  animal: AnimalId;
  /** upgrade tier 0..2 → capacity ANIMALS[a].caps[tier] */
  tier: number;
  count: number;
  /** grain in the trough, litres */
  trough: number;
  /** product waiting to be collected */
  basket: number;
  /** 0..100: fed + petted animals are happy; it scales output between 70 % and 110 % */
  happy: number;
  /** names given to individual animals (slot → name, who) and the day each slot was last petted */
  names: Record<number, { name: string; by: FarmerId }>;
  petted: Record<number, number>;
  /** how many of the last day's animals were fed (for the card) */
  fedLast: number;
}
export interface AnimalsState { pens: Pen[]; stock: Partial<Record<ProductId, number>>; named: number }

export const emptyAnimals = (): AnimalsState => ({ pens: [], stock: {}, named: 0 });
export const penOf = (s: GameState, a: AnimalId): Pen | undefined => s.animals?.pens.find(p => p.animal === a);
export const capacity = (p: Pen) => ANIMALS[p.animal].caps[p.tier];
export const hasAnimals = (s: GameState) => !!s.animals?.pens.some(p => p.count > 0);
/** Litres of grain a pen eats per day. */
export const dailyFeed = (p: Pen) => p.count * ANIMALS[p.animal].eats;
/** Output multiplier from happiness: 70 % at 0, 110 % at 100. */
export const happyMul = (h: number) => 0.7 + 0.4 * (h / 100);

function ensure(s: GameState): AnimalsState { return (s.animals ??= emptyAnimals()); }

export function buyPen(s: GameState, by: FarmerId, a: AnimalId): string | null {
  const d = ANIMALS[a];
  if (!d) return 'Unknown animal';
  const st = ensure(s);
  if (penOf(s, a)) return `We already have a ${d.penName.toLowerCase()}`;
  const err = spend(s, 'animals', d.penCost);
  if (err) return err;
  st.pens.push({ animal: a, tier: 0, count: 0, trough: 0, basket: 0, happy: 60, names: {}, petted: {}, fedLast: 0 });
  emit({ k: 'penBuilt', animal: a, by });
  checkMilestones(s, by);
  return null;
}
export function upgradePen(s: GameState, by: FarmerId, a: AnimalId): string | null {
  const p = penOf(s, a);
  if (!p) return 'Build the pen first';
  if (p.tier >= 2) return 'This pen is as big as it gets';
  const err = spend(s, 'animals', ANIMALS[a].upgrade[p.tier]);
  if (err) return err;
  p.tier++;
  emit({ k: 'penBuilt', animal: a, by });
  return null;
}
export function buyAnimals(s: GameState, by: FarmerId, a: AnimalId, n: number): string | null {
  const p = penOf(s, a);
  if (!p) return 'Build the pen first';
  if (!Number.isInteger(n) || n < 1) return 'Pick how many';
  if (p.count + n > capacity(p)) return `There is room for ${capacity(p) - p.count} more`;
  const err = spend(s, 'animals', ANIMALS[a].price * n);
  if (err) return err;
  p.count += n;
  emit({ k: 'animalsBought', animal: a, n, by });
  checkMilestones(s, by);
  return null;
}

/** Tip silo grain into the trough, up to TROUGH_DAYS of food. */
export function feedPen(s: GameState, _by: FarmerId, a: AnimalId): string | null {
  const p = penOf(s, a);
  if (!p || !p.count) return 'No animals in this pen yet';
  let want = Math.ceil(dailyFeed(p) * TROUGH_DAYS - p.trough);
  if (want <= 0) return 'The trough is full';
  let put = 0;
  for (const g of FEED_GRAINS) {
    const have = Math.floor(s.storage[g] ?? 0);
    const take = Math.min(have, want);
    if (take <= 0) continue;
    s.storage[g] = (s.storage[g] ?? 0) - take;
    put += take; want -= take;
    if (want <= 0) break;
  }
  if (put <= 0) return 'No grain in the silo to feed with';
  p.trough += put;
  emit({ k: 'fed', animal: a, litres: put });
  return null;
}

/** Take every pen's eggs, wool, milk and pork into the farm's stock. */
export function collectPens(s: GameState, by: FarmerId, a?: AnimalId): string | null {
  const st = ensure(s);
  let any = false;
  for (const p of st.pens) {
    if (a && p.animal !== a) continue;
    const n = Math.floor(p.basket);
    if (n < 1) continue;
    const prod = ANIMALS[p.animal].product;
    st.stock[prod] = (st.stock[prod] ?? 0) + n;
    p.basket -= n; any = true;
    emit({ k: 'collected', animal: p.animal, product: prod, n, by });
  }
  if (!any) return 'Nothing to collect yet';
  s.stats.animalCare = (s.stats.animalCare ?? 0) + 1;
  dailyProgress(s, by, 'animals');
  checkMilestones(s, by);
  return null;
}

export function sellProduct(s: GameState, by: FarmerId, product: ProductId, amount?: number): string | null {
  const st = ensure(s);
  const def = PRODUCTS[product];
  if (!def) return 'Unknown product';
  const have = Math.floor(st.stock[product] ?? 0);
  const n = amount === undefined ? have : Math.min(have, Math.floor(amount));
  if (n < 1) return `No ${def.name.toLowerCase()} to sell`;
  const coins = Math.round(n * def.price * 0.95);
  st.stock[product] = (st.stock[product] ?? 0) - n;
  s.money += coins;
  book(s, 'sales', coins);
  emit({ k: 'soldProduct', product, n, coins, by });
  return null;
}

export function petAnimal(s: GameState, by: FarmerId, a: AnimalId, slot: number): string | null {
  const p = penOf(s, a);
  if (!p || !Number.isInteger(slot) || slot < 0 || slot >= Math.min(p.count, VISIBLE)) return 'No such animal';
  if (p.petted[slot] === s.clock.day) return 'Already petted today — they are happy!';
  p.petted[slot] = s.clock.day;
  p.happy = Math.min(100, p.happy + 1);
  addXp(s, 1);
  emit({ k: 'pet', animal: a, slot, by });
  return null;
}
export function nameAnimal(s: GameState, by: FarmerId, a: AnimalId, slot: number, name: string): string | null {
  const p = penOf(s, a);
  if (!p || !Number.isInteger(slot) || slot < 0 || slot >= Math.min(p.count, VISIBLE)) return 'No such animal';
  const n = String(name).trim();
  if (n.length < 1 || n.length > 14 || /[<>&"]/.test(n)) return 'Names are 1–14 characters, no < > & "';
  const had = !!p.names[slot];
  p.names[slot] = { name: n, by };
  if (!had) { ensure(s).named++; s.stats.animalsNamed = (s.stats.animalsNamed ?? 0) + 1; }
  emit({ k: 'animalNamed', animal: a, slot, name: n, by });
  checkMilestones(s, by);
  return null;
}

/**
 * 06:00: every pen eats from its trough and makes its product. `share` is 1 for a normal day;
 * catch-up runs the same step for each morning crossed while the farm was closed.
 */
export function animalMorning(s: GameState) {
  for (const p of s.animals?.pens ?? []) {
    if (!p.count) continue;
    const d = ANIMALS[p.animal];
    const need = dailyFeed(p);
    const fed = need > 0 ? Math.min(1, p.trough / need) : 1;
    p.trough = Math.max(0, p.trough - need);
    p.fedLast = Math.round(fed * p.count);
    p.happy = Math.max(0, Math.min(100, p.happy + (fed >= 1 ? 4 : fed > 0 ? 0 : -6)));
    const made = p.count * d.perDay * fed * happyMul(p.happy);
    p.basket = Math.min(p.count * d.perDay * BASKET_DAYS, p.basket + made);
  }
}
export { ANIMAL_IDS };
