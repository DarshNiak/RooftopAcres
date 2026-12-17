import { describe, expect, it } from 'vitest';
import { createFarm, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { attach, pullImplement } from '../src/sim/vehicles';
import { MACHINES } from '../src/data/machines';
import { driveStep, engFromPose, engToPose, gearLabel, newEng, specOf, torqueAt } from '../src/sim/drivetrain';

// The drivetrain (sim/drivetrain.ts): a torque curve, road and field ranges, an automatic box, a clutch, load.
const ME = 'yumpri';
const TRACTORS = ['t_rusty', 't_small', 't_mid', 't_big', 't_huge'];
const HEAVY = ['p_small', 'p_mid', 'p_big', 'c_small', 'c_big'];

/** Drive a tractor (with a tool, lowered) flat out on stubble in a gear; how fast, which gears, did it lug or blow? */
function run(model: string, tool: string | null, gear: 'D' | 'L', ticks: number, where: 'field' | 'road' = 'field') {
  const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
  const f = s.fields.find(f => f.num === 1)!;
  Object.assign(f, { cells: undefined, state: 'STUBBLE', crop: null, growth: 0 });
  let t = s.vehicles.find(v => v.model === model) as Vehicle | undefined;
  if (!t) { t = { ...s.vehicles.find(v => v.model === 't_rusty')!, id: 900, model }; s.vehicles.push(t); }
  step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
  if (where === 'road') { t.pos = { x: 460, y: 300 }; t.dir = { x: 0, y: 1 }; }
  else { t.pos = { x: f.rect.x + 4, y: f.rect.y + f.rect.h / 2 }; t.dir = { x: 1, y: 0 }; }
  t.speed = 0;
  if (tool) {
    let p = s.vehicles.find(v => v.model === tool);
    if (!p) { p = { ...s.vehicles.find(v => v.model === 'p_small')!, id: 901, model: tool }; s.vehicles.push(p); }
    attach(s, t, p); pullImplement(s, t); p.lowered = true;
  }
  step(s, [{ type: 'gear', by: ME, vehicle: t.id, gear }]);
  step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: 100 }]);
  const gears: string[] = []; let lug = 0;
  for (let i = 0; i < ticks && t.drive; i++) {
    step(s);
    const e = t.drive?.eng;
    if (!e) continue;
    const g = gearLabel(e, gear, specOf(model).hydro);
    if (gears[gears.length - 1] !== g) gears.push(g);
    if (e.lug > lug) lug = e.lug;
  }
  return { kmh: t.speed * 3.6, blown: !!t.engineOut, strain: t.strain ?? 0, gears, lug, load: t.drive?.eng?.load ?? 0 };
}

