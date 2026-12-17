// GameState (§27). M0 holds the parts the map needs; later milestones extend it
// (each data-shape change bumps FORMAT_VERSION and adds a migration, §19.5).
import { initMarket } from './market';
import type { GoodId } from '../data/goods';
import { FIELDS, MAP_SEED, fieldPrice, type Rect } from '../data/map';
import type { CropId } from '../data/crops';
import { newTank } from '../data/machines';
import { rand } from './rng';
import type { DayBook } from './economy';
import type { Daily, MarketEvent } from './daily';
import { refillOrders, type Order } from './deliveries';
import { emptyStats, type FarmStats } from '../data/milestones';
import type { Eng } from './drivetrain';
import type { MilestoneRec } from './milestones';
import type { Goal } from './goals';
import type { CrewState } from './workers';
import type { BookRec } from './book';
import type { Planting } from './cells';

export const FORMAT_VERSION = 15;

export type Id = number;
export type FarmerId = string;
export type FieldStateName = 'STUBBLE' | 'CULTIVATED' | 'PLOUGHED' | 'SOWN' | 'GROW1' | 'GROW2' | 'GROW3' | 'READY' | 'GRASS_SHORT' | 'GRASS_MID' | 'GRASS_READY';

export interface Field {
  id: Id; num: number; rect: Rect;
  owned: boolean; price: number; soil: number;
  state: FieldStateName; crop: CropId | null; growth: number;
  fertilised: boolean; ploughed: boolean; perfect: boolean;
  sownBy?: FarmerId; sownDay?: number; lastWorkedBy?: FarmerId; inSeason: boolean;
  /** hand work in progress (v0.44): which op, cells driven over (overlaps count again) since it began — for Perfect */
  sweep?: { kind: string; by: FarmerId; swept: number };
  /** last harvest, for the field card */
  /** fertL: litres of it the fertiliser added */
  harvest?: { crop: CropId; litres: number; by: FarmerId; day: number; perfect: boolean; fertL?: number };
  /**
   * Worked patch by patch (v0.44, sim/cells.ts): one number per 1 × 1 m cell (ground, fertilised,
   * ploughed, planting), row by row. Fields we have never worked have none: they are all `state`.
   * `state`, `crop`, `growth` … above are then a summary of the cells (what most of it is).
   */
  cells?: number[];
  /** what is growing on the cells: one entry per crop sown on one day (null = free slot) */
  plants?: (Planting | null)[];
  /** bumped whenever a cell changes (the renderer redraws the field) */
  rev?: number;
}

/** A path point. s: speed class (0 road, 1 off-road, 2 work, 3 turn). low: implement lowered from here on. */
export interface PathPt { x: number; y: number; s: 0 | 1 | 2 | 3; low?: 0 | 1 }
export interface Vec { x: number; y: number }

/** Gearbox (hand driving): D drive, N neutral (revs only), R reverse, L low (slow, strong — for heavy tools). */
export type Gear = 'D' | 'N' | 'R' | 'L';

