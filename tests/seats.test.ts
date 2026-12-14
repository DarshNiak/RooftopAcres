// People in the machines (v0.48): every machine someone drives has a seat inside it, under the roof,
// and the right person sits there — the hand driver, else a hired hand on a job, fetch run or contract.
import { describe, expect, it } from 'vitest';
import { MACHINES } from '../src/data/machines';
import { seatOf, footprint } from '../src/render/models';
import { crewOf } from '../src/render/crew';
import { createFarm } from '../src/sim/state';

describe('seats', () => {
  it('every drivable machine has a seat inside its footprint', () => {
    for (const m of Object.values(MACHINES)) {
      if (m.kind === 'implement' || m.kind === 'trailer') continue;
      const st = seatOf(m.id);
      expect(st, m.id).not.toBeNull();
      const f = footprint(m.id);
      expect(st!.x, m.id).toBeGreaterThan(f.back);
      expect(st!.x, m.id).toBeLessThan(f.front);
      expect(Math.abs(st!.ride.y), m.id).toBeLessThan(f.half);
      expect(st!.z, m.id).toBeGreaterThan(0.8);
    }
  });

  it('the driver, a hired hand or nobody', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: 'ann' });
    const v = s.vehicles.find(v => v.kind === 'tractor')!;
    expect(crewOf(s, v)).toBeNull();
    v.drive = { by: 'ann', steer: 0, throttle: 0 };
    expect(crewOf(s, v)).toMatchObject({ key: 'f:ann', worker: false });
    delete v.drive;
    v.errand = { implement: 1, phase: 'hitch', by: 'ann' };
    expect(crewOf(s, v)).toMatchObject({ worker: true });
  });
});