describe('drivetrain', () => {
  it('a diesel torque curve: rises to its peak below rated revs, the governor cuts it to nothing just over rated', () => {
    for (const m of [...TRACTORS, 'h_starter']) {
      const s = specOf(m);
      expect(torqueAt(s, s.peak)).toBeCloseTo(s.tPeak, 6);
      expect(torqueAt(s, s.rated)).toBeCloseTo(s.tRated, 6);
      expect(s.tRated * s.rated * 0.10471975511965977 / 745.7).toBeCloseTo(MACHINES[m].hp ?? 0, 3); // rated power = the machine's hp
      expect(torqueAt(s, s.idle)).toBeGreaterThan(s.tRated * 0.8);        // a diesel pulls low down
      expect(torqueAt(s, s.hi)).toBe(0);
      expect(torqueAt(s, (s.rated + s.hi) / 2)).toBeCloseTo(s.tRated / 2, 6);
      for (let r = s.peak; r < s.hi; r += 50) expect(torqueAt(s, r + 50)).toBeLessThanOrEqual(torqueAt(s, r));
    }
    expect(specOf('t_rusty').road).toHaveLength(3); expect(specOf('t_rusty').field).toHaveLength(5);
    expect(specOf('t_mid').road).toHaveLength(4); expect(specOf('t_mid').field).toHaveLength(7);
    expect(specOf('h_starter').hydro).toBe(true);
  });

  it('on the road every tractor climbs through its gears in order, never hunting, to its top speed', () => {
    for (const m of TRACTORS) {
      const r = run(m, null, 'D', 250, 'road');
      expect(r.kmh, m).toBeGreaterThan((MACHINES[m].roadSpeed ?? 8) * 3.6 - 0.5);
      expect(r.gears, m).toEqual(specOf(m).road.map((_, i) => `D${i + 1}`)); // D1, D2, D3… once each
      expect(r.lug, m).toBeLessThan(0.3);
    }
  });

  it('every plough and cultivator a tractor has the power for works in L at a proper speed', () => {
    for (const m of TRACTORS) for (const p of HEAVY) {
      if ((MACHINES[m].hp ?? 0) < (MACHINES[p].hpNeeded ?? 0)) continue;
      const r = run(m, p, 'L', 200);
      expect(r.blown, `${m}+${p}`).toBe(false);
      expect(r.strain, `${m}+${p}`).toBe(0);
      expect(r.kmh, `${m}+${p}`).toBeGreaterThan(14);
      expect(r.kmh, `${m}+${p}`).toBeLessThan(26);
    }
  });

  it('in D a tool matched to the tractor lugs it until it blows; one with power to spare pulls it in D', () => {
    for (const m of TRACTORS) for (const p of HEAVY) {
      const hp = MACHINES[m].hp ?? 0, need = MACHINES[p].hpNeeded ?? 0;
      if (hp < need) continue;
      const r = run(m, p, 'D', 120);
      if (hp <= need * 1.2) { expect(r.lug, `${m}+${p}`).toBeGreaterThan(0.5); expect(r.blown, `${m}+${p}`).toBe(true); }
      else if (hp >= need * 1.5) { expect(r.blown, `${m}+${p}`).toBe(false); expect(r.kmh, `${m}+${p}`).toBeGreaterThan(5); }
    }
  });

  it('a full trailer on a harvested field: L pulls it away, D lugs (the driver is told to shift to L); on the road D is fine', () => {
    const go = (gear: 'D' | 'L', road: boolean) => {
      const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
      const f = s.fields.find(f => f.num === 1)!;
      Object.assign(f, { cells: undefined, state: 'STUBBLE', crop: null, growth: 0 });
      const t = s.vehicles.find(v => v.model === 't_rusty')!, tr = s.vehicles.find(v => v.model === 'tr_small')!;
      step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
      t.pos = road ? { x: 460, y: 300 } : { x: f.rect.x + 14, y: f.rect.y + f.rect.h / 2 }; t.dir = road ? { x: 0, y: 1 } : { x: 1, y: 0 }; t.speed = 0;
      tr.tank = { litres: MACHINES.tr_small.capacity!, good: 'wheat' } as Vehicle['tank'];
      attach(s, t, tr); pullImplement(s, t);
      step(s, [{ type: 'gear', by: ME, vehicle: t.id, gear }]);
      step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: 100 }]);
      let lug = 0;
      for (let i = 0; i < 100; i++) { step(s); lug = Math.max(lug, t.drive!.eng!.lug); }
      return { kmh: t.speed * 3.6, lug, blown: !!t.engineOut, strain: t.strain ?? 0 };
    };
    const d = go('D', false), l = go('L', false), road = go('D', true);
    expect(d.kmh).toBeLessThan(4); expect(d.lug).toBeGreaterThan(0.6);
    expect(d.blown).toBe(false); expect(d.strain).toBe(0);              // a trailer is no plough: it lugs, it doesn't blow
    expect(l.kmh).toBeGreaterThan(10); expect(l.lug).toBeLessThan(0.6);
    expect(road.kmh).toBeGreaterThan(12);
  });

  it('the plough down: the engine works flat out and the rig runs slower than with it up', () => {
    const up = run('t_mid', null, 'L', 150), down = run('t_mid', 'p_mid', 'L', 150);
    expect(down.kmh).toBeLessThan(up.kmh * 0.85);
    expect(down.load).toBeGreaterThan(0.8);
    expect(up.load).toBeLessThan(0.5);
    expect(Math.max(up.lug, down.lug)).toBeLessThan(0.5);                // working hard is not lugging
  });

  it('off the gas in gear the engine brakes; in neutral it rolls on', () => {
    const s = specOf('t_mid');
    const L = { mass: 5000, driven: 5000, braked: 5000, draft: 0, pto: 0 }, g = { crr: 0.02, mu: 0.8 };
    const inGear = newEng(s), free = newEng(s);
    let a = 0, b = 0;
    for (let i = 0; i < 80; i++) { a = driveStep(a, 4, 0, 'L', 1, inGear, s, L, g, 0.1); b = driveStep(b, 4, 0, 'L', 1, free, s, L, g, 0.1); }
    expect(a).toBeGreaterThan(3.5);
    for (let i = 0; i < 20; i++) { a = driveStep(a, 0, 0, 'L', 0, inGear, s, L, g, 0.1); b = driveStep(b, 0, 0, 'N', 0, free, s, L, g, 0.1); }
    expect(a).toBeLessThan(b * 0.85);
    expect(inGear.load).toBeLessThan(0.1);                                // over-run: no fuel
  });

  it('neutral: the pedal revs the engine, nothing moves', () => {
    const s = specOf('t_small'), e = newEng(s);
    const L = { mass: 4000, driven: 4000, braked: 4000, draft: 0, pto: 0 }, g = { crr: 0.02, mu: 0.8 };
    let v = 0;
    for (let i = 0; i < 20; i++) v = driveStep(v, 0, 0, 'N', 1, e, s, L, g, 0.1);
    expect(v).toBe(0);
    expect(e.rpm).toBeGreaterThan(s.rated);
    for (let i = 0; i < 30; i++) driveStep(v, 0, 0, 'N', 0, e, s, L, g, 0.1);
    expect(e.rpm).toBeLessThan(s.idle + 30);
  });

  it('a running PTO tool loads the engine and holds its revs up', () => {
    const s = specOf('t_mid');
    const L = { mass: 6000, driven: 4600, braked: 4600, draft: 1500, pto: 0 }, g = { crr: 0.05, mu: 0.6 };
    const a = newEng(s), b = newEng(s);
    let va = 0, vb = 0;
    for (let i = 0; i < 100; i++) { va = driveStep(va, 2.5, 0, 'L', 1, a, s, L, g, 0.1); vb = driveStep(vb, 2.5, 0, 'L', 1, b, s, { ...L, pto: 50000 }, g, 0.1); }
    expect(b.load).toBeGreaterThan(a.load + 0.2);
    expect(vb).toBeGreaterThan(2.3);
  });

  it('a combine drives hydrostatically: no gear steps, smooth speed', () => {
    const r = run('h_starter', null, 'D', 120, 'road');
    expect(r.gears).toEqual(['D']);
    expect(r.kmh).toBeGreaterThan(20);
  });

  it('the engine rides in a guest’s pose and comes back the same; nonsense is refused', () => {
    const e = { rpm: 1734.25, gi: 3, range: 'L' as const, load: 0.875, lug: 0.25, slip: false, shift: 0.31, acc: -0.4 };
    expect(engFromPose([1, 2, 3, ...engToPose(e)], 3)).toEqual(e);
    expect(engFromPose([1, 2, 3], 3)).toBeUndefined();
    expect(engFromPose([...engToPose(e).slice(0, 3), 7, 0, 0, 0, 0], 0)).toBeUndefined(); // load 7
    expect(engFromPose([NaN, 0, 0, 0.5, 0, 0, 0, 0], 0)).toBeUndefined();
  });
});
