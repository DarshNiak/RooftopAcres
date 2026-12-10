import { describe, expect, it } from 'vitest';
import { createFarm } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { chestReward, dailyProgress } from '../src/sim/daily';
import { price } from '../src/sim/market';
import { drainEvents } from '../src/sim/events';

const ME = 'yumpri';
const D = 20800; // a local day number

describe('daily hooks (§1a.5)', () => {
  it('gives each farmer 3 tasks a day, mostly driving, the same on every peer', () => {
    const a = createFarm({ farmId: 'f', name: 'T', owner: ME }), b = createFarm({ farmId: 'f', name: 'T', owner: ME });
    step(a, [{ type: 'newDay', by: ME, date: D, week: 2972 }]);
    step(b, [{ type: 'newDay', by: ME, date: D, week: 2972 }]);
    expect(a.daily[ME].tasks).toHaveLength(3);
    expect(a.daily[ME].tasks).toEqual(b.daily[ME].tasks);
    const driving = a.daily[ME].tasks.filter(t => ['handTill', 'handSow', 'handHarvest', 'perfect', 'driveM'].includes(t.kind));
    expect(driving.length).toBeGreaterThanOrEqual(2);
    // sending the same day again changes nothing
    const before = JSON.stringify(a.daily[ME]);
    step(a, [{ type: 'newDay', by: ME, date: D, week: 2972 }]);
    expect(JSON.stringify(a.daily[ME])).toBe(before);
  });

  it('tasks pay out when done; all three unlock the chest', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    step(s, [{ type: 'newDay', by: ME, date: D, week: 1 }]);
    drainEvents();
    const m0 = s.money;
    expect(step(s, [{ type: 'claimChest', by: ME }])[0]).toMatch(/3 tasks/);
    for (const t of s.daily[ME].tasks) dailyProgress(s, ME, t.kind, t.need);
    const paid = s.daily[ME].tasks.reduce((a, t) => a + t.coins, 0);
    expect(s.money).toBe(m0 + paid);
    expect(s.daily[ME].chest).toBe('ready');
    const r = chestReward(s, 1);
    expect(step(s, [{ type: 'claimChest', by: ME }])).toEqual([null]);
    expect(s.money).toBe(m0 + paid + r.coins);
    expect(step(s, [{ type: 'claimChest', by: ME }])[0]).toMatch(/Already/);
  });

  it('streak grows daily, forgives one missed day, then resets gently', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    step(s, [{ type: 'newDay', by: ME, date: D, week: 1 }]);
    step(s, [{ type: 'newDay', by: ME, date: D + 1, week: 1 }]);
    expect(s.daily[ME].streak).toBe(2);
    step(s, [{ type: 'newDay', by: ME, date: D + 3, week: 1 }]); // missed one day: forgiven
    expect(s.daily[ME].streak).toBe(3);
    expect(s.daily[ME].grace).toBe(true);
    step(s, [{ type: 'newDay', by: ME, date: D + 5, week: 1 }]); // missed again: back to 1, no guilt
    expect(s.daily[ME].streak).toBe(1);
    expect(chestReward(s, 7).coins).toBeGreaterThan(chestReward(s, 1).coins);
  });

  it('weekly market event lifts one good’s price', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    const g = 'wheat';
    const p0 = price(s, g);
    step(s, [{ type: 'newDay', by: ME, date: D, week: 5 }]);
    const ev = s.event!;
    expect(ev.mul).toBeGreaterThan(1.2);
    expect(price(s, ev.good)).toBeGreaterThan(ev.good === g ? p0 : 0);
  });
});
