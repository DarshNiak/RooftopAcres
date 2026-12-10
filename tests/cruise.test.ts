// Cruise control (M5.1A): the client-side controller decides the throttle of the
// `drive` commands; here it drives the real sim tick by tick, like the UI would.
import { describe, expect, it } from 'vitest';
import { createFarm, type GameState, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { topSpeed } from '../src/sim/manual';
import { cruiseStep, newCruise, quantise, toggleCruise, type CruiseState } from '../src/ui/cruise';
import type { Command } from '../src/sim/commands';

const ME = 'yumpri';

/** Drive down the main road; `pedals(tick)` gives gas / brake like a player's fingers. */
function cruiseRun(s: GameState, t: Vehicle, cc: CruiseState, ticks: number, pedals: (i: number) => [number, number] = () => [0, 0]) {
  let sent = NaN;
  const speeds: number[] = [];
  let cancelled = false;
  for (let i = 0; i < ticks; i++) {
    const [gas, brake] = pedals(i);
    const manual = gas > 0 && brake === 0 ? gas : brake > 0 ? -brake : 0;
    const r = cruiseStep(cc, t.speed, topSpeed(s, t), gas, brake, manual);
    cc = r.next; cancelled ||= r.cancelled;
    const q = quantise(r.throttle);
    const cmds: Command[] = q !== sent ? [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: q }] : [];
    sent = q;
    step(s, cmds);
    speeds.push(t.speed);
  }
  return { cc, speeds, cancelled };
}

function onRoad() {
  const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
  const t = s.vehicles.find(v => v.model === 't_rusty')!;
  expect(step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }])).toEqual([null]);
  t.pos = { x: 460, y: 420 }; t.dir = { x: 0, y: 1 }; // on the main road, heading south
  return { s, t };
}

describe('cruise control (M5.1A)', () => {
  it('from a standstill picks a relaxed speed and holds it steadily with no pedal', () => {
    const { s, t } = onRoad();
    const top = topSpeed(s, t);
    const cc = toggleCruise(newCruise(), t.speed, top);
    expect(cc.target).toBeCloseTo(top * 0.6, 5);
    const { speeds } = cruiseRun(s, t, cc, 300); // 30 s
    const tail = speeds.slice(-100);
    for (const v of tail) expect(Math.abs(v - cc.target!)).toBeLessThan(0.4);
    expect(Math.max(...speeds)).toBeLessThan(cc.target! + 0.8); // no big overshoot
  });

  it('holds the speed you were doing when switched on', () => {
    const { s, t } = onRoad();
    for (let i = 0; i < 12; i++) step(s, i ? [] : [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: 100 }]);
    const v0 = t.speed;
    expect(v0).toBeGreaterThan(0.8);
    const cc = toggleCruise(newCruise(), v0, topSpeed(s, t));
    expect(cc.target).toBeCloseTo(v0, 5);
    const { speeds } = cruiseRun(s, t, cc, 200);
    expect(Math.abs(speeds[speeds.length - 1] - v0)).toBeLessThan(0.4);
  });

  it('gas drives faster and the new speed is held on release; brake cancels', () => {
    const { s, t } = onRoad();
    const top = topSpeed(s, t);
    let cc = toggleCruise(newCruise(), 0, top);
    cc = cruiseRun(s, t, cc, 150).cc;
    const slow = cc.target!;
    // press the gas for 2 s, then let go
    const r = cruiseRun(s, t, cc, 200, i => (i < 20 ? [1, 0] : [0, 0]));
    expect(r.cc.target!).toBeGreaterThan(slow + 0.3);
    expect(Math.abs(r.speeds[r.speeds.length - 1] - r.cc.target!)).toBeLessThan(0.4);
    // a touch of brake switches cruise off
    const b = cruiseRun(s, t, r.cc, 5, i => (i === 0 ? [0, 1] : [0, 0]));
    expect(b.cancelled).toBe(true);
    expect(b.cc.target).toBeNull();
  });

  it('toggling again turns it off', () => {
    const on = toggleCruise(newCruise(), 3, 8);
    expect(on.target).toBe(3);
    expect(toggleCruise(on, 3, 8).target).toBeNull();
  });
});
