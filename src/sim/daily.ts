// Daily hooks (§1a.5): 3 short daily tasks per farmer (mostly driving), a daily
// chest when all three are done, a gentle login streak with one grace day, and a
// weekly market event. The client sends today's local date / week number with a
// `newDay` command; everything else is deterministic sim state.
import { GOODS, type GoodId } from '../data/goods';
import { MACHINES } from '../data/machines';
import { book } from './economy';
import { emit } from './events';
import { addXp, repMul } from './progression';
import { rand } from './rng';
import type { FarmerId, GameState } from './state';

export type TaskKind = 'handTill' | 'handSow' | 'handHarvest' | 'perfect' | 'driveM' | 'sellL' | 'earn' | 'deliver' | 'animals';
export interface DailyTask { kind: TaskKind; need: number; have: number; coins: number; xp: number; done: boolean }
export interface Daily {
  /** local day number (days since 1970 in the player's time zone) these tasks are for */
  date: number;
  tasks: DailyTask[];
  chest: 'locked' | 'ready' | 'claimed';
  /** consecutive days played; `grace` = the free missed day has been used */
  streak: number; grace: boolean;
}
export interface MarketEvent { week: number; good: GoodId; mul: number; title: string }

export const TASK_TEXT: Record<TaskKind, (n: number) => string> = {
  handTill: () => '🎮 Plough or cultivate a field by hand',
  handSow: () => '🎮 Sow a field by hand',
  handHarvest: () => '🎮 Harvest a field by hand',
  perfect: () => '✨ Get a Perfect by hand',
  animals: () => '🐾 Look after the animals: collect from a pen',
  deliver: () => '🛻 Drive a trailer load to the Mill, Co-op or town',
  driveM: n => `🚜 Drive ${(n / 1000).toFixed(n % 1000 ? 1 : 0)} km yourself`,
  sellL: n => `🚚 Sell ${n.toLocaleString('en').replace(/,/g, ' ')} L of crops`,
  earn: n => `🪙 Earn ${n.toLocaleString('en').replace(/,/g, ' ')} coins`,
};

const EVENTS: { good: GoodId; title: string }[] = [
  { good: 'wheat', title: 'Bakery week' }, { good: 'barley', title: 'Brewers’ week' }, { good: 'oats', title: 'Porridge week' },
  { good: 'wheat', title: 'Harvest fair' }, { good: 'barley', title: 'Feed-mill week' }, { good: 'canola', title: 'Oil-press week' },
];

function strHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** How big the farm is, as a reward/amount scale: 1 + owned ha / 2, at most 4 (§1b — size, not level). */
export function farmSize(s: GameState): number {
  const m2 = s.fields.reduce((n, f) => n + (f.owned ? f.rect.w * f.rect.h : 0), 0);
  return Math.min(4, 1 + m2 / 20000);
}

/** Today's tasks follow what the farm owns and grows (§1b): no tool, no task for it. */
function makeTasks(s: GameState, by: FarmerId, date: number): DailyTask[] {
  const r = { rng: (strHash(by) ^ Math.imul(date, 2654435761)) >>> 0 };
  const size = farmSize(s), mul = repMul(s);
  const tools = new Set(s.vehicles.filter(v => !MACHINES[v.model].npc).map(v => MACHINES[v.model].tool ?? v.kind));
  const drive: TaskKind[] = ['driveM', 'perfect'];
  if (tools.has('plough') || tools.has('cultivator')) drive.push('handTill');
  if (tools.has('seeder')) drive.push('handSow');
  if (tools.has('harvester')) drive.push('handHarvest');
  if (tools.has('trailer') || tools.has('pickup')) drive.push('deliver');
  const crops = s.fields.some(f => f.owned && f.crop && f.crop !== 'grass') || Object.values(s.storage).some(n => (n ?? 0) > 0);
  const other: TaskKind[] = crops ? ['sellL', 'earn'] : ['earn'];
  if (s.animals?.pens.some(p => p.count > 0)) other.push('animals');
  const pick = (list: TaskKind[]) => list.splice(Math.floor(rand(r) * list.length), 1)[0];
  const kinds = [pick(drive), drive.length ? pick(drive) : pick(other), rand(r) < 0.5 && drive.length ? pick(drive) : pick(other)];
  const round = (n: number, step: number) => Math.max(step, Math.round(n / step) * step);
  return kinds.map(kind => {
    const need = kind === 'driveM' ? 1500 + Math.floor(rand(r) * 4) * 500
      : kind === 'sellL' ? round((3 + Math.floor(rand(r) * 3)) * 1000 * size, 500)
      : kind === 'earn' ? round((2 + Math.floor(rand(r) * 3)) * 1000 * size, 500) : 1;
    const coins = Math.round((150 + 100 * size + Math.floor(rand(r) * 4) * 25) * mul / 5) * 5;
    return { kind, need, have: 0, coins, xp: Math.round(15 + 10 * size), done: false };
  });
}

