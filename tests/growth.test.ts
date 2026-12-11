import { describe, expect, it } from 'vitest';
import { createFarm } from '../src/sim/state';
import { apply } from '../src/sim/commands';
import { step } from '../src/sim/tick';
import { catchUp } from '../src/sim/catchup';
import { daysToReady, paceOf } from '../src/sim/growth';
import { drainEvents } from '../src/sim/events';

function growing() {
  const s = createFarm({ farmId: 'g', name: 'G', owner: 'yumpri' });
  const f = s.fields.find(f => f.owned)!;
  f.crop = 'wheat'; f.state = 'GROW1'; f.growth = 0.1;
  return { s, f };
}
const ticks = (s: ReturnType<typeof createFarm>, n: number) => { for (let i = 0; i < n; i++) step(s, []); drainEvents(); };

describe('crop growth pace (farm setting)', () => {
  it('only the owner can change it, and only to a known pace', () => {
    const { s } = growing(); s.members.push('vortex');
    expect(apply(s, { type: 'setGrowth', by: 'vortex', pace: 0.1 })).toMatch(/owner/);
    expect(apply(s, { type: 'setGrowth', by: 'yumpri', pace: 0.3 })).toMatch(/Unknown/);
    expect(paceOf(s)).toBe(1);
    expect(apply(s, { type: 'setGrowth', by: 'yumpri', pace: 0.05 })).toBeNull();
    expect(paceOf(s)).toBe(0.05);
  });
  it('slower pace grows crops proportionally slower while playing (and the ETA follows)', () => {
    const a = growing(), b = growing();
    apply(b.s, { type: 'setGrowth', by: 'yumpri', pace: 0.25 });
    ticks(a.s, 3000); ticks(b.s, 3000);
    const da = a.f.growth - 0.1, db = b.f.growth - 0.1;
    expect(da).toBeGreaterThan(0.1);
    expect(db / da).toBeCloseTo(0.25, 2);
    expect(daysToReady(b.s, b.f)).toBeGreaterThan(daysToReady(a.s, a.f) * 3);
  });
  it('real time: wheat takes about 12 hours, and time away counts in full', () => {
    const { s, f } = growing(); f.growth = 0;
    apply(s, { type: 'setGrowth', by: 'yumpri', pace: 0.05 });
    catchUp(s, 'yumpri', 6 * 3_600_000);            // six hours away ≈ half the crop
    expect(f.growth).toBeGreaterThan(0.45); expect(f.growth).toBeLessThan(0.55);
    catchUp(s, 'yumpri', 7 * 3_600_000);
    expect(f.state).toBe('READY');
  });
  it('quick pace keeps the old offline rule (1 h = 1 game day, max 3)', () => {
    const { s, f } = growing(); f.growth = 0;
    catchUp(s, 'yumpri', 6 * 3_600_000);
    expect(f.state).toBe('READY');                  // 3 game days ≥ wheat's 3
  });
});
