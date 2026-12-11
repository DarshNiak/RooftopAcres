// Crop base data (§5.2). Numbers are starting balance values.
export type CropId = 'wheat' | 'barley' | 'oats' | 'canola' | 'corn' | 'sunflower' | 'soybean' | 'potato' | 'sugarbeet' | 'grass' | 'strawberry';
export type Season = 0 | 1 | 2 | 3; // spring, summer, autumn, winter

/** `tier` orders lists only; every crop can be sown from day one (§1b). */
export interface CropDef {
  id: CropId; name: string; colour: string; green: string; tier: number; growthDays: number;
  yield: number; price: number; bestSeason: Season | -1; seedCost: number; straw: boolean;
}
const C = (id: CropId, name: string, colour: string, green: string, tier: number, growthDays: number, yieldLm2: number,
  price: number, bestSeason: Season | -1, seedCost: number, straw = false): CropDef =>
  ({ id, name, colour, green, tier, growthDays, yield: yieldLm2, price, bestSeason, seedCost, straw });

export const CROPS: Record<CropId, CropDef> = {
  wheat: C('wheat', 'Wheat', '#E8C35A', '#7DB84A', 1, 3, 1.0, 1400, 2, 0.08, true),
  barley: C('barley', 'Barley', '#D9C27A', '#86BE50', 1, 3, 1.05, 1300, 0, 0.08, true),
  oats: C('oats', 'Oats', '#CDBB8E', '#8CC256', 2, 3, 0.9, 1550, 0, 0.07, true),
  canola: C('canola', 'Canola', '#F2D640', '#5FA347', 4, 4, 0.6, 2600, 2, 0.06),
  corn: C('corn', 'Corn', '#E3B23C', '#4E9A3C', 6, 5, 1.3, 1250, 0, 0.10),
  sunflower: C('sunflower', 'Sunflower', '#F4B400', '#5A9E40', 8, 5, 0.55, 2500, 0, 0.06),
  soybean: C('soybean', 'Soybean', '#9DB35A', '#6FAE48', 10, 4, 0.55, 2900, 1, 0.07),
  potato: C('potato', 'Potato', '#B07A45', '#5E9F45', 12, 4, 4.0, 380, 0, 0.25),
  sugarbeet: C('sugarbeet', 'Sugar beet', '#E8E0D0', '#4F9A43', 14, 5, 5.5, 290, 0, 0.20),
  grass: C('grass', 'Grass', '#7CC45A', '#7CC45A', 1, 2, 2.5, 120, -1, 0.03),
  strawberry: C('strawberry', 'Strawberries', '#E0464E', '#4E9440', 16, 3, 0.8, 3200, 1, 0.40),
};
export const CROP_LIST = Object.values(CROPS);

/** Root crops (M12): sown with a planter and lifted by a root harvester instead of a seeder and a combine. */
export const PLANTER_CROPS: CropId[] = ['potato', 'sugarbeet', 'strawberry'];
export const isRoot = (c: CropId | null | undefined): boolean => c === 'potato' || c === 'sugarbeet';
/** Strawberries are picked by hand: a picking crew does it for a share of the berries (M12). */
export const isBerry = (c: CropId | null | undefined): boolean => c === 'strawberry';
/** Crops a seeder sows and a combine harvests (all open from the start, §1b). Root crops and
 *  strawberries need their own machines, which come with a later branch you buy into. */
export const SEEDER_CROPS: CropId[] = ['wheat', 'barley', 'oats', 'canola', 'corn', 'sunflower', 'soybean', 'grass'];