/** newDay command: today's tasks for this farmer, the streak, and the week's market event. */
export function newDay(s: GameState, by: FarmerId, date: number, week: number): string | null {
  if (!Number.isInteger(date) || !Number.isInteger(week)) return 'Bad date';
  if (!s.event || s.event.week !== week) {
    const r = { rng: Math.imul(week, 2246822519) >>> 0 };
    const e = EVENTS[Math.floor(rand(r) * EVENTS.length)];
    s.event = { week, good: e.good, mul: 1.25 + Math.floor(rand(r) * 3) * 0.05, title: e.title };
  }
  if (!s.daily) s.daily = {};
  const d = s.daily[by];
  if (d && d.date >= date) return null;
  let streak = 1, grace = false;
  if (d) {
    const gap = date - d.date;
    if (gap === 1) { streak = d.streak + 1; grace = d.grace; }
    else if (gap === 2 && !d.grace) { streak = d.streak + 1; grace = true; } // one missed day is forgiven
    if (streak % 7 === 0) grace = false; // a fresh grace day every week of streak
  }
  s.daily[by] = { date, tasks: makeTasks(s, by, date), chest: 'locked', streak, grace };
  emit({ k: 'daily', by, streak });
  return null;
}

/** Called by the sim when something counting toward daily tasks happens. */
export function dailyProgress(s: GameState, by: FarmerId | undefined, kind: TaskKind, amount = 1) {
  const d = by ? s.daily?.[by] : undefined;
  if (!d) return;
  for (const t of d.tasks) {
    if (t.done || t.kind !== kind) continue;
    t.have = Math.min(t.need, t.have + amount);
    if (t.have >= t.need) {
      t.done = true;
      s.money += t.coins;
      book(s, 'daily', t.coins);
      addXp(s, t.xp);
      emit({ k: 'taskDone', by: by!, kind, coins: t.coins, xp: t.xp });
      if (d.tasks.every(x => x.done) && d.chest === 'locked') { d.chest = 'ready'; emit({ k: 'chestReady', by: by! }); }
    }
  }
}

/** Daily chest: coins + reputation, scaled by farm size and reputation, a little more for every streak day (up to a week). */
export function chestReward(s: GameState, streak: number): { coins: number; xp: number } {
  const size = farmSize(s);
  const mul = 1 + Math.min(7, streak) * 0.1;
  return { coins: Math.round((400 + 250 * size) * mul * repMul(s) / 10) * 10, xp: Math.round((40 + 20 * size) * mul) };
}

export function claimChest(s: GameState, by: FarmerId): string | null {
  const d = s.daily?.[by];
  if (!d || d.chest !== 'ready') return d?.chest === 'claimed' ? 'Already opened today — a new chest tomorrow!' : 'Finish today’s 3 tasks first';
  const r = chestReward(s, d.streak);
  d.chest = 'claimed';
  s.money += r.coins;
  book(s, 'daily', r.coins);
  addXp(s, r.xp);
  emit({ k: 'chest', by, coins: r.coins, xp: r.xp, streak: d.streak });
  return null;
}

/** Price multiplier from this week's market event. */
export function eventMul(s: GameState, g: GoodId): number {
  return s.event && s.event.good === g && GOODS[g] ? s.event.mul : 1;
}
