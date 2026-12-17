// Machines (§6.2). Starter tools are 4 m and quick so early field jobs take 2–3 min (§1a.2). Speeds are simulation m/s (already gamified). Upkeep per game day.
export type MachineKind = 'tractor' | 'harvester' | 'implement' | 'trailer' | 'utility' | 'pickup';
export type ToolType = 'harvester' | 'plough' | 'cultivator' | 'seeder' | 'planter' | 'potato_planter' | 'spreader' | 'mower' | 'baler' | 'forage' | 'trailer';
export type Brand = 'Bramble' | 'Ironoak' | 'Sunvale' | 'Northfjord' | 'CoopGold' | 'Koyota';
export type MachineId = string;

export interface MachineDef {
  id: MachineId; name: string; kind: MachineKind; brand: Brand;
  hp?: number; roadSpeed?: number; // tractors / harvesters / utility / pickup (pickup: its governed top speed)
  tool?: ToolType; width?: number; hpNeeded?: number; workSpeed?: number; capacity?: number;
  /** harvesters: grain tank (L) and unload rate (L/s); npc: not owned, not for sale */
  tank?: number; unloadRate?: number; npc?: boolean;
  /** seeders, planters, spreaders: seed / fertiliser hopper (L), used up as the tool works by hand */
  hopper?: number;
  price: number; sellFloor?: number; upkeep: number;
  /** size class 1..20: orders the shop and guides goal suggestions — it gates nothing (§1b) */
  tier: number;
  /** body length in metres (for hitching / drawing) */
  length: number;
  /** Co-op Gold (§1a.7): only sold to farms with team-job trophies */
  gold?: boolean;
  /** harvesters: lifts root crops (potatoes, sugar beet) instead of grain, oil seeds and corn */
  roots?: boolean;
}

const T = (id: string, name: string, brand: Brand, hp: number, roadSpeed: number, price: number, upkeep: number, tier: number, length = 4.2): MachineDef =>
  ({ id, name, kind: 'tractor', brand, hp, roadSpeed, price, upkeep, tier, length });
const I = (id: string, name: string, tool: ToolType, width: number, hpNeeded: number, workSpeed: number, price: number, tier: number, brand: Brand = 'Bramble', length = 2.6): MachineDef =>
  ({ id, name, kind: 'implement', brand, tool, width, hpNeeded, workSpeed, price, upkeep: Math.round(price / 1500), tier, length });

const H = (id: string, name: string, brand: Brand, hp: number, tank: number, unloadRate: number, width: number, workSpeed: number, price: number, upkeep: number, tier: number, length: number): MachineDef =>
  ({ id, name, kind: 'harvester', brand, hp, roadSpeed: 7, tool: 'harvester' as ToolType, width, workSpeed, tank, unloadRate, price, upkeep, tier, length });

