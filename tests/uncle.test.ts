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

describe('the uncle gets up to shout', () => {
  it('stands for the first two lines, stays up while you are there, and sits again once you have gone', () => {
    const u = new Uncle(new Scene(), 0) as any;
    const near = { x: UNCLE_SPOT.x + 1, y: UNCLE_SPOT.y + 3 }, far = { x: UNCLE_SPOT.x + 40, y: UNCLE_SPOT.y };
    for (let i = 0; i < 20; i++) u.update(0.1, near);
    expect(u.bubble.shout).toBe(true);
    expect(u.stand).toBeGreaterThan(0.9);
    // the next lines while you stay: still standing (the third is said, not shouted)
    let sawCalm = false;
    for (let i = 0; i < 150; i++) { u.update(0.1, near); if (u.bubble && !u.bubble.shout) sawCalm = true; }
    expect(sawCalm).toBe(true);
    expect(u.standing).toBe(true);
    for (let i = 0; i < 100; i++) u.update(0.1, far);
    expect(u.standing).toBe(false);
    expect(u.stand).toBeLessThan(0.05);
  });
});

describe('walking up to the uncle', () => {
  it('flags the one frame you arrive (the camera zooms right in then), and again only after you have left and come back', () => {
    const u = new Uncle(new Scene(), 0);
    const near = { x: UNCLE_SPOT.x + 1, y: UNCLE_SPOT.y + 3 }, far = { x: UNCLE_SPOT.x + 40, y: UNCLE_SPOT.y };
    u.update(0.1, far);
    expect(u.approached).toBe(false);
    u.update(0.1, near);
    expect(u.approached).toBe(true);
    let again = 0;
    for (let i = 0; i < 100; i++) { u.update(0.1, near); if (u.approached) again++; }
    expect(again).toBe(0);
    u.update(0.1, far);
    u.update(0.1, near);
    expect(u.approached).toBe(true);
  });
});
