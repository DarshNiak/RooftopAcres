import { describe, expect, it } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { apply } from '../src/sim/commands';
import { drainEvents } from '../src/sim/events';

const A = 'yumpri', B = 'vortex', C = 'kiwi';

function farm(): GameState {
  const s = createFarm({ farmId: 'f', name: 'T', owner: A });
  s.members.push(B, C);
  drainEvents();
  return s;
}
const tractors = (s: GameState) => s.vehicles.filter(v => v.kind === 'tractor');

describe('welcome tractor and ride along (M8.6)', () => {
  it('gives a second tractor the first time two farmers are online, once', () => {
    const s = farm();
    expect(tractors(s)).toHaveLength(1);
    apply(s, { type: 'online', by: A, users: [A] });
    expect(tractors(s)).toHaveLength(1);
    apply(s, { type: 'online', by: A, users: [A, B] });
    expect(tractors(s)).toHaveLength(2);
    expect(drainEvents().some(e => e.k === 'welcomeTractor')).toBe(true);
    apply(s, { type: 'online', by: A, users: [A] });
    apply(s, { type: 'online', by: A, users: [A, B] });
    expect(tractors(s)).toHaveLength(2);
  });

  it('does not add one when the farm already has two tractors', () => {
    const s = farm();
    s.vehicles.push({ ...tractors(s)[0], id: s.nextId++ });
    apply(s, { type: 'online', by: A, users: [A, B] });
    expect(tractors(s)).toHaveLength(2);
    expect(s.helper).toBe(true);
  });

  it('a friend rides along and works the tool, but cannot steer or hitch', () => {
    const s = farm();
    apply(s, { type: 'online', by: A, users: [A, B, C] });
    const t = tractors(s)[0];
    expect(apply(s, { type: 'ride', by: B, vehicle: t.id })).toMatch(/Nobody/);
    expect(apply(s, { type: 'enterDrive', by: A, vehicle: t.id })).toBeNull();
    expect(apply(s, { type: 'ride', by: A, vehicle: t.id })).toMatch(/driver/);
    expect(apply(s, { type: 'ride', by: B, vehicle: t.id })).toBeNull();
    expect(t.rider).toBe(B);
    expect(apply(s, { type: 'ride', by: C, vehicle: t.id })).toMatch(/already/);
    // the starter plough is hitched; the rider lowers it
    const plough = s.vehicles.find(v => v.kind === 'implement')!;
    t.implement = plough.id; plough.attachedTo = t.id;
    expect(apply(s, { type: 'drive', by: B, vehicle: t.id, steer: 0, throttle: 50 })).toBeTruthy();
    expect(apply(s, { type: 'hitch', by: B, vehicle: t.id } as never)).toBeTruthy();
    expect(apply(s, { type: 'lowerTool', by: B, vehicle: t.id, down: true })).toBeNull();
    expect(plough.lowered).toBe(true);
    expect(apply(s, { type: 'lowerTool', by: C, vehicle: t.id, down: false })).toBeTruthy();
  });

  it('the ride ends when the driver leaves or the rider drops out', () => {
    const s = farm();
    apply(s, { type: 'online', by: A, users: [A, B] });
    const t = tractors(s)[0];
    apply(s, { type: 'enterDrive', by: A, vehicle: t.id });
    apply(s, { type: 'ride', by: B, vehicle: t.id });
    apply(s, { type: 'unride', by: B, vehicle: t.id });
    expect(t.rider).toBeUndefined();
    apply(s, { type: 'ride', by: B, vehicle: t.id });
    apply(s, { type: 'online', by: A, users: [A] });
    expect(t.rider).toBeUndefined();
    apply(s, { type: 'online', by: A, users: [A, B] });
    apply(s, { type: 'ride', by: B, vehicle: t.id });
    apply(s, { type: 'exitDrive', by: A, vehicle: t.id });
    expect(t.rider).toBeUndefined();
  });
});
