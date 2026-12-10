// step(state, commands) — the only place the simulation advances (§3.3).
// M0: the clock. Commands arrive in M1+.
import type { GameState } from './state';
import { apply, type Command } from './commands';
import { tickJobs } from './jobs';

/** Simulated seconds per tick at 1× (TICK_MS = 100). */
export const TICK_SECONDS = 0.1;

/** Game minutes per tick: 1 game day = 12 real minutes at 1× (§4.3). */
export const MINUTES_PER_TICK = 0.2;
export const MINUTES_PER_DAY = 1440;

/** Advance one tick. Returns one error (or null) per command, in order. */
export function step(s: GameState, cmds: Command[] = []): (string | null)[] {
  const results = cmds.map(c => apply(s, c));
  s.tick++;
  tickJobs(s, TICK_SECONDS * s.settings.timeSpeed);
  // integer tenths of a minute keep the clock exact (0.2 has no exact binary form)
  const tenths = Math.round(s.clock.minute * 10) + Math.round(MINUTES_PER_TICK * 10) * s.settings.timeSpeed;
  if (tenths >= MINUTES_PER_DAY * 10) {
    s.clock.day++;
    s.clock.minute = (tenths - MINUTES_PER_DAY * 10) / 10;
  } else {
    s.clock.minute = tenths / 10;
  }
  return results;
}
