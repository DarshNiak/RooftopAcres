import { describe, expect, it } from 'vitest';
import { createFarm } from '../src/sim/state';
import { distText, machineIcon, machineName, ownMachines, placeOf, whereIs } from '../src/ui/fleetinfo';
import { POIS } from '../src/data/map';

const farm = () => createFarm({ farmId: 'f1', name: 'Test', owner: 'yumpri' });

describe('🚜 Fleet', () => {
  it('lists the farm’s own machines (not the lorry passing through), each with an icon and a name', () => {
    const s = farm();
    const own = ownMachines(s);
    expect(own.length).toBeGreaterThan(0);
    for (const v of own) { expect(machineIcon(v)).toBeTruthy(); expect(machineName(s, v)).toBeTruthy(); }
    expect(own.some(v => v.model === 'npc_truck')).toBe(false);
  });
  it('numbers two machines of the same make so they can be told apart', () => {
    const s = farm();
    const t = ownMachines(s).find(v => v.kind === 'tractor')!;
    s.vehicles.push({ ...structuredClone(t), id: 999 });
    const both = ownMachines(s).filter(v => v.model === t.model);
    expect(both.map(v => machineName(s, v))).toEqual([expect.stringMatching(/#1$/), expect.stringMatching(/#2$/)]);
  });
  it('says where a machine is and what it’s doing', () => {
    const s = farm();
    const f = s.fields[0];
    const yard = POIS.find(p => p.kind === 'farmyard')!.rect;
    expect(placeOf(s, f.rect.x + 3, f.rect.y + 3)).toBe(`Field ${f.num}`);
    expect(placeOf(s, yard.x + yard.w / 2, yard.y + yard.h / 2)).toBe('the farmyard');
    const t = ownMachines(s).find(v => v.kind === 'tractor')!;
    t.mode = 'parked'; delete t.drive; delete t.errand; delete t.mud;
    expect(whereIs(s, t, 'yumpri')).toMatch(/^🅿️ Parked · /);
    t.drive = { by: 'vortex', steer: 0, throttle: 0 };
    expect(whereIs(s, t, 'yumpri')).toMatch(/^🧑‍🌾 vortex is driving it/);
    t.drive.by = 'yumpri';
    expect(whereIs(s, t, 'yumpri')).toMatch(/^🧑‍🌾 You are driving it/);
    delete t.drive; t.mud = { depth: 1, stuck: true };
    expect(whereIs(s, t, 'yumpri')).toMatch(/^🟤 Stuck in mud/);
    const tool = ownMachines(s).find(v => v.kind === 'implement')!;
    tool.attachedTo = t.id;
    expect(whereIs(s, tool, 'yumpri')).toContain(`🔗 On ${machineName(s, t)}`);
  });
  it('distances read as metres, then kilometres', () => {
    expect(distText(42.4)).toBe('42 m');
    expect(distText(1530)).toBe('1.5 km');
  });
});

describe('🧭 guide compass', () => {
  it('turns the short way round, a bit each frame, and settles on the way to go', async () => {
    const { turnToward } = await import('../src/ui/navhud');
    // from just under +180° to just over -180°: a small turn, not most of a circle
    const a = turnToward(3.1, -3.1, 0.5);
    expect(Math.abs(a - 3.1)).toBeLessThan(0.1);
    let x = 0;
    const seen: number[] = [];
    for (let i = 0; i < 30; i++) { x = turnToward(x, Math.PI / 2, 1 - Math.exp(-(1 / 60) * 7)); seen.push(x); }
    // smooth: no frame jumps more than a little, and it gets most of the way within half a second
    for (let i = 1; i < seen.length; i++) expect(seen[i] - seen[i - 1]).toBeLessThan(0.2);
    expect(seen.at(-1)!).toBeGreaterThan(Math.PI / 2 * 0.95);
  });
});
