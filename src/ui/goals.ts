// The "next goal" pill (§1b, M5.9). For the first ~10 minutes it walks a new farm
// through a few starter steps; after that the player is free: it shows the goal
// they pinned (if any) and how far off it is, or offers to pick one.
import { MACHINES } from '../data/machines';
import type { FarmStats } from '../data/milestones';
import { stats } from '../sim/milestones';
import { goalInfo, goalLeft, type Goal } from '../sim/goals';
import type { GameState } from '../sim/state';
import { fmt } from '../render/world';

/** Starter guide length: 6 000 ticks = 10 real minutes of play (TICK_MS = 100). */
export const STARTER_TICKS = 6000;

export type PillAct = { k: 'field'; num: number } | { k: 'market' } | { k: 'goals' } | { k: 'shop'; tab: string } | { k: 'land' };
interface Step { done(st: FarmStats): boolean; text: string; act: PillAct }
const STEPS: Step[] = [
  { done: st => st.harvests >= 1, text: '🌾 Harvest the ripe wheat on Field 2', act: { k: 'field', num: 2 } },
  { done: st => st.soldL > 0, text: '🪙 Sell some grain at the 📈 Market', act: { k: 'market' } },
  { done: st => st.tilled >= 1, text: '⛏️ Plough Field 1 — tap it, or drive Old Rusty', act: { k: 'field', num: 1 } },
  { done: st => st.sown >= 1, text: '🌱 Sow a field', act: { k: 'field', num: 1 } },
];

/** The starter step to show now, or null once the farm is past it (or 10 minutes are up). */
export function starterStep(s: GameState): { n: number; of: number; text: string; act: PillAct } | null {
  if (s.tick >= STARTER_TICKS) return null;
  const st = stats(s);
  const i = STEPS.findIndex(x => !x.done(st));
  return i < 0 ? null : { n: i + 1, of: STEPS.length, text: STEPS[i].text, act: STEPS[i].act };
}

/** Where tapping a goal takes you once you can afford it. */
export function goalAct(s: GameState, g: Goal): PillAct {
  if (g.kind === 'machine') return { k: 'shop', tab: MACHINES[g.model].kind };
  if (g.kind === 'field') return { k: 'field', num: s.fields.find(f => f.id === g.fieldId)?.num ?? 1 };
  return { k: 'goals' };
}

/** The pill: html + what a tap does. */
export function goalPill(s: GameState, me: string): { html: string; act: PillAct; cls: string } {
  const step = starterStep(s);
  if (step) return { html: `👣 ${step.n}/${step.of} · ${step.text}`, act: step.act, cls: 'starter' };
  const g = s.goals?.[me];
  const info = g && goalInfo(s, g);
  if (!g || !info) return { html: '🎯 Pick a goal', act: { k: 'goals' }, cls: 'none' };
  const left = goalLeft(s, g);
  if (left <= 0) {
    return g.kind === 'save'
      ? { html: `🐷 Saved ${fmt(g.amount)}! 🎉 Tap for a new goal`, act: { k: 'goals' }, cls: 'ready' }
      : { html: `${info.icon} ${info.name} · ready to buy!`, act: goalAct(s, g), cls: 'ready' };
  }
  const pct = Math.max(0, Math.min(100, (1 - left / info.cost) * 100));
  return { html: `🎯 ${info.name} · ${fmt(left)} to go <span class="bar"><span style="width:${pct.toFixed(0)}%"></span></span>`, act: { k: 'goals' }, cls: 'saving' };
}