export const MACHINES: Record<MachineId, MachineDef> = Object.fromEntries(([
  { ...T('t_rusty', 'Old Rusty', 'Ironoak', 70, 8.0, 0, 10, 1, 3.8), sellFloor: 1500 },
  T('t_small', 'Bramble 90', 'Bramble', 90, 8.0, 24000, 20, 2, 4.0),
  T('t_mid', 'Ironoak 140', 'Ironoak', 140, 9.0, 58000, 40, 5, 4.6),
  T('t_big', 'Northfjord 220', 'Northfjord', 220, 10.0, 115000, 70, 9, 5.2),
  T('t_huge', 'Sunvale Titan 400', 'Sunvale', 400, 10.5, 260000, 120, 15, 6.6),
  // the farm's own old combine from day one (Bill still hires out for bigger jobs)
  { ...H('h_starter', 'Bramble Reaper 3 (old)', 'Bramble', 150, 3500, 350, 4, 3.6, 0, 15, 1, 6.0), sellFloor: 3000 },
  H('h_small', 'Bramble Reaper 5', 'Bramble', 180, 4000, 400, 5, 4.0, 42000, 40, 3, 6.4),
  H('h_mid', 'Ironoak Harvest 7', 'Ironoak', 300, 9000, 700, 7, 3.4, 125000, 80, 8, 7.4),
  H('h_big', 'Northfjord Colossus', 'Northfjord', 480, 15000, 1000, 10, 3.8, 290000, 140, 14, 8.4),
  // root crops (M12)
  { ...H('h_root', 'Ironoak Root Lifter', 'Ironoak', 260, 12000, 900, 4, 3.0, 98000, 60, 9, 7.0), roots: true },
  // Co-op Gold (M8): team-job rewards — a little better than their size, and golden
  { ...T('t_gold', 'Co-op Gold 260', 'CoopGold', 260, 11.0, 98000, 45, 10, 5.0), gold: true },
  { ...H('h_gold', 'Co-op Gold Harvester', 'CoopGold', 360, 12000, 1000, 8, 4.0, 150000, 70, 10, 7.6), gold: true },
  // NPCs (§7.5 contractor, §8.3 Valley Freight): drive the valley, never owned
  { ...H('h_contract', "Bill's Harvest Co.", 'Northfjord', 300, 1e9, 900, 6, 4.5, 0, 0, 1, 7.4), roadSpeed: 10, npc: true },
  { ...H('h_pickers', 'Berry Picking Crew', 'Bramble', 200, 1e9, 900, 6, 3.2, 0, 0, 1, 6.4), roadSpeed: 9, npc: true },
  { id: 'npc_truck', name: 'Valley Freight', kind: 'utility', brand: 'Bramble', hp: 300, roadSpeed: 19, price: 0, upkeep: 0, tier: 1, length: 7.5, npc: true },
  { ...I('p_small', 'Plough 4 m', 'plough', 4, 60, 5.0, 0, 1, 'Ironoak', 2.8), sellFloor: 800 },
  I('p_mid', 'Plough 5 m', 'plough', 5, 120, 4.0, 18000, 6, 'Ironoak', 3.4),
  I('p_big', 'Plough 8 m', 'plough', 8, 200, 4.2, 42000, 11, 'Ironoak', 4.0),
  I('c_small', 'Cultivator 4 m', 'cultivator', 4, 70, 5.0, 7500, 2, 'Bramble', 2.2),
  I('c_mid', 'Cultivator 7 m', 'cultivator', 7, 130, 5.5, 21000, 6, 'Bramble', 2.6),
  I('c_big', 'Cultivator 12 m', 'cultivator', 12, 260, 6.0, 55000, 13, 'Bramble', 3.0),
  { ...I('s_small', 'Seeder 4 m', 'seeder', 4, 60, 5.5, 0, 1, 'Sunvale', 2.4), sellFloor: 700, hopper: 80 },
  { ...I('s_mid', 'Seeder 6 m', 'seeder', 6, 120, 5.0, 26000, 5, 'Sunvale', 2.8), hopper: 250 },
  { ...I('s_big', 'Seeder 12 m', 'seeder', 12, 240, 5.5, 68000, 12, 'Sunvale', 3.2), hopper: 700 },
  { ...I('pl_small', 'Planter 4 m', 'planter', 4, 80, 4.5, 16000, 6, 'Northfjord', 2.6), hopper: 300 },
  { ...I('pl_big', 'Planter 9 m', 'planter', 9, 180, 5.0, 48000, 12, 'Northfjord', 3.0), hopper: 900 },
  { ...I('f_small', 'Fertiliser spreader 12 m', 'spreader', 12, 50, 6.0, 4500, 2, 'Sunvale', 1.8), hopper: 100 },
  { ...I('f_big', 'Fertiliser spreader 24 m', 'spreader', 24, 110, 7.0, 19000, 9, 'Sunvale', 2.2), hopper: 400 },
  I('m_small', 'Mower 3 m', 'mower', 3, 50, 5.5, 6000, 1, 'Bramble', 1.6),
  I('m_big', 'Triple mower 9 m', 'mower', 9, 140, 6.0, 32000, 8, 'Bramble', 2.2),
  // the farm pickup (§1a.2): a real road vehicle — 2.8 L four-cylinder turbo diesel, 150 kW, 500 Nm, six-speed automatic,
  // part-time four-wheel drive with low range, coil springs at the front and leaf springs at the back; its tub carries
  // 1 000 L (≈ 750 kg of grain, inside its 1 t payload). Governed at 100 km/h on the farm (sim/drivetrain.ts)
  { id: 'ut_haulux', name: 'Koyota Haulux', kind: 'pickup', brand: 'Koyota', hp: 201, roadSpeed: 27.8, capacity: 1000, price: 21000, upkeep: 12, tier: 3, length: 5.3 },
  { ...I('tr_small', 'Trailer 6 000 L', 'trailer', 0, 50, 0, 0, 1, 'Bramble', 4.4), kind: 'trailer', capacity: 6000 },
  { ...I('tr_mid', 'Trailer 16 000 L', 'trailer', 0, 100, 0, 14000, 4, 'Bramble', 6.0), kind: 'trailer', capacity: 16000 },
  { ...I('tr_big', 'Auger wagon 24 000 L', 'trailer', 0, 160, 0, 38000, 10, 'Northfjord', 6.4), kind: 'trailer', capacity: 24000 },
] as MachineDef[]).map(m => [m.id, m]));

