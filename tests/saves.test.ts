// M6 save system: offline catch-up (§4.4), the Saver's revisions / lineage / rolling backups
// (§19.2, §19.4), opening a damaged save, .farm export/import and reconcile (§19.3).
import { describe, expect, it } from 'vitest';
import { createFarm, FORMAT_VERSION, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { CATCHUP_MAX_DAYS, offlineDays } from '../src/sim/catchup';
import { dailyUpkeep } from '../src/sim/economy';
import { MemoryProvider, makeBlob, type SaveBlob } from '../src/save/store';
import { Saver, applyImport, decodeFarm, encodeFarm, farmFileName, openFarm, planImport, relation, restoreBackup } from '../src/save/session';

const ME = 'yumpri';
const H = 3_600_000;
const field = (s: GameState, n: number) => s.fields.find(f => f.num === n)!;
function run(s: GameState, until: () => boolean, max: number) { let n = 0; while (!until() && n < max) { step(s); n++; } drainEvents(); return n; }
const away = (s: GameState, ms: number) => {
  expect(step(s, [{ type: 'catchUp', by: ME, awayMs: ms }])).toEqual([null]);
  const ev = drainEvents();
  return ev.find(e => e.k === 'away') as Extract<(typeof ev)[number], { k: 'away' }> | undefined;
};
function sown(): GameState {
  const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
  step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: field(s, 1).id }]); run(s, () => !s.jobs.length, 8000);
  step(s, [{ type: 'startJob', by: ME, kind: 'sow', fieldId: field(s, 1).id, crop: 'wheat' }]); run(s, () => !s.jobs.length, 8000);
  return s;
}

