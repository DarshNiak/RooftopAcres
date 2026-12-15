import { describe, expect, it } from 'vitest';
import { clampPart, isDefault, parseLayout, SCALE_MAX, SCALE_MIN } from '../src/ui/layoutstore';

describe('driving controls layout', () => {
  it('reads a saved layout and drops broken parts', () => {
    const d = parseLayout(JSON.stringify({ portrait: { wheel: { x: 10, y: -20, s: 9 }, gas: 'bad' }, landscape: { brake: { x: 'no', s: 0.1 } } }));
    expect(d.portrait.wheel).toEqual({ x: 10, y: -20, s: SCALE_MAX });
    expect(d.portrait.gas).toBeUndefined();
    expect(d.landscape.brake).toEqual({ x: 0, y: 0, s: SCALE_MIN });
    expect(parseLayout('{oops')).toEqual({ portrait: {}, landscape: {} });
    expect(parseLayout(null)).toEqual({ portrait: {}, landscape: {} });
  });
  it('keeps a moved or enlarged part on screen', () => {
    const base = { cx: 100, cy: 600, w: 180, h: 180 };
    // dragged far off the bottom-left: held inside the screen
    expect(clampPart(base, { x: -500, y: 500, s: 1 }, 390, 760)).toEqual({ x: -2, y: 62, s: 1 });
    // enlarged in its corner: nudged in so all of it shows
    const big = clampPart(base, { x: 0, y: 0, s: 1.5 }, 390, 760);
    expect(100 + big.x - 135).toBeGreaterThanOrEqual(8);
    expect(600 + big.y + 135).toBeLessThanOrEqual(752);
    // a move that fits is kept as it is
    expect(clampPart(base, { x: 40, y: -200, s: 1 }, 390, 760)).toEqual({ x: 40, y: -200, s: 1 });
  });
  it('knows a part left where the game put it', () => {
    expect(isDefault(undefined)).toBe(true);
    expect(isDefault({ x: 0.2, y: 0, s: 1 })).toBe(true);
    expect(isDefault({ x: 0, y: 0, s: 1.2 })).toBe(false);
  });
});
