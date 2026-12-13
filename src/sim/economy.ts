import { HOUSE_BANK_SHARE, houseSpent } from '../data/house';
// Economy (§9, M5): the shop, buying land, loans, daily upkeep, seasonal interest
// and a small finance ledger. Integer coins; no bankruptcy (P6): money can go
// negative after upkeep/interest, which only blocks spending.
import { GOLD_TROPHIES, goldUnlocked } from './team';
import { MACHINES, newTank } from '../data/machines';
import { emit } from './events';
import { byId, detach } from './vehicles';
import { pausedManual } from './jobs';
import { goalBought } from './goals';
import { noteStat } from './milestones';
import { plantUpkeep } from './production';
import { crewWages } from './workers';
import type { FarmerId, GameState, Vehicle } from './state';

export type Cat = 'crew' | 'plants' | 'animals' | 'sales' | 'deliveries' | 'daily' | 'work' | 'upkeep' | 'interest' | 'machines' | 'land' | 'drivers' | 'milestones' | 'goals' | 'team' | 'house' | 'decor';
export const CAT_NAME: Record<Cat, string> = {
  crew: 'Hired hands', plants: 'Production', animals: 'Animals', sales: 'Selling', deliveries: 'Deliveries & orders', daily: 'Daily tasks', work: 'Seed & fuel', upkeep: 'Upkeep',
  interest: 'Loan interest', machines: 'Machines', land: 'Land', drivers: 'Hired drivers', milestones: 'Milestones', goals: 'Weekly farm goal', house: 'Farmhouse', decor: 'Decorations', team: 'Team jobs',
};
export interface DayBook { day: number; cats: Partial<Record<Cat, number>> }
export const BOOK_DAYS = 24;

/** Record money in (+) or out (−) under a category for today. Does not change money. */
export function book(s: GameState, cat: Cat, amount: number) {
  if (!amount) return;
  if (!s.finance) s.finance = { days: [], life: { in: 0, out: 0 } };
  const f = s.finance;
  let d = f.days[f.days.length - 1];
  if (!d || d.day !== s.clock.day) {
    d = { day: s.clock.day, cats: {} };
    f.days.push(d);
    while (f.days.length > BOOK_DAYS) f.days.shift();
  }
  d.cats[cat] = (d.cats[cat] ?? 0) + amount;
  if (amount > 0) f.life.in += amount; else f.life.out -= amount;
}

/** Spend coins (blocked when we can't afford it). */
export function spend(s: GameState, cat: Cat, amount: number): string | null {
  if (s.money < 0) return 'We’re in the red — sell something first';
  if (s.money < amount) return `Needs ${amount} coins`;
  s.money -= amount;
  book(s, cat, -amount);
  return null;
}

// ------------------------------------------------------------------ loans (§9.4)
export const LOAN_STEP = 5000;
/** The bank never lends less than this (a start-up line for a tiny farm). */
export const LOAN_FLOOR = 30000;
/** What the farm owns, at what the bank thinks it is worth: land at its price, machines at resale. */
export function farmValue(s: GameState): { land: number; machines: number; house: number } {
  let land = 0, machines = 0;
  const house = Math.round(houseSpent(s.house ?? 0) * HOUSE_BANK_SHARE);
  for (const f of s.fields) if (f.owned) land += f.price;
  for (const v of s.vehicles) if (!MACHINES[v.model].npc) machines += resale(v.model);
  return { land, machines, house };
}
/** Money earned (sales, deliveries, daily tasks, milestones) over the last `days` game days. */
export function recentIncome(s: GameState, days = 6): number {
  let n = 0;
  for (const d of s.finance?.days ?? []) {
    if (d.day <= s.clock.day - days) continue;
    for (const c of ['sales', 'deliveries', 'daily', 'milestones'] as Cat[]) n += Math.max(0, d.cats[c] ?? 0);
  }
  return n;
}
/**
 * Loan limit (§9.4, reworked in M5.9 §1b): ¾ of what the farm is worth plus twice the
 * last six days' income, in steps of 5 000, never below LOAN_FLOOR. No level involved:
 * a farm that owns more and earns more can borrow more.
 */
export function maxLoan(s: GameState): number {
  const v = farmValue(s);
  const raw = 0.75 * (v.land + v.machines + v.house) + 2 * recentIncome(s);
  return Math.max(LOAN_FLOOR, Math.floor(raw / LOAN_STEP) * LOAN_STEP);
}

export function loan(s: GameState, by: FarmerId, amount: number): string | null {
  const a = Math.round(amount / LOAN_STEP) * LOAN_STEP;
  if (!a) return 'Borrow or repay in steps of 5 000';
  if (a > 0) {
    if (s.loan + a > maxLoan(s)) return `The bank lends up to ${maxLoan(s).toLocaleString('en').replace(/,/g, ' ')} against this farm`;
    s.loan += a; s.money += a;
  } else {
    if (-a > s.loan) return 'That’s more than we owe';
    if (s.money < -a) return 'Not enough coins to repay that';
    s.loan += a; s.money += a;
    noteStat(s, by, 'repaid', -a);
  }
  return null;
}

