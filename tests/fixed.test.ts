import { describe, expect, it } from 'vitest';
import { COS, SIN, dirOf, len, pow06, rot } from '../src/sim/fixed';
import { rand, gaussish } from '../src/sim/rng';

describe('fixed-point helpers', () => {
  it('SIN/COS tables match the real functions closely', () => {
    for (let i = 0; i < 256; i++) {
      const a = (i / 256) * Math.PI * 2;
      expect(Math.abs(SIN[i] - Math.sin(a))).toBeLessThan(1e-9);
      expect(Math.abs(COS[i] - Math.cos(a))).toBeLessThan(1e-9);
    }
    expect(SIN[64]).toBeCloseTo(1, 12);
    expect(COS[128]).toBeCloseTo(-1, 12);
  });
  it('rot keeps unit length and composes', () => {
    let v = dirOf(0);
    for (let i = 0; i < 1000; i++) v = rot(v, 3);
    expect(len(v)).toBeCloseTo(1, 12);
    const q = rot(dirOf(0), 64);
    expect(q.x).toBeCloseTo(0, 9); expect(q.y).toBeCloseTo(1, 9);
  });
  it('pow06 matches x^0.6 (level curve without Math.pow)', () => {
    for (const x of [1, 2, 5, 10, 20, 30, 50]) expect(pow06(x)).toBeCloseTo(Math.pow(x, 0.6), 9);
    // xpToNext(L) = round(120 × L^1.6): PRD reference points
    const xp = (L: number) => Math.round(120 * L * pow06(L));
    expect(xp(1)).toBe(120); expect(xp(5)).toBe(1576); expect(xp(10)).toBe(4777); expect(xp(20)).toBe(14482); // PRD rounds this to 14,490
  });
});

describe('mulberry32 rng', () => {
  it('is reproducible from the stored seed', () => {
    const a = { rng: 1234 }, b = { rng: 1234 };
    const sa = Array.from({ length: 50 }, () => rand(a)), sb = Array.from({ length: 50 }, () => rand(b));
    expect(sa).toEqual(sb);
    expect(a.rng).toBe(b.rng);
    expect(sa.every(v => v >= 0 && v < 1)).toBe(true);
  });
  it('gaussish is centred and bounded', () => {
    const h = { rng: 99 };
    let sum = 0;
    for (let i = 0; i < 5000; i++) { const g = gaussish(h); expect(Math.abs(g)).toBeLessThanOrEqual(0.5); sum += g; }
    expect(Math.abs(sum / 5000)).toBeLessThan(0.01);
  });
});
