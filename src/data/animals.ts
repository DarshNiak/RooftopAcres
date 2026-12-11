// Animals (§11, M9): four kinds, each with its own pen on one of the fenced pastures next to the
// farmyard. Simple and kind: animals never die or get ill — an unfed animal just produces nothing.
// Until hay and silage exist (grass baling is a later step) every animal eats silo grain.
import type { Rect } from './map';
import { PASTURES } from './map';

export type AnimalId = 'chicken' | 'sheep' | 'cow' | 'pig';
export type ProductId = 'egg' | 'wool' | 'milk' | 'pork';

export interface AnimalDef {
  id: AnimalId; name: string; plural: string; icon: string; penName: string;
  /** which fenced pasture (map.ts PASTURES) the pen stands on */
  pasture: string;
  penCost: number;
  /** animals the pen holds at upgrade tier 0, 1, 2 and what each upgrade costs */
  caps: [number, number, number]; upgrade: [number, number];
  price: number;
  /** litres of silo grain eaten per animal per day */
  eats: number;
  product: ProductId;
  /** product made per animal per day at full happiness-neutral output */
  perDay: number;
  sound: string;
}
export interface ProductDef { id: ProductId; name: string; icon: string; unit: string; price: number }

export const ANIMALS: Record<AnimalId, AnimalDef> = {
  chicken: { id: 'chicken', name: 'Chicken', plural: 'Chickens', icon: '🐔', penName: 'Chicken coop', pasture: 'P1', penCost: 9000, caps: [20, 50, 100], upgrade: [4000, 9000], price: 60, eats: 0.5, product: 'egg', perDay: 1, sound: 'bok' },
  sheep: { id: 'sheep', name: 'Sheep', plural: 'Sheep', icon: '🐑', penName: 'Sheep pasture', pasture: 'P2', penCost: 14000, caps: [10, 25, 50], upgrade: [6000, 14000], price: 400, eats: 2, product: 'wool', perDay: 2, sound: 'baa' },
  cow: { id: 'cow', name: 'Cow', plural: 'Cows', icon: '🐄', penName: 'Cow barn', pasture: 'P3', penCost: 38000, caps: [10, 25, 50], upgrade: [15000, 38000], price: 1200, eats: 8, product: 'milk', perDay: 25, sound: 'moo' },
  pig: { id: 'pig', name: 'Pig', plural: 'Pigs', icon: '🐖', penName: 'Pig sty', pasture: 'P4', penCost: 30000, caps: [10, 30, 60], upgrade: [12000, 30000], price: 300, eats: 4, product: 'pork', perDay: 1 / 6, sound: 'oink' },
};
export const ANIMAL_IDS = Object.keys(ANIMALS) as AnimalId[];

export const PRODUCTS: Record<ProductId, ProductDef> = {
  egg: { id: 'egg', name: 'Eggs', icon: '🥚', unit: 'pcs', price: 4 },
  wool: { id: 'wool', name: 'Wool', icon: '🧶', unit: 'kg', price: 12 },
  milk: { id: 'milk', name: 'Milk', icon: '🥛', unit: 'L', price: 1.8 },
  pork: { id: 'pork', name: 'Pork', icon: '🥩', unit: 'pig', price: 180 },
};

export const penRect = (a: AnimalId): Rect => PASTURES.find(p => p.id === ANIMALS[a].pasture)!.rect;

/** How many named / petted / drawn animals a pen shows individually. */
export const VISIBLE = 12;
/** Food in the trough lasts at most this many days; the basket holds this many days of product. */
export const TROUGH_DAYS = 4, BASKET_DAYS = 3;
/** Silo grains animals will eat, in the order they are taken. */
export const FEED_GRAINS = ['wheat', 'barley', 'oats', 'corn'] as const;
