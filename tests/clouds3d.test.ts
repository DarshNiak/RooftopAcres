import { describe, expect, it } from 'vitest';
import { cloudFade } from '../src/render/clouds3d';

describe('clouds below the camera', () => {
  it('only show when zoomed right out, and never cut through the camera', () => {
    expect(cloudFade(1, 400, 0)).toBe(0);
    expect(cloudFade(0.6, 330, 0)).toBe(0);
    expect(cloudFade(0.3, 580, 0)).toBe(1);
    expect(cloudFade(0.3, 580, 1)).toBe(1);
    expect(cloudFade(0.45, 400, 0)).toBeGreaterThan(cloudFade(0.45, 400, 1));
    expect(cloudFade(0.3, 260, 0)).toBe(0); // camera at the layer: hidden
  });
});
