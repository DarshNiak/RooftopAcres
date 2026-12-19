// Raindrops on the screen (render/raindrops.ts, render/post.ts): how wet the glass gets and dries, and that the
// effect switches the premium-look pass on by itself.
import { describe, expect, it } from 'vitest';
import { DROPS_GLSL, DRY, WET_UP, dropLight, wetStep } from '../src/render/raindrops';
import { anyFx } from '../src/render/post';

const run = (from: number, rain: number, secs: number, dt = 1 / 30) => { let w = from; for (let t = 0; t < secs; t += dt) w = wetStep(w, rain, dt); return w; };

describe('raindrops on the screen', () => {
  it('the glass gets wet within a few seconds of the rain starting', () => {
    expect(WET_UP).toBeLessThan(DRY);
    expect(run(0, 1, WET_UP)).toBeGreaterThan(0.6);
    expect(run(0, 1, 15)).toBeGreaterThan(0.98);
    expect(run(0, 0.3, 15)).toBeCloseTo(0.3, 2);           // drizzle: a few drops
  });

  it('…and dries slowly once it stops, then is fully dry (no drops left)', () => {
    expect(run(1, 0, WET_UP)).toBeGreaterThan(0.8);         // the last drops linger
    expect(run(1, 0, DRY)).toBeLessThan(0.45);
    expect(run(1, 0, 150)).toBe(0);
  });

  it('stays between 0 and 1 whatever it is fed, and stands still when no time passes', () => {
    expect(run(0, 5, 60)).toBeLessThanOrEqual(1);
    expect(run(0.5, -1, 200)).toBe(0);
    expect(wetStep(0.4, 1, 0)).toBe(0.4);
    expect(wetStep(0.4, 1, 10)).toBe(1);                    // a long pause catches up at once
  });

  it('drops alone turn the premium-look pass on; dry glass with every effect off draws straight to the screen', () => {
    const off = { ao: false, bloom: false, grade: false, tilt: false };
    expect(anyFx({ ...off, drops: 0.4 })).toBe(true);
    expect(anyFx({ ...off, drops: 0 })).toBe(false);
    expect(anyFx(off)).toBe(false);
  });

  it('the glint dims at night, and the shader’s hash has no sine in it (sine hashes band on phone GPUs)', () => {
    expect(dropLight(1)).toBeLessThan(dropLight(0));
    expect(dropLight(1)).toBeGreaterThan(0);
    const hash = DROPS_GLSL.slice(DROPS_GLSL.indexOf('float dh('), DROPS_GLSL.indexOf('vec4 beadLayer'));
    expect(hash).toContain('fract');
    expect(hash).not.toMatch(/\bsin\(/);
    expect(DROPS_GLSL).toContain('vec4 drops(vec2 P, float t, float slideT, float a)');
  });
});
