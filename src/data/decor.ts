// Decorations (M12, PRD §15): small things to buy for the yard. Each has a fixed spot, so the yard
// always looks tidy and every farmer sees the same thing. Never required.
export interface Decor { id: string; name: string; icon: string; cost: number; x: number; y: number; text: string }
export const DECOR: Decor[] = [
  { id: 'flowers', name: 'Flower bed', icon: '🌷', cost: 800, x: 552, y: 672, text: 'Tulips and daisies by the path' },
  { id: 'gnome', name: 'Garden gnome', icon: '🧙', cost: 600, x: 558, y: 674, text: 'Keeps an eye on the porch' },
  { id: 'bench', name: 'Bench', icon: '🪑', cost: 1_200, x: 584, y: 672, text: 'A wooden bench to watch the sunset' },
  { id: 'lanterns', name: 'Lantern posts', icon: '🏮', cost: 2_500, x: 563, y: 672, text: 'Two posts that glow warmly at night' },
  { id: 'flag', name: 'Flagpole', icon: '🚩', cost: 1_500, x: 590, y: 668, text: 'A tall flagpole with a green flag' },
  { id: 'birdhouse', name: 'Bird house', icon: '🐦', cost: 900, x: 552, y: 646, text: 'On a post behind the house' },
  { id: 'scarecrow', name: 'Scarecrow', icon: '🎃', cost: 2_000, x: 596, y: 664, text: 'Straw hat, patched coat' },
  { id: 'hay', name: 'Hay-bale stack', icon: '🌾', cost: 1_800, x: 596, y: 648, text: 'A little pyramid of bales' },
  { id: 'apple', name: 'Apple tree', icon: '🍎', cost: 3_000, x: 590, y: 643, text: 'Grows red apples all year' },
  { id: 'fountain', name: 'Fountain', icon: '⛲', cost: 12_000, x: 569, y: 677, text: 'A round stone fountain in the middle of the yard' },
  { id: 'statue', name: 'Golden statue', icon: '🏆', cost: 25_000, x: 598, y: 678, text: 'A golden tractor on a stone plinth' },
];
export const DECOR_BY_ID: Record<string, Decor> = Object.fromEntries(DECOR.map(d => [d.id, d]));
/** where the Valley Legend sign stands, by the gate (only once the Legend is done) */
export const LEGEND_SIGN = { x: 500, y: 694 };
