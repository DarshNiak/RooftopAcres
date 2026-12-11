// Farm milestones (§1b, M5.9): the farm's history, not a ladder. Each one is a
// small "look what we did" moment with a few coins or a cosmetic title. None of
// them unlocks anything: money is the only gate.
import type { GameState } from '../sim/state';
import { legendDone } from '../sim/book';

/** Running totals the farm keeps (lifetime, never reset). */
export interface FarmStats {
  /** m² of finished field operations (any kind, any driver) */
  workedM2: number;
  tilled: number; sown: number; harvests: number;
  /** field jobs finished driving yourself, and how many of those were Perfect */
  handJobs: number; perfects: number;
  /** litres sold (Valley Freight, overflow and own deliveries) */
  soldL: number;
  /** trailer loads driven to the Mill / Co-op / town yourself, and orders filled */
  deliveries: number; orders: number;
  machinesBought: number; fieldsBought: number;
  /** coins of loan paid back */
  repaid: number;
  /** animals (M9): times the pens were collected, animals named */
  animalCare?: number; animalsNamed?: number;
  /** root crop harvests (potatoes, beet) and strawberry pickings (M12) */
  roots?: number; potatoes?: number; beets?: number; berries?: number;
  /** litres harvested per crop, lifetime (Farm Book, M12) */
  cropL?: Record<string, number>;
}
export function emptyStats(): FarmStats {
  return { workedM2: 0, tilled: 0, sown: 0, harvests: 0, handJobs: 0, perfects: 0, soldL: 0, deliveries: 0, orders: 0, machinesBought: 0, fieldsBought: 0, repaid: 0 };
}

export interface MilestoneDef {
  id: string; icon: string; name: string;
  /** shown in the farm history */
  text: string;
  /** reward: a few coins and/or a cosmetic farm title */
  coins: number; title?: string;
  done(s: GameState, st: FarmStats): boolean;
}

const ownedFields = (s: GameState) => s.fields.filter(f => f.owned).length;
const animalCount = (s: GameState) => (s.animals?.pens ?? []).reduce((n, p) => n + p.count, 0);
const ownedMachines = (s: GameState) => s.vehicles.filter(v => v.model !== 'npc_truck' && v.model !== 'h_contract').length;