describe('offline catch-up (§4.4)', () => {
  it('converts real time at 1 h = 1 game day, capped at 3, ignoring under 2 minutes', () => {
    expect(offlineDays(60_000)).toBe(0);
    expect(offlineDays(H)).toBe(1);
    expect(offlineDays(30 * H)).toBe(CATCHUP_MAX_DAYS);
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    const same = structuredClone(s);
    step(same); drainEvents();
    expect(away(s, 90_000)).toBeUndefined(); // too short: just an ordinary tick
    expect(JSON.stringify(s)).toBe(JSON.stringify(same));
    expect(step(s, [{ type: 'catchUp', by: ME, awayMs: NaN }])[0]).toMatch(/Bad/);
  });

  it('moves the calendar, ripens crops and charges half upkeep — fast and deterministic', () => {
    const a = sown(), b = structuredClone(a);
    const day0 = a.clock.day, min0 = a.clock.minute, m0 = a.money;
    const up = dailyUpkeep(a);
    const t0 = performance.now();
    const e = away(a, 5 * 24 * H)!; // five real days → capped at 3 game days
    const ms = performance.now() - t0;
    console.log(`catch-up (3 game days, 1 sown field): ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(50);
    expect(e.summary).toMatchObject({ days: 3, capped: true, ready: [1] });
    expect(a.clock.day).toBe(day0 + 3);
    expect(a.clock.minute).toBeCloseTo(min0 + 0.2, 5); // + the step's own tick
    expect(field(a, 1).state).toBe('READY');
    expect(e.summary.upkeep).toBe(3 * Math.round((up.machines + up.fields) * 0.5));
    expect(e.summary.coins).toBe(a.money - m0);
    away(b, 5 * 24 * H);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it('a running hired job and a freight truck finish in the time away', () => {
    const s = sown();
    step(s, [{ type: 'sell', by: ME, good: 'wheat', litres: 0 }]); drainEvents();
    run(s, () => field(s, 1).state === 'READY', 5 * 7200);
    step(s, [{ type: 'hireContractor', by: ME, fieldId: field(s, 1).id }]);
    run(s, () => false, 50);
    expect(s.jobs).toHaveLength(1);
    const e = away(s, 2 * H)!;
    expect(s.jobs).toHaveLength(0);
    expect(field(s, 1).state).toBe('STUBBLE');
    expect(e.summary.jobs).toEqual([expect.objectContaining({ kind: 'harvest', field: 1, done: true })]);
    const got = s.storage.wheat ?? 0;
    expect(got).toBeGreaterThan(1000);
    step(s, [{ type: 'sell', by: ME, good: 'wheat', litres: got }]); drainEvents();
    expect(s.trucks).toHaveLength(1);
    const m = s.money;
    const e2 = away(s, H)!;
    expect(s.trucks).toHaveLength(0);
    expect(e2.summary.sold).toBeGreaterThan(1000);
    expect(s.money - m).toBe(e2.summary.coins);
  }, 20000);

  it('nothing decays and only one calm event is emitted', () => {
    const s = sown();
    run(s, () => field(s, 1).state === 'READY', 5 * 7200);
    const ev = (step(s, [{ type: 'catchUp', by: ME, awayMs: 3 * H }]), drainEvents());
    expect(field(s, 1).state).toBe('READY');
    expect(ev.map(e => e.k)).toEqual(['away']);
  }, 20000);
});

describe('saves, backups and files (§19)', () => {
  it('the Saver counts revisions, keeps a 20-long lineage and rolls the hour / day backups', async () => {
    const p = new MemoryProvider();
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    const first = makeBlob(s, { rev: 0 }, ME, 0);
    await p.save('f', first);
    const sv = new Saver(p, 'f', ME, first, [], () => { throw new Error('save failed'); });
    await sv.sessionBackup(first);
    for (let i = 1; i <= 25; i++) sv.save(s, i * 1000);
    await sv.flush();
    const b = (await p.load('f'))!;
    expect(b.rev).toBe(26);
    expect(b.lineage).toHaveLength(20);
    expect(b.lineage.at(-1)).toEqual([26, ME]);
    expect(b.formatVersion).toBe(FORMAT_VERSION);
    let slots = (await p.backups('f')).map(x => x.slot).sort();
    expect(slots).toEqual(['day', 'session']); // the first save of a game day
    sv.save(s, 2 * H); await sv.flush();
    s.clock.day++; sv.save(s, 2 * H + 1000); await sv.flush();
    slots = (await p.backups('f')).map(x => x.slot).sort();
    expect(slots).toEqual(['day', 'hour', 'session']);
  });

  it('a damaged main save opens from the newest backup', async () => {
    const p = new MemoryProvider();
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    const good = makeBlob(s, { rev: 3 }, ME, 1000);
    await p.saveBackup('f', 'hour', good);
    await p.save('f', { ...good, rev: 5, state: { nonsense: true } as never });
    const o = (await openFarm(p, 'f'))!;
    expect(o.restored).toBe('hour');
    expect(o.state.name).toBe('T');
    expect(await openFarm(new MemoryProvider(), 'nope')).toBeNull();
  });

  it('restoring a backup keeps the current save as a backup and earns no catch-up', async () => {
    const p = new MemoryProvider();
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    await p.saveBackup('f', 'day', makeBlob(s, { rev: 1 }, ME, 1000));
    s.money = 42;
    await p.save('f', makeBlob(s, { rev: 2 }, ME, 2000));
    expect(await restoreBackup(p, 'f', 'day', 9999)).toBeNull();
    const b = (await p.load('f'))!;
    expect(b.state.money).not.toBe(42);
    expect(b.wallClockSavedAt).toBe(9999);
    expect((await p.backups('f')).find(x => x.slot === 'replaced')!.blob.state.money).toBe(42);
    expect(await restoreBackup(p, 'f', 'session', 1)).toMatch(/can’t/);
  });

  it('tells newer, older, same and forked copies apart by lineage', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    const a1 = makeBlob(s, { rev: 0 }, ME, 1);
    const a2 = makeBlob(s, a1, ME, 2);
    const a3 = makeBlob(s, a2, ME, 3);
    const fork = makeBlob(s, a2, 'hsay', 3);
    expect(relation(a2, a3)).toBe('newer');
    expect(relation(a3, a2)).toBe('older');
    expect(relation(a3, a3)).toBe('same');
    expect(relation(a3, fork)).toBe('forked');
  });

  it('.farm files round-trip (gzip) and reject garbage', async () => {
    const s = createFarm({ farmId: 'f', name: 'Sunny Acres!', owner: ME });
    const b = makeBlob(s, { rev: 0 }, ME, 1);
    const bytes = await encodeFarm(b);
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
    expect(await decodeFarm(bytes)).toEqual(b);
    expect(farmFileName(b)).toBe('sunny-acres-day1.farm');
    await expect(decodeFarm(new TextEncoder().encode('hello'))).rejects.toThrow();
    await expect(decodeFarm(new TextEncoder().encode('{"kind":"other"}'))).rejects.toThrow();
  });

  it('imports: new farms, access check, and the losing copy kept as a backup', async () => {
    const p = new MemoryProvider();
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    const a1 = makeBlob(s, { rev: 0 }, ME, 1);
    expect(await planImport(p, a1, 'stranger')).toMatch(/belongs to yumpri/);
    const fresh = await planImport(p, a1, ME);
    if (typeof fresh === 'string') throw new Error(fresh);
    expect(fresh.relation).toBe('new');
    await applyImport(p, fresh, true);
    s.money = 7;
    const a2: SaveBlob = makeBlob(s, a1, ME, 2);
    const newer = await planImport(p, a2, ME);
    if (typeof newer === 'string') throw new Error(newer);
    expect(newer.relation).toBe('newer');
    await applyImport(p, newer, false); // keep mine: the file goes to backups
    expect((await p.load('f'))!.rev).toBe(1);
    expect((await p.backups('f')).find(x => x.slot === 'replaced')!.blob.rev).toBe(2);
    await applyImport(p, newer, true);
    expect((await p.load('f'))!.state.money).toBe(7);
    expect((await p.backups('f')).find(x => x.slot === 'replaced')!.blob.rev).toBe(1);
  });
});
