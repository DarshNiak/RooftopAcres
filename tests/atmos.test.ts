import { describe, expect, it } from 'vitest';
import { atmosOf } from '../src/render/atmos';
import type { Look } from '../src/render/seasonlook';

const L = (o: Partial<Look>): Look => ({ snow: 0, autumn: 0, bloom: 1, overcast: 0, rain: 0, snowfall: 0, fog: 0, wet: 0, ...o });

describe('atmosphere from the weather', () => {
  it('cloud shadows on a sunny day, none at night, under grey skies or in fog', () => {
    expect(atmosOf(L({}), 0).cloud).toBe(1);
    expect(atmosOf(L({}), 1).cloud).toBe(0);
    expect(atmosOf(L({ overcast: 0.9 }), 0).cloud).toBe(0);
    expect(atmosOf(L({ fog: 1, overcast: 0.45 }), 0).cloud).toBe(0);
    expect(atmosOf(L({ overcast: 0.55 }), 0).cloud).toBeLessThan(0.5);
  });
  it('wind picks up and puddles appear in rain only', () => {
    const sun = atmosOf(L({}), 0), rain = atmosOf(L({ overcast: 0.9, rain: 1, wet: 1 }), 0), grey = atmosOf(L({ overcast: 0.55, wet: 0.165 }), 0);
    expect(rain.wind).toBeGreaterThan(sun.wind * 1.5);
    expect(sun.puddle).toBe(0);
    expect(grey.puddle).toBe(0);
    expect(rain.puddle).toBe(1);
  });
});
