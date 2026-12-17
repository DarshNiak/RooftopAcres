import { DECOR } from './decor';
import { HOUSE_TIERS } from './house';
// The Farm Book (§15.4, M12): a long-term collection. Each entry is a small "we did that" stamp with a few coins;
// it records who earned it and on which day. Entries are checked whenever the farm's history is (see sim/book.ts).
// The Valley Legend (§15.5) is the endgame goal: all of the below, plus the checklist in LEGEND.
import { CROPS, type CropId } from './crops';
import { MACHINES } from './machines';
import { PLANTS, PLANT_IDS } from './production';
import { ANIMALS, ANIMAL_IDS } from './animals';
import type { FarmStats } from './milestones';
import type { GameState } from '../sim/state';

export interface BookEntry {
  id: string; page: PageId; icon: string; name: string; text: string; coins: number;
  done: (s: GameState, t: FarmStats) => boolean;
}
export type PageId = 'crops' | 'animals' | 'machines' | 'products' | 'land' | 'friends' | 'seasons' | 'wealth';
export const PAGES: { id: PageId; icon: string; name: string }[] = [
  { id: 'crops', icon: '🌾', name: 'Crops' }, { id: 'animals', icon: '🐾', name: 'Animals' }, { id: 'machines', icon: '🚜', name: 'Machines' },
  { id: 'products', icon: '🏭', name: 'Products' }, { id: 'land', icon: '🗺️', name: 'Land' }, { id: 'friends', icon: '🤝', name: 'Friends' },
  { id: 'seasons', icon: '🍂', name: 'Seasons' }, { id: 'wealth', icon: '🪙', name: 'Wealth' },
];

const litres = (t: FarmStats, c: string) => t.cropL?.[c] ?? 0;
const animals = (s: GameState) => (s.animals?.pens ?? []).reduce((n, p) => n + p.count, 0);
const fieldsOwned = (s: GameState) => s.fields.filter(f => f.owned).length;
const earned = (s: GameState) => s.finance?.life.in ?? 0;

const entries: BookEntry[] = [];
const add = (e: BookEntry) => entries.push(e);

