import { describe, expect, it } from 'vitest';
import { Scene } from 'three';
import { Uncle, UNCLE_LINES, UNCLE_SPOT } from '../src/walk/uncle';

describe('the uncle on the porch step (Easter egg)', () => {
  it('says nothing to nobody; walk up and he says his lines in turn, finishing one even if you leave', () => {
    const u = new Uncle(new Scene(), 0);
    const near = { x: UNCLE_SPOT.x + 1, y: UNCLE_SPOT.y + 3 }, far = { x: UNCLE_SPOT.x + 40, y: UNCLE_SPOT.y };
    for (let i = 0; i < 50; i++) u.update(0.1, far);
    expect(u.bubble).toBeNull();
    u.update(0.1, near);
    expect(u.bubble?.text).toBe(UNCLE_LINES[0]);
    const said = new Set<string>();
    for (let i = 0; i < 400; i++) { u.update(0.1, near); if (u.bubble) said.add(u.bubble.text); }
    expect([...said].sort()).toEqual([...UNCLE_LINES].sort());
    // walk off mid-line: he finishes it, then stays quiet
    while (!u.bubble) u.update(0.1, near);
    u.update(0.1, far);
    expect(u.bubble).not.toBeNull();
    for (let i = 0; i < 60; i++) u.update(0.1, far);
    expect(u.bubble).toBeNull();
  });
});
