// Production (§12, M10): six buildings you can buy into. Each turns raw goods into dearer ones on its own,
// also while the game is closed. Inputs come from the silo (crops), the animals' store (eggs, milk, wool)
// or the buildings' own stock (flour, sugar); the Jam Kitchen waits for strawberries to exist.
import type { Rect } from './map';
import type { GoodId } from './goods';
import type { ProductId } from './animals';

export type PlantId = 'mill' | 'bakery' | 'dairy' | 'oil' | 'sugar' | 'spinnery' | 'jam';
export type MadeId = 'flour' | 'bread' | 'cake' | 'butter' | 'cheese' | 'oil' | 'sugar' | 'fabric' | 'jam';
/** Anything a recipe can take or give: a crop (silo), an animal product, or something a plant makes. */
export type ItemId = GoodId | ProductId | MadeId;

export interface MadeDef { id: MadeId; name: string; icon: string; unit: string; price: number }
export const MADE: Record<MadeId, MadeDef> = {
  flour: { id: 'flour', name: 'Flour', icon: '🌾', unit: 'L', price: 2.8 },
  bread: { id: 'bread', name: 'Bread', icon: '🍞', unit: 'loaves', price: 66 },
  cake: { id: 'cake', name: 'Cakes', icon: '🎂', unit: 'cakes', price: 107 },
  butter: { id: 'butter', name: 'Butter', icon: '🧈', unit: 'L', price: 45 },
  cheese: { id: 'cheese', name: 'Cheese', icon: '🧀', unit: 'L', price: 36 },
  oil: { id: 'oil', name: 'Oil', icon: '🫒', unit: 'L', price: 12 },
  sugar: { id: 'sugar', name: 'Sugar', icon: '🍬', unit: 'L', price: 5 },
  fabric: { id: 'fabric', name: 'Fabric', icon: '🧵', unit: 'm', price: 48 },
  jam: { id: 'jam', name: 'Jam', icon: '🍓', unit: 'jars', price: 14 },
};
export const MADE_IDS = Object.keys(MADE) as MadeId[];
export const isMade = (i: string): i is MadeId => i in MADE;

export interface Recipe { id: string; name: string; in: [ItemId, number][]; out: [MadeId, number]; /** game minutes per cycle at level 1 */ min: number }
export interface PlantDef {
  id: PlantId; name: string; icon: string; cost: number; upkeep: number; recipes: Recipe[];
  /** where it stands (data/production PLANT_SPOTS[index]) */
  spot: number;
  wall: string; roof: string;
}
const R = (id: string, name: string, inn: [ItemId, number][], out: [MadeId, number], min: number): Recipe => ({ id, name, in: inn, out, min });

export const PLANTS: Record<PlantId, PlantDef> = {
  mill: { id: 'mill', name: 'Grain Mill', icon: '🌾', cost: 48000, upkeep: 60, spot: 0, wall: '#E9D8B4', roof: '#8A6A45',
    recipes: [R('flour', 'Flour', [['wheat', 1000]], ['flour', 750], 60)] },
  bakery: { id: 'bakery', name: 'Bakery', icon: '🥖', cost: 72000, upkeep: 90, spot: 1, wall: '#F2C9A0', roof: '#B55A3C',
    recipes: [R('bread', 'Bread', [['flour', 400], ['egg', 20]], ['bread', 40], 90), R('cake', 'Cakes', [['flour', 200], ['egg', 20], ['milk', 50], ['sugar', 50]], ['cake', 20], 120)] },
  dairy: { id: 'dairy', name: 'Dairy', icon: '🧀', cost: 85000, upkeep: 100, spot: 2, wall: '#F4F0E4', roof: '#3E7FB8',
    recipes: [R('butter', 'Butter', [['milk', 500]], ['butter', 40], 90), R('cheese', 'Cheese', [['milk', 600]], ['cheese', 60], 90)] },
  oil: { id: 'oil', name: 'Oil Mill', icon: '🫒', cost: 66000, upkeep: 80, spot: 3, wall: '#C9D9A0', roof: '#5A7A3A',
    recipes: [R('canola', 'Canola oil', [['canola', 1000]], ['oil', 400], 60), R('sunflower', 'Sunflower oil', [['sunflower', 1000]], ['oil', 400], 60)] },
  sugar: { id: 'sugar', name: 'Sugar Mill', icon: '🍬', cost: 95000, upkeep: 110, spot: 4, wall: '#E9E2F0', roof: '#7A5A9A',
    recipes: [R('sugar', 'Sugar', [['sugarbeet', 2000]], ['sugar', 300], 90)] },
  spinnery: { id: 'spinnery', name: 'Spinnery', icon: '🧵', cost: 58000, upkeep: 70, spot: 5, wall: '#F0D4E0', roof: '#C8463A',
    recipes: [R('fabric', 'Fabric', [['wool', 100]], ['fabric', 50], 120)] },
  jam: { id: 'jam', name: 'Jam Kitchen', icon: '🍓', cost: 78000, upkeep: 90, spot: 6, wall: '#FBE3E3', roof: '#C8344A',
    recipes: [R('jam', 'Strawberry jam', [['strawberry', 400], ['sugar', 100]], ['jam', 200], 90)] },
};
export const PLANT_IDS = Object.keys(PLANTS) as PlantId[];
/** Upgrading a plant doubles its speed and costs 60 % of its price. */
/** Root cellar (M12): potatoes and sugar beet keep here, not in the grain silo. Three steps of 30 000 L. */
export const CELLAR_STEP = 30000;
export const CELLAR_COST = [20000, 40000, 80000];
// the Farm Shop (M12): sell what the plants make from the yard at +10% (1.05 of list price instead of 0.95)
export const SHOP_COST = 60000;
export const SHOP_RATE = 1.05;
export const LIST_RATE = 0.95;
export const UPGRADE_SHARE = 0.6;
export const speedOf = (level: number) => (level >= 2 ? 2 : 1);

/** A row of building plots south of the field lane, west of the pastures. */
export const PLANT_SPOTS: Rect[] = Array.from({ length: 7 }, (_, i) => ({ x: 172 + i * 44, y: 824, w: 34, h: 32 }));