export interface Vehicle {
  id: Id; model: string; kind: 'tractor' | 'harvester' | 'implement' | 'trailer' | 'utility' | 'pickup';
  pos: Vec; dir: Vec; speed: number;
  mode: 'parked' | 'driving' | 'working' | 'unloading';
  path: PathPt[]; pathIdx: number;
  /** tractor → its attached implement; implement → the tractor pulling it */
  implement?: Id; attachedTo?: Id;
  lowered: boolean;
  /** where an implement lives in the farmyard */
  home?: { x: number; y: number; dx: number; dy: number };
  user?: FarmerId; lastDriver?: FarmerId; parkedTick: number;
  dirt: number; boughtBy?: FarmerId; boughtDay?: number;
  /** harvesters / trailers: grain on board; seeders, planters, spreaders: seed or fertiliser in the hopper (no good) */
  // frac: grain cut cell by cell, the part of a litre not in the tank yet
  tank?: { good?: GoodId; litres: number; frac?: number };
  /** hand-driven harvester: the unloading pipe is out (`to`: the trailer it pours into, 0 the silo, none = nothing in reach) */
  pipe?: { to?: Id; sofar: number };
  /** in a mud hole (sim/mud.ts): how far it has sunk 0..1; stuck = a dead hole until towed; towed = being dragged out */
  mud?: { depth: number; stuck: boolean; towed?: boolean };
  /** a tow rope from this machine to a stuck one, `len` metres long */
  tow?: { to: Id; len: number };
  /** trailer: tipping its grain into the farmyard silo right now */
  tipping?: { good: GoodId; sofar: number };
  /** hand driving (§1a.2): who is in the cab and their controls (-100..100) */
  /** remote: a guest in a live session drives it on their own phone and sends `pose` (M8) */
  drive?: { by: FarmerId; steer: number; throttle: number; remote?: boolean; gear?: Gear;
    /** the engine and gearbox as they run (sim/drivetrain.ts): revs, gear, load — not part of the farm check */
    eng?: Eng };
  /** ride along (M8.6): a second farmer sitting in the cab; they work the tool, the driver steers */
  rider?: FarmerId;
  /** errand (M8.7): a parked tractor driving itself to an implement to hitch it (drop = first leave its old one at home) */
  errand?: { implement: Id; phase: 'drop' | 'hitch'; by: FarmerId };
  /** actual front-wheel steer -1..1 (follows the wheel) */
  steerA?: number;
  /** auto driving: part of an angle unit of turn carried to the next tick */
  turnAcc?: number;
  /** auto driving: backing up because the final point is inside the turning circle */
  shunt?: boolean;
  /** hand driving physics (M5.5): sideways slip, m/s (+ = to the left of the heading) */
  slip?: number;
  /** powered tools (seeder, harvester header…) switched on */
  on?: boolean;
  /** seeder: crop to sow when driving by hand */
  seed?: CropId;
  /** trailer: grain is flowing in from the silo right now (`sofar` litres so far this fill) */
  loading?: { good: GoodId; sofar: number };
  /** trailer: the current delivery trip (bumps count against the driving score) */
  trip?: { bumps: number; start: number };
  /** crashed (sim/wreck.ts): in bits since `tick`, flung along (nx, ny); can't be driven till a farmer repairs it */
  wreck?: { tick: number; nx: number; ny: number };
  /** the engine blew out of it (lugging a lowered plough in D): lies beside it until repaired (sim/engine.ts) */
  engineOut?: { tick: number; nx: number; ny: number };
  /** seconds the engine has been lugging (D with a heavy tool in the soil); it blows at STRAIN_BLOW */
  strain?: number;
}

export interface Job {
  id: Id; kind: 'plough' | 'cultivate' | 'sow' | 'fertilise' | 'harvest'; fieldId: Id; crop?: CropId;
  /** for harvest jobs tractor = implement = the harvester */
  tractor: Id; implement: Id; by: FarmerId; startedBy: FarmerId;
  phase: 'drop' | 'hitch' | 'route' | 'work' | 'toSilo' | 'unload' | 'return' | 'exit' | 'leave' | 'done' | 'manual';
  /** hand-driven work (§1a.2): cells driven over including overlaps; tank-full notice sent */
  swept?: number; full?: boolean;
  /** harvest: Bill's Harvest Co. instead of our own machine */
  contractor?: boolean;
  /** harvest: litres the whole field yields (after the contractor's share), litres credited so far */
  yieldL?: number; got?: number;
  /** litres of `got` the fertiliser added */
  gotFert?: number;
  /** harvest: work path index to resume at after unloading; whole field done */
  resume?: number; finished?: boolean;
  mask: number[]; covered: number; total: number; cost: number; startedTick: number;
  /** planned working path (lanes + headland turns) */
  work: PathPt[];
}

