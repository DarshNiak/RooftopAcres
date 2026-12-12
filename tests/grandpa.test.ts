import { describe, expect, it } from 'vitest';
import { GRANDPAS, grandpaName } from '../src/data/grandpa';
import { createFarm } from '../src/sim/state';
import { refillOrders } from '../src/sim/deliveries';

describe('the neighbour grandpa', () => {
  it('is one of the three names, the same every time for a farm, and all three turn up', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const id = `farm${i}x`;
      expect(GRANDPAS).toContain(grandpaName(id));
      expect(grandpaName(id)).toBe(grandpaName(id));
      seen.add(grandpaName(id));
    }
    expect(seen.size).toBe(3);
  });
  it('the Co-op orders use this farm’s grandpa, never a placeholder', () => {
    for (let i = 0; i < 20; i++) {
      const s = createFarm({ farmId: `f${i}`, name: 'T', owner: 'yumpri', seed: i + 1 });
      s.orders = []; refillOrders(s);
      for (const o of s.orders) { expect(o.who).not.toContain('{gp}'); expect(o.who).not.toContain('Ike'); }
      const coop = s.orders.find(o => o.drop === 'coop')!;
      expect([grandpaName(s.farmId), 'Dr. Vale']).toContain(coop.who);
    }
  });
});