// crops: first harvest, 10 000 L and 100 000 L of each
for (const c of Object.values(CROPS)) {
  if (c.id === 'grass') continue;
  const id = c.id as CropId;
  add({ id: `crop_${id}_1`, page: 'crops', icon: '🌱', name: `First ${c.name.toLowerCase()}`, text: `Harvested our first ${c.name.toLowerCase()}`, coins: 50, done: (_, t) => litres(t, id) >= 1 });
  add({ id: `crop_${id}_10k`, page: 'crops', icon: '🌾', name: `${c.name} 10 000 L`, text: `10 000 L of ${c.name.toLowerCase()} harvested`, coins: 150, done: (_, t) => litres(t, id) >= 10_000 });
  add({ id: `crop_${id}_100k`, page: 'crops', icon: '🏅', name: `${c.name} 100 000 L`, text: `100 000 L of ${c.name.toLowerCase()} harvested`, coins: 500, done: (_, t) => litres(t, id) >= 100_000 });
}
// animals
add({ id: 'animals_1', page: 'animals', icon: '🐔', name: 'First animals', text: 'Welcomed our first animals', coins: 50, done: s => animals(s) >= 1 });
add({ id: 'animals_10', page: 'animals', icon: '🐑', name: 'Ten animals', text: 'Ten animals on the farm', coins: 150, done: s => animals(s) >= 10 });
add({ id: 'animals_50', page: 'animals', icon: '🐄', name: 'Fifty animals', text: 'Fifty animals on the farm', coins: 500, done: s => animals(s) >= 50 });
add({ id: 'animals_named', page: 'animals', icon: '✏️', name: 'A name of their own', text: 'Named an animal', coins: 50, done: s => (s.animals?.named ?? 0) >= 1 });
for (const a of ANIMAL_IDS) add({ id: `pen_${a}`, page: 'animals', icon: ANIMALS[a].icon, name: ANIMALS[a].penName, text: `Built the ${ANIMALS[a].penName.toLowerCase()}`, coins: 100, done: s => !!s.animals?.pens.some(p => p.animal === a) });
// machines: own each one that is for sale to everyone (co-op gold and the contractors are not in the book)
for (const m of Object.values(MACHINES)) {
  if (m.npc || m.gold || m.price <= 0) continue;
  add({ id: `mach_${m.id}`, page: 'machines', icon: m.kind === 'tractor' ? '🚜' : m.kind === 'harvester' ? '🌾' : m.kind === 'trailer' || m.kind === 'pickup' ? '🛻' : '🛠️', name: m.name, text: `Owned the ${m.name}`, coins: 100, done: s => s.vehicles.some(v => v.model === m.id) });
}
// products: first batch at each plant
for (const id of PLANT_IDS) add({ id: `made_${id}`, page: 'products', icon: PLANTS[id].icon, name: `${PLANTS[id].name} at work`, text: `The ${PLANTS[id].name.toLowerCase()} finished its first batch`, coins: 150, done: s => (s.production?.plants.find(p => p.id === id)?.made ?? 0) >= 1 });
add({ id: 'made_sold', page: 'products', icon: '🪙', name: 'Selling our own goods', text: 'Sold goods our own plants made', coins: 150, done: s => (s.production?.sold ?? 0) > 0 || (s.production?.plants ?? []).some(p => p.auto && p.made > 0) });
add({ id: 'made_shop', page: 'products', icon: '🏪', name: 'Farm Shop', text: 'Opened the Farm Shop by the yard gate', coins: 200, done: s => !!s.production?.shop });
for (const [i, t] of HOUSE_TIERS.entries()) add({ id: `house_${i + 1}`, page: 'land', icon: t.icon, name: t.name, text: `Grew the farmhouse into a ${t.name}`, coins: 300 * (i + 1), done: s => (s.house ?? 0) > i });
add({ id: 'decor_1', page: 'land', icon: '🌷', name: 'A touch of colour', text: 'Bought the first yard decoration', coins: 100, done: s => (s.decor?.length ?? 0) >= 1 });
add({ id: 'decor_all', page: 'land', icon: '⛲', name: 'The prettiest yard', text: 'Every decoration in the yard', coins: 1500, done: s => (s.decor?.length ?? 0) >= DECOR.length });
// land
for (const pc of [25, 50, 75, 100]) add({ id: `land_${pc}`, page: 'land', icon: '🗺️', name: `${pc}% of the valley`, text: `Own ${pc}% of the valley’s fields`, coins: pc * 10, done: s => fieldsOwned(s) * 100 >= s.fields.length * pc });
// friends
add({ id: 'friends_2', page: 'friends', icon: '👥', name: 'Better together', text: 'Two or more farmers on the farm', coins: 100, done: s => s.members.length >= 2 });
add({ id: 'friends_trophy', page: 'friends', icon: '🏆', name: 'Team trophy', text: 'Won a team job together', coins: 200, done: s => (s.trophies?.length ?? 0) >= 1 });
add({ id: 'friends_trophy5', page: 'friends', icon: '🏆', name: 'Trophy shelf', text: 'Won five team jobs', coins: 600, done: s => (s.trophies?.length ?? 0) >= 5 });
add({ id: 'friends_crew', page: 'friends', icon: '🧑‍🌾', name: 'Hired help', text: 'Hired our first hand', coins: 100, done: s => (s.crew?.hired ?? 0) >= 1 });
// seasons: a day is a quarter of a season ×… 6 days a season, 24 a year
add({ id: 'season_summer', page: 'seasons', icon: '☀️', name: 'First summer', text: 'Farmed into summer', coins: 100, done: s => s.clock.day >= 7 });
add({ id: 'season_autumn', page: 'seasons', icon: '🍂', name: 'First autumn', text: 'Farmed into autumn', coins: 100, done: s => s.clock.day >= 13 });
add({ id: 'season_winter', page: 'seasons', icon: '❄️', name: 'First winter', text: 'Farmed into winter', coins: 100, done: s => s.clock.day >= 19 });
add({ id: 'season_year', page: 'seasons', icon: '🎂', name: 'A full year', text: 'Farmed through a whole year', coins: 400, done: s => s.clock.day >= 25 });
// wealth
for (const [n, label, coins] of [[100_000, '100 000', 200], [1_000_000, 'a million', 1000], [10_000_000, 'ten million', 5000]] as const)
  add({ id: `earn_${n}`, page: 'wealth', icon: '🪙', name: `Earned ${label}`, text: `Earned ${label} coins over the farm’s life`, coins, done: s => earned(s) >= n });

export const BOOK: BookEntry[] = entries;
export const BOOK_BY_ID: Record<string, BookEntry> = Object.fromEntries(entries.map(e => [e.id, e]));

// ------------------------------------------------------------------ Valley Legend (§15.5)
export interface LegendItem { id: string; icon: string; text: string; have: (s: GameState, done: number) => number; need: (s: GameState) => number }
export const LEGEND: LegendItem[] = [
  { id: 'fields', icon: '🗺️', text: 'Own every field in the valley', have: s => fieldsOwned(s), need: s => s.fields.length },
  { id: 'plants', icon: '🏭', text: 'Every production building built and upgraded', have: s => (s.production?.plants ?? []).filter(p => p.level >= 2).length, need: () => PLANT_IDS.length },
  { id: 'named', icon: '✏️', text: 'Fifty animals with names', have: s => s.animals?.named ?? 0, need: () => 50 },
  { id: 'earned', icon: '🪙', text: 'Earn ten million coins', have: s => earned(s), need: () => 10_000_000 },
  { id: 'book', icon: '📖', text: 'Every page of the Farm Book', have: (_, d) => d, need: () => BOOK.length },
];
