// step(state, commands) — the only place the simulation advances (§3.3).
// Order: commands, jobs, trucks, growth, clock (+ daily market at midnight).
import type { GameState } from './state';
import { apply, type Command } from './commands';
import { tickJobs } from './jobs';
import { tickManual } from './manual';
import { looseTows } from './mud';
import { tickGrowth } from './growth';
import { dailyMarket, tickTrucks } from './market';
import { emit, simEvents } from './events';
import { record, sampleTracks } from './presence';
import { teamRecord } from './team';
import { morningBills } from './economy';
import { morningRound, tickWorkers } from './workers';
import { CHECK_TICKS } from '../data/workers';
import { tickLoading } from './deliveries';
import { tickTipping } from './grain';
import { tickProduction } from './production';

/** Simulated seconds per tick at 1× (TICK_MS = 100). */
export const TICK_SECONDS = 0.1;

/** Game minutes per tick: 1 game day = 12 real minutes at 1× (§4.3). */
export const MINUTES_PER_TICK = 0.2;
export const MINUTES_PER_DAY = 1440;

/** Advance one tick. Returns one error (or null) per command, in order. */
export function step(s: GameState, cmds: Command[] = []): (string | null)[] {
  const mark = simEvents.length;
  const results = cmds.map(c => apply(s, c));
  s.tick++;
  if (s.tick % CHECK_TICKS === 0) tickWorkers(s);
  tickJobs(s, TICK_SECONDS * s.settings.timeSpeed);
  // hand driving runs at real speed whatever the clock speed (you can't steer at 3×)
  tickManual(s, TICK_SECONDS);
  // a machine half out of the mud whose rope came off settles back in (never frozen on no rope)
  looseTows(s);
  tickLoading(s, TICK_SECONDS);
  tickTipping(s, TICK_SECONDS);
  tickProduction(s, MINUTES_PER_TICK * s.settings.timeSpeed);
  tickTrucks(s, TICK_SECONDS * s.settings.timeSpeed);
  tickGrowth(s, (MINUTES_PER_TICK * s.settings.timeSpeed) / MINUTES_PER_DAY);
  // integer tenths of a minute keep the clock exact (0.2 has no exact binary form)
  const tenths = Math.round(s.clock.minute * 10) + Math.round(MINUTES_PER_TICK * 10) * s.settings.timeSpeed;
  if (tenths >= MINUTES_PER_DAY * 10) {
    s.clock.day++;
    s.clock.minute = (tenths - MINUTES_PER_DAY * 10) / 10;
    dailyMarket(s);
    emit({ k: 'newDay', day: s.clock.day });
  } else {
    const before = s.clock.minute;
    s.clock.minute = tenths / 10;
    // 06:00: upkeep, and interest at the start of each season (§9.4/§9.5)
    if (before < 360 && s.clock.minute >= 360) { morningBills(s); morningRound(s); }
  }
  // presence (§17): journal lines from this step's events, and where farmers drove
  record(s, simEvents, mark);
  teamRecord(s, simEvents, mark);
  sampleTracks(s);
  return results;
}