export type Difficulty = 'relaxed' | 'standard' | 'tough';

import type { Presence } from './presence';
import type { TeamJob, Trophy } from './team';
import type { AnimalsState } from './animals';
import type { ProductionState } from './production';

export interface GameState {
  formatVersion: number;
  farmId: string;
  name: string;
  /** Username (lower-case) of the farmer who created this career. */
  owner: FarmerId;
  /** Other usernames allowed to open / join this career (owner excluded). */
  members: FarmerId[];
  flag: { colour: string; emblem: number };
  settings: { difficulty: Difficulty; wallet: 'shared' | 'separate'; openJoin: boolean; timeSpeed: 1 | 2 | 3;
    /** how fast crops grow compared with the quick default (1): ¼, ⅒, or ½₀ ≈ real time (wheat ≈ 12 h). Missing = 1. */
    growth?: number };
  tick: number;
  clock: { day: number; minute: number };
  rng: number;
  nextId: Id;
  money: number;
  /** fractions still owed from work done cell by cell (paid / awarded once they reach a whole coin / XP) */
  carry?: { coins: number; xp: number };
  loan: number;
  fields: Field[];
  vehicles: Vehicle[];
  jobs: Job[];
  /** reputation (§1b): a light score that only scales daily rewards — it unlocks nothing */
  progression: { xp: number; level: number };
  /** pinned goal per farmer (§1b) */
  goals: Record<FarmerId, Goal>;
  /** farm milestones reached, oldest first, and the running stats behind them (§1b) */
  milestones: MilestoneRec[];
  stats: FarmStats;
  /** cosmetic farm title from the latest milestone that gives one */
  title?: string;
  /** farmyard storage, litres per good (§8.1) */
  storage: Partial<Record<GoodId, number>>;
  capacity: { silo: number; root: number };
  /** prices: trend per good (random walk) and the last 24 daily prices (§9.2) */
  market: { trend: Record<GoodId, number>; history: Record<GoodId, number[]> };
  /** Valley Freight deliveries on their way to town (§8.3) */
  trucks: Truck[];
  /** money in/out by category, last 24 game days + lifetime (§9.6) */
  finance: { days: DayBook[]; life: { in: number; out: number } };
  /** daily tasks, chest and streak per farmer (§1a.5) */
  daily: Record<FarmerId, Daily>;
  /** this real week's market event (§1a.5) */
  event?: MarketEvent;
  /** delivery orders on the board: one each for the Mill, the Co-op and town (§10.1) */
  orders: Order[];
  /** presence (§17, M7): journal, drive tracks, notes, gifts, keepsakes, weekly goal */
  presence: Presence;
  /** live session (§18, M8): farmers online together right now (set by the host's `online` command) */
  online: FarmerId[];
  /** the welcome tractor for the second farmer has been given (M8.6) */
  helper?: boolean;
  /** join keys per farmer (trust on first use, §18.2a): a hash derived from their PIN */
  netKeys: Record<FarmerId, string>;
  /** the farm's permanent online code (M8): set once it goes online; whoever opens it joins or runs it */
  netCode?: string;
  /** this week's team job (§1a.7) and the trophies won */
  team?: TeamJob;
  trophies: Trophy[];
  /** pens, animals and their products (M9); absent until the first pen is built */
  animals?: AnimalsState;
  /** production plants and what they made (M10); absent until the first plant is built */
  production?: ProductionState;
  /** hired hands and their routines (M11); absent until the first hire */
  crew?: CrewState;
  /** Farm Book stamps: who earned each entry, and when (M12) */
  book?: BookRec[];
  /** farmhouse upgrades bought (0 = the starting cottage), M12 */
  house?: number;
  /** decoration ids bought (M12) */
  decor?: string[];
}

export interface Truck { id: Id; vehicle: Id; good: GoodId; litres: number; coins: number; by: FarmerId }

