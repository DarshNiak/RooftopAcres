// GameState (§27). M0 holds the parts the map needs; later milestones extend it
// (each data-shape change bumps FORMAT_VERSION and adds a migration, §19.5).
import { FIELDS, MAP_SEED, fieldPrice, type Rect } from '../data/map';
import type { CropId } from '../data/crops';
import { rand } from './rng';

export const FORMAT_VERSION = 1;

export type Id = number;
export type FarmerId = string;
export type FieldStateName = 'STUBBLE' | 'CULTIVATED' | 'PLOUGHED' | 'SOWN' | 'GROW1' | 'GROW2' | 'GROW3' | 'READY' | 'GRASS_SHORT' | 'GRASS_MID' | 'GRASS_READY';

export interface Field {
  id: Id; num: number; rect: Rect;
  owned: boolean; price: number; soil: number; unlockLevel: number;
  state: FieldStateName; crop: CropId | null; growth: number;
  fertilised: boolean; ploughed: boolean; perfect: boolean;
  sownBy?: FarmerId; sownDay?: number; lastWorkedBy?: FarmerId; inSeason: boolean;
}

export type Difficulty = 'relaxed' | 'standard' | 'tough';

export interface GameState {
  formatVersion: number;
  farmId: string;
  name: string;
  /** Username (lower-case) of the farmer who created this career. */
  owner: FarmerId;
  /** Other usernames allowed to open / join this career (owner excluded). */
  members: FarmerId[];
  flag: { colour: string; emblem: number };
  settings: { difficulty: Difficulty; wallet: 'shared' | 'separate'; openJoin: boolean; timeSpeed: 1 | 2 | 3 };
  tick: number;
  clock: { day: number; minute: number };
  rng: number;
  nextId: Id;
  money: number;
  loan: number;
  fields: Field[];
  progression: { xp: number; level: number };
}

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
    progression: { xp: 0, level: 1 },
  };
  for (const d of FIELDS) {
    const growing = d.startState.startsWith('GROW');
    s.fields.push({
      id: s.nextId++, num: d.num, rect: { ...d.rect },
      owned: !!d.startOwned, price: fieldPrice(d), soil: d.soil, unlockLevel: d.unlockLevel,
      state: d.startState,
      crop: growing ? NPC_CROPS[Math.floor(rand(s) * NPC_CROPS.length)] : d.startState.startsWith('GRASS') ? 'grass' : null,
      growth: d.startState === 'GROW2' ? 0.4 : d.startState === 'GROW3' ? 0.75 : 0,
      fertilised: false, ploughed: false, perfect: false, inSeason: false,
    });
  }
  return s;
}

export const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'] as const;
export function seasonOf(day: number): number { return Math.floor(((day - 1) % 24) / 6); }