// ------------------------------------------------------------------ daily upkeep (§9.5)
/** Upkeep per game day: machines + fields (0.002 × area). */
export function dailyUpkeep(s: GameState): { machines: number; fields: number; plants: number; crew: number } {
  let machines = 0, fields = 0;
  for (const v of s.vehicles) { const d = MACHINES[v.model]; if (!d.npc) machines += d.upkeep; }
  for (const f of s.fields) if (f.owned) fields += f.rect.w * f.rect.h * 0.002;
  return { machines: Math.round(machines), fields: Math.round(fields), plants: plantUpkeep(s), crew: crewWages(s) };
}
/** Interest charged at each season start: 2% of the loan (§9.4; doubled in M5.9 so a bad buy on credit stings a little). */
export function seasonInterest(s: GameState): number { return Math.round(s.loan * 0.02); }

/** 06:00 every game day: upkeep; on the first day of a season also interest.
 *  `upkeepShare` < 1 while nobody plays (offline catch-up charges half, §9.5). */
export function morningBills(s: GameState, upkeepShare = 1) {
  const u = dailyUpkeep(s);
  const total = Math.round((u.machines + u.fields + u.plants) * upkeepShare), wages = Math.round(u.crew * upkeepShare);
  s.money -= total + wages;
  book(s, 'upkeep', -total);
  if (wages) { book(s, 'crew', -wages); if (s.crew) s.crew.paid += wages; }
  let interest = 0;
  if (s.clock.day > 1 && (s.clock.day - 1) % 6 === 0) {
    interest = seasonInterest(s);
    s.money -= interest;
    book(s, 'interest', -interest);
  }
  emit({ k: 'bills', upkeep: total + wages, interest });
}

// ------------------------------------------------------------------ land (§4.2)
export function buyField(s: GameState, by: FarmerId, fieldId: number): string | null {
  const f = s.fields.find(f => f.id === fieldId);
  if (!f) return 'No such field';
  if (f.owned) return 'We already own it';
  const err = spend(s, 'land', f.price);
  if (err) return err;
  f.owned = true;
  f.lastWorkedBy = by;
  emit({ k: 'bought', what: 'field', id: f.id, by });
  goalBought(s, { kind: 'field', fieldId: f.id });
  noteStat(s, by, 'fieldsBought');
  return null;
}

// ------------------------------------------------------------------ machines (§6)
/** Free parking spots in the farmyard for new machines, in order. */
const SPOTS: { x: number; y: number }[] = (() => {
  const out: { x: number; y: number }[] = [];
  for (const y of [684, 693, 702]) for (const x of [546, 560, 574, 588]) out.push({ x, y });
  for (const y of [752, 762, 772, 782]) for (const x of [542, 556, 570, 584]) out.push({ x, y });
  for (const y of [740, 750, 760, 770, 780]) out.push({ x: 488, y });
  return out;
})();
export function freeSpot(s: GameState, need: number): { x: number; y: number } {
  for (const p of SPOTS) {
    if (s.vehicles.every(v => { const dx = v.pos.x - p.x, dy = v.pos.y - p.y; return dx * dx + dy * dy > need * need; })) return p;
  }
  return { x: 520, y: 700 };
}

export function buyMachine(s: GameState, by: FarmerId, model: string): string | null {
  const d = MACHINES[model];
  if (!d || d.npc || d.price <= 0) return 'Not for sale';
  if (d.gold && !goldUnlocked(s)) return `Co-op Gold machines come after ${GOLD_TROPHIES} team-job trophies`;
  const err = spend(s, 'machines', d.price);
  if (err) return err;
  const p = freeSpot(s, Math.max(5, d.length * 0.9 + 1.5));
  const v: Vehicle = {
    id: s.nextId++, model, kind: d.kind, pos: { ...p }, dir: { x: 1, y: 0 }, speed: 0, mode: 'parked', path: [], pathIdx: 0,
    lowered: false, parkedTick: s.tick, dirt: 0, boughtBy: by, boughtDay: s.clock.day,
    home: d.kind === 'implement' || d.kind === 'trailer' ? { x: p.x, y: p.y, dx: 1, dy: 0 } : undefined,
  };
  const tank = newTank(model);
  if (tank) v.tank = tank;
  s.vehicles.push(v);
  emit({ k: 'bought', what: 'machine', id: v.id, by });
  goalBought(s, { kind: 'machine', model });
  noteStat(s, by, 'machinesBought');
  return null;
}

/** What the dealer pays back: half the price (starter machines keep a floor). */
export function resale(model: string): number {
  const d = MACHINES[model];
  return Math.max(d.sellFloor ?? 0, Math.round(d.price * 0.5));
}

export function sellMachine(s: GameState, by: FarmerId, id: number): string | null {
  const v = byId(s, id);
  if (!v) return 'No such machine';
  const d = MACHINES[v.model];
  if (d.npc) return 'Not ours';
  if (v.drive) return 'Someone is driving it';
  if (v.errand) return 'It’s fetching a tool';
  if (s.jobs.some(j => (j.tractor === id || j.implement === id) && !pausedManual(s, j))) return 'It’s busy with a job';
  if (v.tank && v.tank.litres > 0) return 'Empty its tank first';
  if (v.attachedTo !== undefined) { const t = byId(s, v.attachedTo); if (t) detach(s, t); }
  if (v.implement !== undefined) detach(s, v);
  for (const j of s.jobs.slice()) if (j.tractor === id || j.implement === id) s.jobs.splice(s.jobs.indexOf(j), 1);
  const coins = resale(v.model);
  s.vehicles.splice(s.vehicles.indexOf(v), 1);
  s.money += coins;
  book(s, 'machines', coins);
  emit({ k: 'soldMachine', model: v.model, coins, by });
  return null;
}
