// Goals (§1b, M5.9): the player may pin one thing to work toward — a machine, a
// field or a savings target. The game suggests a few sensible next goals from what
// the farm owns and grows, but never forces one and nothing is locked behind them.
import { MACHINES, type MachineDef, type ToolType } from '../data/machines';
import { emit } from './events';
import type { FarmerId, GameState } from './state';

export type Goal =
  | { kind: 'machine'; model: string }
  | { kind: 'field'; fieldId: number }
  | { kind: 'save'; amount: number };
export interface Suggestion { goal: Goal; why: string }

const ICON: Record<string, string> = { tractor: '🚜', harvester: '🌾', implement: '🛠️', trailer: '🛻' };

/** Name, icon and price of a goal (null if it no longer makes sense, e.g. the field is ours). */
export function goalInfo(s: GameState, g: Goal): { icon: string; name: string; cost: number } | null {
  if (g.kind === 'machine') {
    const d = MACHINES[g.model];
    return d && !d.npc && d.price > 0 ? { icon: ICON[d.kind] ?? '🛠️', name: d.name, cost: d.price } : null;
  }
  if (g.kind === 'field') {
    const f = s.fields.find(f => f.id === g.fieldId);
    return f && !f.owned ? { icon: '🗺️', name: `Field ${f.num}`, cost: f.price } : null;
  }
  return g.amount > 0 ? { icon: '🐷', name: `Save ${g.amount.toLocaleString('en').replace(/,/g, ' ')}`, cost: g.amount } : null;
}

/** Coins still to find for a goal (0 = we can afford it now). */
export function goalLeft(s: GameState, g: Goal): number {
  const i = goalInfo(s, g);
  return i ? Math.max(0, i.cost - Math.max(0, s.money)) : 0;
}

export function sameGoal(a: Goal | undefined, b: Goal | undefined): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  return a.kind === 'machine' ? a.model === (b as typeof a).model : a.kind === 'field' ? a.fieldId === (b as typeof a).fieldId : a.amount === (b as typeof a).amount;
}

/** setGoal command: pin a goal for this farmer, or clear it (goal = null). */
export function setGoal(s: GameState, by: FarmerId, goal: Goal | null): string | null {
  if (!s.goals) s.goals = {};
  if (!goal) { delete s.goals[by]; return null; }
  if (goal.kind === 'save' && (!Number.isInteger(goal.amount) || goal.amount < 1000 || goal.amount > 10_000_000)) return 'Pick a savings target';
  const info = goalInfo(s, goal);
  if (!info) return goal.kind === 'field' ? 'That field is already ours' : 'Can’t aim for that';
  s.goals[by] = goal.kind === 'machine' ? { kind: 'machine', model: goal.model } : goal.kind === 'field' ? { kind: 'field', fieldId: goal.fieldId } : { kind: 'save', amount: goal.amount };
  return null;
}

/** Something was bought: every farmer who had it pinned has reached their goal. */
export function goalBought(s: GameState, bought: Goal) {
  for (const [who, g] of Object.entries(s.goals ?? {})) {
    if (!sameGoal(g, bought)) continue;
    const name = goalInfo(s, g)?.name ?? (bought.kind === 'machine' ? MACHINES[bought.model].name : 'Field');
    delete s.goals[who];
    emit({ k: 'goal', by: who, done: true, name });
  }
}

const roundUp = (n: number, step: number) => Math.ceil(n / step) * step;

/**
 * Up to three sensible next goals for this farm — reacting to what it owns and how
 * big it is. Suggestions only: the player can pin anything from the shop or the map.
 */
export function suggestGoals(s: GameState, by: FarmerId, max = 3): Suggestion[] {
  const ours = s.vehicles.map(v => MACHINES[v.model]).filter(d => !d.npc);
  const shop = Object.values(MACHINES).filter(m => !m.npc && !m.gold && m.price > 0).sort((a, b) => a.price - b.price);
  const has = (p: (d: MachineDef) => boolean) => ours.some(p);
  const best = (tool: ToolType) => Math.max(0, ...ours.filter(d => d.tool === tool).map(d => d.width ?? 0));
  const ha = s.fields.filter(f => f.owned).reduce((n, f) => n + f.rect.w * f.rect.h, 0) / 10000;
  const nFields = s.fields.filter(f => f.owned).length;
  const hp = Math.max(0, ...ours.filter(d => d.kind === 'tractor').map(d => d.hp ?? 0));
  const out: Suggestion[] = [];
  const add = (goal: Goal | undefined, why: string) => {
    if (goal && goalInfo(s, goal) && !out.some(x => sameGoal(x.goal, goal)) && !sameGoal(goal, s.goals?.[by])) out.push({ goal, why });
  };
  const machine = (p: (d: MachineDef) => boolean): Goal | undefined => { const d = shop.find(p); return d && { kind: 'machine', model: d.id }; };

  const field = s.fields.filter(f => !f.owned).sort((a, b) => a.price - b.price)[0];
  const landGoal: Goal | undefined = field && { kind: 'field', fieldId: field.id };
  const busyLand = nFields >= 4 || ha >= 3; // plenty of land: the farm now wants machines more
  if (!has(d => d.kind === 'harvester')) add(machine(d => d.kind === 'harvester'), 'Harvest yourself — no 25% to Bill');
  if (!busyLand) add(landGoal, 'More land to farm');
  if (!has(d => d.tool === 'cultivator')) add(machine(d => d.tool === 'cultivator'), 'Faster than ploughing before sowing');
  if (ha >= 2 && best('seeder') < 6) add(machine(d => d.tool === 'seeder' && (d.width ?? 0) >= 6), 'Sow big fields in half the time');
  if (busyLand || hp < 100) add(machine(d => d.kind === 'tractor' && (d.hp ?? 0) > hp), 'More power for wider tools');
  if (!has(d => d.tool === 'spreader')) add(machine(d => d.tool === 'spreader'), 'Fertilised fields yield 30% more');
  if (busyLand) add(landGoal, 'More land to farm');
  if (ha >= 2 && !has(d => (d.capacity ?? 0) > 6000)) add(machine(d => d.kind === 'trailer' && (d.capacity ?? 0) > 6000), 'Bigger loads for delivery runs');
  add({ kind: 'save', amount: roundUp(Math.max(0, s.money) + 10000, 10000) }, 'A rainy-day fund');
  return out.slice(0, max);
}
