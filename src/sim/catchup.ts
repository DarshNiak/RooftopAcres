// Offline catch-up (§4.4, M6): when a farm is opened again, the time it sat closed
// moves it on — gently. Real time away converts at the offline rate (1 real hour =
// 1 game day, at most 3 game days, nothing under 2 minutes). Hired jobs and Valley
// Freight trucks finish their remaining work in the real time that passed; crops
// grow through the days crossed (with winter's slower growth), prices move each
// midnight, and upkeep is charged at half (§9.5). Nothing decays, nothing is lost.
// Deterministic: the away time is the command's input, the rest is ordinary sim.
import { dailyUpkeep, morningBills } from './economy';
import { morningRound, tickWorkers } from './workers';
import { tickProduction } from './production';
import { emit, simEvents } from './events';
import { paceOf, tickGrowth } from './growth';
import { record } from './presence';
import { tickJobs } from './jobs';
import { dailyMarket, tickTrucks } from './market';
import type { FarmerId, GameState } from './state';

export const CATCHUP_MIN_MS = 2 * 60_000;
export const MS_PER_OFFLINE_DAY = 3_600_000;
export const CATCHUP_MAX_DAYS = 3;
/** Machines and trucks get at most this much real time to finish what they were doing. */
export const CATCHUP_MAX_WORK_S = 20 * 60;
const WORK_DT = 0.3; // s per work step (the same as playing at 3×)

export interface AwaySummary {
  awayMs: number;
  /** game days that passed (after the cap) and whether the cap was hit */
  days: number; capped: boolean;
  /** owned fields that ripened while away (field numbers) */
  ready: number[];
  /** hired jobs that were running: finished or still going */
  jobs: { kind: string; field: number; by: FarmerId; done: boolean }[];
  /** coins from Valley Freight trucks that arrived */
  sold: number;
  upkeep: number; interest: number;
  /** money after − before */
  coins: number;
  /** milestones reached on the way (ids) */
  milestones: string[];
}

/** How many game days an absence is worth (0 = too short to count). */
export function offlineDays(awayMs: number): number {
  if (!(awayMs >= CATCHUP_MIN_MS)) return 0;
  return Math.min(CATCHUP_MAX_DAYS, awayMs / MS_PER_OFFLINE_DAY);
}

/** catchUp command: move the farm on by the time it sat closed. */
export function catchUp(s: GameState, by: FarmerId, awayMs: number): string | null {
  if (typeof awayMs !== 'number' || !Number.isFinite(awayMs) || awayMs < 0) return 'Bad away time';
  const days = offlineDays(awayMs);
  if (!days) return null;
  const mark = simEvents.length;
  const money0 = s.money;
  const wasReady = new Set(s.fields.filter(f => f.owned && (f.state === 'READY' || f.state === 'GRASS_READY')).map(f => f.id));
  const nMilestones = s.milestones?.length ?? 0;
  const num = (id: number) => s.fields.find(f => f.id === id)?.num ?? 0;
  const running = s.jobs.filter(j => j.phase !== 'manual').map(j => ({ id: j.id, kind: j.kind, field: num(j.fieldId), by: j.startedBy }));

  // 1. hired machines and freight trucks finish in the real time that passed ("remaining time × 1.0", §7.6)
  const workS = Math.min(awayMs / 1000, CATCHUP_MAX_WORK_S);
  let sold = 0;
  const work = () => {
    // hired hands look round every few seconds of work and carry on with their routines (plough → sow → harvest …)
    for (let t = 0, i = 0; t < workS; t += WORK_DT, i++) {
      const busy = () => s.trucks.length > 0 || s.jobs.some(j => j.phase !== 'manual');
      let started = 0;
      if (i % 17 === 0 || !busy()) started = tickWorkers(s);
      if (!busy() && !started) break;
      tickJobs(s, WORK_DT);
      tickTrucks(s, WORK_DT);
    }
  };
  work();
  for (let i = mark; i < simEvents.length; i++) { const e = simEvents[i]; if (e.k === 'sold') sold += e.coins; }

  // 1b. a slower growth pace is real time: crops also grow through the rest of the time away (up to a week),
  //     which the calendar below (1 h away = 1 game day, max 3) alone would under-count
  if (paceOf(s) < 1) tickGrowth(s, Math.max(0, Math.min(awayMs, 7 * 86_400_000) / 720_000 - days));

  // 2. the calendar: grow crops piece by piece so each crossed 06:00 (bills) and midnight (prices) happens in order.
  //    Integer tenths of a game minute keep the clock exact, as in step().
  let left = Math.round(days * 14400);
  let upkeep = 0, interest = 0;
  while (left > 0) {
    const now = Math.round(s.clock.minute * 10);
    const toEvent = now < 3600 ? 3600 - now : 14400 - now;
    const d = Math.min(left, toEvent);
    tickGrowth(s, d / 14400);
    tickProduction(s, d / 10);
    left -= d;
    const next = now + d;
    if (next >= 14400) {
      s.clock.day++;
      s.clock.minute = 0;
      dailyMarket(s);
    } else {
      s.clock.minute = next / 10;
      if (now < 3600 && next >= 3600) {
        const m0 = s.money;
        const u = dailyUpkeep(s);
        morningBills(s, 0.5);
        morningRound(s);
        const paid = m0 - s.money, up = Math.round((u.machines + u.fields + u.plants + u.crew) * 0.5);
        upkeep += up; interest += paid - up;
      }
    }
  }

  // 3. the hands pick up what ripened or needs sowing after the days crossed
  if (s.crew?.workers.length) work();

  const summary: AwaySummary = {
    awayMs, days, capped: awayMs / MS_PER_OFFLINE_DAY > CATCHUP_MAX_DAYS,
    ready: s.fields.filter(f => f.owned && !wasReady.has(f.id) && (f.state === 'READY' || f.state === 'GRASS_READY')).map(f => f.num),
    jobs: running.map(j => ({ kind: j.kind, field: j.field, by: j.by, done: !s.jobs.some(x => x.id === j.id) })),
    sold, upkeep, interest, coins: s.money - money0,
    milestones: (s.milestones ?? []).slice(nMilestones).map(r => r.id),
  };
  // the journal keeps what happened (credited to whoever started it); the screen gets
  // one calm "while you were away" instead of a burst of toasts and sounds
  record(s, simEvents, mark, true);
  simEvents.splice(mark);
  emit({ k: 'away', by, summary });
  return null;
}
