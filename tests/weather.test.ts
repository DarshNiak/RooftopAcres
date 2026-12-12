import { describe, expect, it } from 'vitest';
import { WEATHER, weatherGrowth, weatherOn, type Weather } from '../src/sim/weather';

describe('weather (M14 step 1)', () => {
  it('is the same for a farm and day, and day 1 is sunny', () => {
    expect(weatherOn('abc', 1)).toBe('sunny');
    for (let d = 2; d < 50; d++) expect(weatherOn('abc', d)).toBe(weatherOn('abc', d));
  });
  it('follows the seasons: snow only in winter, a mix of kinds over a few years', () => {
    const seen = new Set<Weather>();
    for (const farm of ['a1', 'b2', 'c3', 'farm-xyz']) for (let d = 2; d <= 96; d++) {
      const w = weatherOn(farm, d);
      seen.add(w);
      const season = Math.floor(((d - 1) % 24) / 6);
      if (w === 'snow') expect(season).toBe(3);
      if (season === 3) expect(['drizzle', 'rain']).not.toContain(w);
      expect(WEATHER[w].icon).toBeTruthy();
    }
    expect(seen.size).toBe(6);
  });
  it('different farms get different skies', () => {
    const a = Array.from({ length: 30 }, (_, i) => weatherOn('farm-a', i + 2)).join();
    const b = Array.from({ length: 30 }, (_, i) => weatherOn('farm-b', i + 2)).join();
    expect(a).not.toBe(b);
  });
  it('rain grows crops 10% faster, nothing else changes growth', () => {
    expect(weatherGrowth('rain')).toBe(1.1);
    expect(weatherGrowth('drizzle')).toBe(1.1);
    expect(weatherGrowth('snow')).toBe(1);
    expect(weatherGrowth('sunny')).toBe(1);
  });
});