const START: Record<Difficulty, { money: number; loan: number }> = {
  relaxed: { money: 20000, loan: 0 },
  standard: { money: 6000, loan: 10000 },
  tough: { money: 2000, loan: 10000 },
};

/** NPC crop shown on fields we don't own (visual only). */
const NPC_CROPS: CropId[] = ['wheat', 'barley', 'canola', 'corn', 'oats', 'sunflower'];

export function createFarm(opts: { farmId: string; name: string; owner: FarmerId; seed?: number; difficulty?: Difficulty; flagColour?: string }): GameState {
  const difficulty = opts.difficulty ?? 'standard';
  const s: GameState = {
    formatVersion: FORMAT_VERSION,
    farmId: opts.farmId,
    name: opts.name,
    owner: opts.owner,
    members: [],
    flag: { colour: opts.flagColour ?? '#F06B5A', emblem: 0 },
    settings: { difficulty, wallet: 'shared', openJoin: true, timeSpeed: 1 },
    tick: 0,
    clock: { day: 1, minute: 6 * 60 },
    rng: (opts.seed ?? MAP_SEED) >>> 0,
    nextId: 1,
    money: START[difficulty].money,
    loan: START[difficulty].loan,
    fields: [],
    vehicles: [],
    jobs: [],
    progression: { xp: 0, level: 1 },
    goals: {},
    milestones: [],
    stats: emptyStats(),
    storage: {},
    capacity: { silo: 40000, root: 0 },
    market: { trend: {} as GameState['market']['trend'], history: {} as GameState['market']['history'] },
    trucks: [],
    finance: { days: [], life: { in: 0, out: 0 } },
    daily: {},
    orders: [],
    presence: { seq: 0, wall: 0, log: [], tracks: [], seen: {}, played: {}, keepsakes: {}, notes: [], gifts: [], flowers: {} },
    online: [], netKeys: {}, trophies: [],
  };
  for (const d of FIELDS) {
    const growing = d.startState.startsWith('GROW');
    s.fields.push({
      id: s.nextId++, num: d.num, rect: { ...d.rect },
      owned: !!d.startOwned, price: fieldPrice(d), soil: d.soil,
      state: d.startState,
      crop: d.startOwned && growing ? 'wheat' : growing ? NPC_CROPS[Math.floor(rand(s) * NPC_CROPS.length)] : d.startState.startsWith('GRASS') ? 'grass' : null,
      // our starter wheat on F2 is nearly ripe: the first harvest comes within minutes (§9.7)
      growth: d.startOwned && growing ? 0.95 : d.startState === 'GROW2' ? 0.4 : d.startState === 'GROW3' ? 0.75 : 0,
      fertilised: false, ploughed: false, perfect: false, inSeason: false,
    });
  }
  addStartingMachines(s);
  initMarket(s);
  refillOrders(s);
  return s;
}

/** Old Rusty in front of the shed, the starter plough / seeder / trailer lined up in the yard, and the old combine. */
export function addStartingMachines(s: GameState) {
  const v = (model: string, kind: Vehicle['kind'], x: number, y: number, dx: number, dy: number, home = false): Vehicle => ({
    id: s.nextId++, model, kind, pos: { x, y }, dir: { x: dx, y: dy }, speed: 0, mode: 'parked', path: [], pathIdx: 0,
    lowered: false, parkedTick: 0, dirt: 0, boughtDay: 1, home: home ? { x, y, dx, dy } : undefined, tank: newTank(model),
  });
  s.vehicles.push(
    v('t_rusty', 'tractor', 500, 674, 1, 0),
    v('p_small', 'implement', 530, 684, 1, 0, true),
    v('s_small', 'implement', 530, 692, 1, 0, true),
    v('tr_small', 'trailer', 528, 702, 1, 0, true),
    v('h_starter', 'harvester', 568, 694, 1, 0),
  );
}

export const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'] as const;
export function seasonOf(day: number): number { return Math.floor(((day - 1) % 24) / 6); }
