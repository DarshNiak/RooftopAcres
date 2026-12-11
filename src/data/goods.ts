// Fill types (§8.4). M3: the field crops that go into the silo and get sold.
// Prices are coins per 1 000 L (§5.2); season multipliers per §9.2.
import { CROPS, type CropId } from './crops';

export type GoodId = Exclude<CropId, 'grass'>;
export type Store = 'silo' | 'root';

export interface GoodDef { id: GoodId; name: string; colour: string; base: number; store: Store; unit: 'L' }

const SILO_GOODS: GoodId[] = ['wheat', 'barley', 'oats', 'canola', 'corn', 'sunflower', 'soybean'];
const ROOT_GOODS: GoodId[] = ['potato', 'sugarbeet', 'strawberry'];   // the cellar keeps strawberries cool too

export const GOODS: Record<GoodId, GoodDef> = Object.fromEntries(
  [...SILO_GOODS, ...ROOT_GOODS].map(id => [id, { id, name: CROPS[id].name, colour: CROPS[id].colour, base: CROPS[id].price, store: SILO_GOODS.includes(id) ? 'silo' : 'root', unit: 'L' }]),
) as Record<GoodId, GoodDef>;
export const GOOD_IDS = Object.keys(GOODS) as GoodId[];

/** Grains are dearer in winter/spring and cheaper right after harvest (§9.2). Index = season. */
export function seasonMul(good: GoodId, season: number): number {
  if (GOODS[good].store === 'root') return [1.05, 0.95, 0.95, 1.05][season];
  return [1.1, 0.9, 0.9, 1.1][season];
}

/** Quick sell through Valley Freight pays 95% of the price (§8.3). */
export const QUICK_SELL = 0.95;
/** Days of price history kept for the market chart. */
export const HISTORY_DAYS = 24;

export function isGood(c: string | null | undefined): c is GoodId {
  return !!c && c in GOODS;
}