/**
 * Tightest circle a machine can drive at full steering lock (m). The same for hand driving
 * and for hired drivers, so both turn alike (tyre grip can only make the circle wider).
 */
export function turnRadius(model: MachineId): number {
  const d = MACHINES[model];
  // a pickup: a 12.6 m turning circle, like the real thing
  return d.kind === 'harvester' ? 7 : d.kind === 'utility' ? 9 : d.kind === 'pickup' ? 6.3 : 3.4 + d.length * 0.2;
}

/**
 * Where the axle that does not steer sits, along the heading from the machine's centre (m).
 * A machine turns about it: a tractor's rear axle (front wheels steer), a combine's front axle
 * (it steers with the back wheels). So backing up, a tractor's tail goes where its rear wheels
 * point and the nose swings wide — as in real life.
 */
export function pivotOffset(model: MachineId): number {
  const d = MACHINES[model];
  return d.kind === 'harvester' ? d.length * 0.18 : d.kind === 'tractor' || d.kind === 'utility' || d.kind === 'pickup' ? -d.length * 0.26 : 0;
}

/** The tool a sowing job needs: a planter for root crops, a seeder for the rest. */
export const sowTool = (crop: string | null | undefined): ToolType => (crop === 'potato' || crop === 'sugarbeet' || crop === 'strawberry' ? 'planter' : 'seeder');
/** Which tool a field operation needs (§5.1). */
export type OpKind = 'plough' | 'cultivate' | 'sow' | 'fertilise' | 'harvest';
export const OP_TOOL: Record<OpKind, ToolType> = { plough: 'plough', cultivate: 'cultivator', sow: 'seeder', fertilise: 'spreader', harvest: 'harvester' };
export const OP_NAME: Record<OpKind, string> = { plough: 'Plough', cultivate: 'Cultivate', sow: 'Sow', fertilise: 'Fertilise', harvest: 'Harvest' };
export const OP_VERB: Record<OpKind, string> = { plough: 'ploughing', cultivate: 'cultivating', sow: 'sowing', fertilise: 'fertilising', harvest: 'harvesting' };
/** Running cost per m² (§9.3). */
export const OP_RUN_COST: Record<OpKind, number> = { plough: 0.02, cultivate: 0.02, sow: 0.015, fertilise: 0.01, harvest: 0.03 };
/** Seed / fertiliser a hand-worked tool uses, litres per m² (§5.1): seed is paid when the field is started, fertiliser when the spreader is filled. */
export const HOPPER_RATE: Partial<Record<ToolType, number>> = { seeder: 0.02, planter: 0.05, spreader: 0.01 };
/** Fertiliser bought at the farmyard, coins per litre (0.08 coins/m² for +30% yield). */
export const FERT_PRICE = 8;
/** Grain / seed / fertiliser a new machine comes with: harvesters and trailers empty, hoppers full. */
export function newTank(model: MachineId): { litres: number } | undefined {
  const d = MACHINES[model];
  return d.kind === 'harvester' ? { litres: 0 } : d.hopper ? { litres: d.hopper } : undefined;
}
/** Contractor fee: share of the crop kept by Bill's Harvest Co. (§7.5). */
export const CONTRACTOR_FEE = 0.25;
/** The picking crew keeps a bigger share: berries are fiddly (M12). */
export const PICKER_FEE = 0.3;
export const feeOf = (crop: string | null | undefined): number => (crop === 'strawberry' ? PICKER_FEE : CONTRACTOR_FEE);
/** Where a pickup's tub is: its middle, along the heading from the pickup's centre (m), and its inside length (m). */
export const PICKUP_BED = { at: -1.8, len: 1.53 };
/** Vehicles drive 1.6× faster on roads (§4.2): off-road speed = road speed / 1.6. */
export const OFFROAD_FACTOR = 1 / 1.6;
