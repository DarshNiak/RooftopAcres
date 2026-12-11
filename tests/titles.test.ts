import { describe, expect, it } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { apply } from '../src/sim/commands';
import { drainEvents } from '../src/sim/events';
import { DAY_MS, record, wallWeek } from '../src/sim/presence';
import { awardTitles, titleOf, TITLES } from '../src/sim/titles';

const A = 'yumpri', B = 'vortex', C = 'kiwi';
// Monday 2026-12-07 10:00 UTC
const MON = Date.UTC(2026, 11, 7, 10);

function farm(): GameState {
  const s = createFarm({ farmId: 'f', name: 'T', owner: A });
  s.members.push(B, C);
  drainEvents();
  return s;
}
const hello = (s: GameState, by: string, now: number, tz = 0) => apply(s, { type: 'hello', by, now, tz });

describe('weekly fun titles (§17.6, M13)', () => {
  it('counts the week from sim events and hands out one title each at the week change', () => {
    const s = farm();
    hello(s, A, MON); hello(s, B, MON + 1000); hello(s, C, MON + 2000);
    record(s, [
      { k: 'harvested', fieldId: 1, good: 'wheat', litres: 5000, fee: 0, perfect: false, by: A },
      { k: 'harvested', fieldId: 2, good: 'wheat', litres: 3000, fee: 0, perfect: false, by: B },
      { k: 'fieldDone', fieldId: 2, kind: 'plough', perfect: true, by: A, fin: B },
    ]);
    expect(s.presence!.wk!.st[A].harvest).toBe(5000);
    // next Monday: A wins the harvest, B (the runner-up harvester) gets the helper title, C a thank-you
    hello(s, A, MON + 7 * DAY_MS);
    expect(titleOf(s, A)?.id).toBe('harvest');
    expect(titleOf(s, B)?.id).toBe('helper');
    expect(titleOf(s, C)?.id).toBe('thanks');
    const ev = drainEvents().find(e => e.k === 'titles');
    expect(ev).toBeTruthy();
    expect(s.presence!.log.some(e => e.k === 'titles')).toBe(true);
    // a fresh week started
    expect(s.presence!.wk!.week).toBe(wallWeek(MON + 7 * DAY_MS));
    expect(s.presence!.wk!.st[A]).toBeUndefined();
    // titles last one week
    hello(s, A, MON + 14 * DAY_MS);
    expect(titleOf(s, B)).toBeUndefined();
  });

  it('night owl and early bird come from local play minutes', () => {
    const s = farm();
    // 02:00 in UTC+5:30 is 20:30 UTC the day before; getTimezoneOffset is -330 there
    const night = Date.UTC(2026, 11, 7, 20, 30);
    hello(s, A, MON);
    for (let i = 0; i < 12; i++) hello(s, B, night + i * 60_000, -330);
    for (let i = 0; i < 12; i++) hello(s, C, Date.UTC(2026, 11, 8, 6) + i * 60_000, 0);
    expect(s.presence!.wk!.st[B].night).toBe(12);
    expect(s.presence!.wk!.st[C].early).toBe(12);
    hello(s, A, MON + 7 * DAY_MS);
    expect(titleOf(s, B)?.id).toBe('night');
    expect(titleOf(s, C)?.id).toBe('early');
  });

  it('a farm left alone for weeks hands out nothing extra, and only farmers on the farm get titles', () => {
    const s = farm();
    hello(s, A, MON);
    hello(s, A, MON + 21 * DAY_MS);
    // three weeks later: last week's titles would already be over, so nothing is handed out
    expect(drainEvents().some(e => e.k === 'titles')).toBe(false);
    const got = awardTitles(s, { week: 1, st: { stranger: { harvest: 99999 }, [A]: { gifts: 2 } } }, [B]);
    expect(got).toEqual({ [A]: 'gifts', [B]: 'thanks' });
  });

  it('every title has a name and icon, and a zero week wins nothing', () => {
    for (const t of TITLES) { expect(t.name).toBeTruthy(); expect(t.icon).toBeTruthy(); expect(t.score({})).toBe(0); }
  });
});