export const MILESTONES: MilestoneDef[] = [
  { id: 'first_harvest', icon: '🌾', name: 'First harvest', text: 'Brought in our first crop', coins: 300, done: (_, t) => t.harvests >= 1 },
  { id: 'first_sale', icon: '🪙', name: 'First sale', text: 'Sold our first grain', coins: 150, done: (_, t) => t.soldL > 0 },
  { id: 'first_till', icon: '⛏️', name: 'First furrow', text: 'Ploughed or cultivated a field', coins: 150, done: (_, t) => t.tilled >= 1 },
  { id: 'first_sow', icon: '🌱', name: 'Seeds in', text: 'Sowed our first field', coins: 150, done: (_, t) => t.sown >= 1 },
  { id: 'first_hand', icon: '🎮', name: 'Hands on the wheel', text: 'Finished a field driving it ourselves', coins: 200, done: (_, t) => t.handJobs >= 1 },
  { id: 'first_perfect', icon: '✨', name: 'Straight rows', text: 'A Perfect field by hand', coins: 250, title: 'Straight-row farm', done: (_, t) => t.perfects >= 1 },
  { id: 'first_delivery', icon: '🛻', name: 'Own-drive delivery', text: 'Drove our first trailer load to a buyer', coins: 300, done: (_, t) => t.deliveries >= 1 },
  { id: 'first_order', icon: '📦', name: 'Order filled', text: 'Filled a customer’s order', coins: 200, done: (_, t) => t.orders >= 1 },
  { id: 'first_machine', icon: '🚜', name: 'New machine', text: 'Bought our first machine', coins: 0, done: (_, t) => t.machinesBought >= 1 },
  { id: 'first_field', icon: '🗺️', name: 'More land', text: 'Bought our first new field', coins: 0, done: (_, t) => t.fieldsBought >= 1 },
  { id: 'debt_free', icon: '🕊️', name: 'Debt-free', text: 'Paid the bank back in full', coins: 500, title: 'Debt-free farm', done: (s, t) => t.repaid > 0 && s.loan === 0 },
  { id: 'ha10', icon: '📐', name: '10 ha farmed', text: 'Worked 10 hectares of field', coins: 500, done: (_, t) => t.workedM2 >= 100_000 },
  { id: 'ha50', icon: '📐', name: '50 ha farmed', text: 'Worked 50 hectares of field', coins: 1500, title: 'Valley regulars', done: (_, t) => t.workedM2 >= 500_000 },
  { id: 'ha250', icon: '🏔️', name: '250 ha farmed', text: 'Worked 250 hectares of field', coins: 4000, title: 'Big-sky farm', done: (_, t) => t.workedM2 >= 2_500_000 },
  { id: 'l10k', icon: '🚚', name: '10 000 L sold', text: 'Sold 10 000 litres of crops', coins: 400, done: (_, t) => t.soldL >= 10_000 },
  { id: 'l100k', icon: '🚚', name: '100 000 L sold', text: 'Sold 100 000 litres of crops', coins: 1500, title: 'Grain merchants', done: (_, t) => t.soldL >= 100_000 },
  { id: 'l1m', icon: '🏆', name: 'A million litres', text: 'Sold 1 000 000 litres of crops', coins: 5000, title: 'Breadbasket of the valley', done: (_, t) => t.soldL >= 1_000_000 },
  { id: 'deliv10', icon: '🛣️', name: 'Road regulars', text: 'Drove 10 loads to buyers ourselves', coins: 800, title: 'Road haulers', done: (_, t) => t.deliveries >= 10 },
  { id: 'fields5', icon: '🗺️', name: 'Five fields', text: 'Own five fields', coins: 600, done: s => ownedFields(s) >= 5 },
  { id: 'fields10', icon: '🗺️', name: 'Ten fields', text: 'Own ten fields', coins: 2000, title: 'Landholders', done: s => ownedFields(s) >= 10 },
  { id: 'fleet8', icon: '🏚️', name: 'A full shed', text: 'Own eight machines', coins: 600, done: s => ownedMachines(s) >= 8 },
  // animals (M9): optional, so these only ever appear for farms that keep any
  { id: 'first_animals', icon: '🐔', name: 'Animals on the farm', text: 'Welcomed our first animals', coins: 300, done: s => animalCount(s) >= 1 },
  { id: 'first_name', icon: '✏️', name: 'A name of their own', text: 'Named an animal', coins: 100, done: (_, t) => (t.animalsNamed ?? 0) >= 1 },
  { id: 'animal_care10', icon: '🧺', name: 'Daily rounds', text: 'Collected from the pens ten times', coins: 400, done: (_, t) => (t.animalCare ?? 0) >= 10 },
  { id: 'all_pens', icon: '🐄', name: 'A full farmyard', text: 'Chickens, sheep, cows and pigs all live here', coins: 1500, title: 'Old MacDonald’s', done: s => (s.animals?.pens.filter(p => p.count > 0).length ?? 0) >= 4 },
  { id: 'animals50', icon: '🐑', name: 'Fifty animals', text: 'Fifty animals on the farm', coins: 1000, done: s => animalCount(s) >= 50 },
  // production (M10)
  { id: 'first_plant', icon: '🏭', name: 'Our own mill', text: 'Bought our first production building', coins: 500, done: s => (s.production?.plants.length ?? 0) >= 1 },
  { id: 'first_batch', icon: '📦', name: 'First batch', text: 'A building finished its first batch', coins: 300, done: s => (s.production?.plants ?? []).some(p => p.made >= 1) },
  { id: 'plants3', icon: '🏘️', name: 'Three buildings', text: 'Three production buildings running', coins: 2000, done: s => (s.production?.plants.length ?? 0) >= 3 },
  { id: 'plants6', icon: '🏙️', name: 'Valley industries', text: 'Every production building built', coins: 6000, title: 'Valley industries', done: s => (s.production?.plants.length ?? 0) >= 7 },
  { id: 'batches50', icon: '⚙️', name: 'Fifty batches', text: 'Our buildings finished fifty batches', coins: 1500, done: s => (s.production?.plants ?? []).reduce((n, p) => n + p.made, 0) >= 50 },
  // root crops (M12)
  { id: 'first_potatoes', icon: '🥔', name: 'Spuds!', text: 'Lifted our first potato harvest', coins: 400, done: (_, t) => (t.potatoes ?? 0) >= 1 },
  { id: 'first_beet', icon: '🍬', name: 'Sweet beet', text: 'Lifted our first sugar beet harvest', coins: 400, done: (_, t) => (t.beets ?? 0) >= 1 },
  { id: 'root_farmer', icon: '🧅', name: 'Root farmer', text: 'Ten root-crop harvests', coins: 2000, title: 'Root farmer', done: (_, t) => (t.potatoes ?? 0) + (t.beets ?? 0) >= 10 },
  { id: 'first_berries', icon: '🍓', name: 'Berry season', text: 'The pickers brought in our first strawberries', coins: 500, done: (_, t) => (t.berries ?? 0) >= 1 },
  { id: 'valley_legend', icon: '👑', name: 'Valley Legend', text: 'Every field, every building, fifty names, ten million coins and every page of the Farm Book', coins: 50000, title: 'Valley Legend', done: s => legendDone(s) },
  // hired hands (M11)
  { id: 'first_helper', icon: '🧑‍🌾', name: 'A hand to help', text: 'Hired our first worker', coins: 300, done: s => (s.crew?.hired ?? 0) >= 1 },
  { id: 'first_routine', icon: '🔁', name: 'Doing it on its own', text: 'A routine finished its first task', coins: 300, done: s => (s.crew?.done ?? 0) >= 1 },
  { id: 'crew3', icon: '👥', name: 'A proper crew', text: 'Three hands on the payroll', coins: 1500, done: s => (s.crew?.workers.length ?? 0) >= 3 },
  { id: 'routines25', icon: '⏱️', name: 'Runs itself', text: 'Our hands finished twenty-five tasks', coins: 1500, title: 'Hands-off farmer', done: s => (s.crew?.done ?? 0) >= 25 },
];
export const MILESTONE: Record<string, MilestoneDef> = Object.fromEntries(MILESTONES.map(m => [m.id, m]));
