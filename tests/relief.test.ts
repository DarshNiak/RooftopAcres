import { describe, expect, it } from 'vitest';
import { patchiness, relief } from '../src/render/relief';

// M5.8: the ground under the tyres is irregular, gentle in places, and has no rhythm.
/** relief every 10 cm along a 2 km straight line across the valley */
const line = () => Array.from({ length: 20000 }, (_, i) => relief(100 + i * 0.08, 100 + i * 0.06));

describe('ground relief under the tyres (suspension)', () => {
  it('is the same at the same spot (no flicker, same for everyone) and bounded', () => {
    expect(relief(123.4, 567.8)).toBe(relief(123.4, 567.8));
    const xs = line();
    expect(Math.max(...xs.map(Math.abs))).toBeLessThanOrEqual(2);
  });

  it('has no rhythm: the pattern does not repeat at any distance from 3 m to 30 m', () => {
    const xs = line(), m = xs.reduce((a, b) => a + b) / xs.length;
    const v = xs.reduce((a, b) => a + (b - m) * (b - m), 0) / xs.length;
    for (let lag = 30; lag <= 300; lag += 3) {
      let c = 0;
      for (let i = 0; i + lag < xs.length; i++) c += (xs[i] - m) * (xs[i + lag] - m);
      expect(c / (xs.length - lag) / v).toBeLessThan(0.25);
    }
  });

  it('is not bumpy everywhere: calm stretches and rougher patches both occur', () => {
    const xs = line(), rms: number[] = [];
    for (let i = 0; i + 100 <= xs.length; i += 100) rms.push(Math.sqrt(xs.slice(i, i + 100).reduce((a, b) => a + b * b, 0) / 100));
    const calm = rms.filter(r => r < 0.2).length / rms.length, rough = rms.filter(r => r > 0.5).length / rms.length;
    expect(calm).toBeGreaterThan(0.2);
    expect(rough).toBeGreaterThan(0.05);
    for (let x = 0; x < 1000; x += 37) expect(patchiness(x, 500)).toBeGreaterThanOrEqual(0.2);
  });
});
