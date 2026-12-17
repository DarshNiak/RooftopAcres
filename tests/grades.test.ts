import { describe, expect, it } from 'vitest';
import { GRADES, GRADE_LOOKS, gradeOf } from '../src/render/grades';

describe('cinematic colour looks', () => {
  it('offers several looks, each sensible, and falls back to natural', () => {
    expect(GRADE_LOOKS.length).toBeGreaterThanOrEqual(6);
    for (const k of GRADE_LOOKS) {
      const g = GRADES[k];
      expect(g.sat).toBeGreaterThanOrEqual(0); expect(g.sat).toBeLessThan(1.5);
      expect(g.con).toBeGreaterThan(0.8); expect(g.con).toBeLessThan(1.25);
      expect(g.lift).toBeGreaterThanOrEqual(0); expect(g.lift).toBeLessThan(0.15);
      for (const v of [...g.shadow, ...g.light]) { expect(v).toBeGreaterThan(0.85); expect(v).toBeLessThan(1.15); }
    }
    expect(gradeOf('nope')).toBe(GRADES.natural);
    expect(gradeOf(undefined)).toBe(GRADES.natural);
    expect(GRADES.mono.sat).toBe(0);
  });
});
