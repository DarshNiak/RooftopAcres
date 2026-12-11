import { describe, expect, it } from 'vitest';
import { createFarm, FORMAT_VERSION, type GameState } from '../src/sim/state';
import { apply } from '../src/sim/commands';
import { drainEvents } from '../src/sim/events';
import { DAY_MS } from '../src/sim/presence';
import { bestSlot, goldUnlocked, newTeamJob, parcelRule, quorum, teamLive, teamRecord } from '../src/sim/team';
import { migrate } from '../src/save/migrate';

const A = 'yumpri', B = 'vortex', C = 'kiwi';
// 2026-12-10 was a Thursday; wall days are counted from 1970-01-01 (a Thursday, DOW 3)
const THU = Date.UTC(2026, 11, 10, 19), MON = Date.UTC(2026, 11, 7, 10);

function farm(week = 1, members = [B]): GameState {
  const s = createFarm({ farmId: 'f', name: 'T', owner: A });
  s.members.push(...members);
  s.presence!.wall = MON;
  s.team = newTeamJob(s, week);
  drainEvents();
  return s;
}
const kindOf = (w: number) => ['harvest', 'contract', 'bee'][w % 3];

describe('team jobs (M8)', () => {
  it('rotates kinds by week and lends neighbour fields', () => {
    for (const w of [3, 4, 5]) {
      const s = farm(w);
      expect(s.team!.kind).toBe(kindOf(w));
      if (s.team!.kind === 'contract') expect(s.team!.parcels).toHaveLength(0);
      else {
        expect(s.team!.parcels.length).toBeGreaterThan(0);
        for (const id of s.team!.parcels) expect(s.fields.find(f => f.id === id)!.owned).toBe(false);
      }
      expect(s.team!.reward % 100).toBe(0);
    }
  });

  it('a hello in a new week starts that week’s job', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: A });
    expect(s.team).toBeUndefined();
    expect(apply(s, { type: 'hello', by: A, now: THU })).toBeNull();
    expect(s.team).toBeDefined();
  });

  it('quorum is half the farm, at least two', () => {
    expect(quorum(farm(3, []))).toBe(2);
    expect(quorum(farm(3, [B, C]))).toBe(2);
    expect(quorum(farm(3, [B, C, 'd', 'e']))).toBe(3);
  });

  it('finale needs the window, the quorum and the team’s own hands; prep is free', () => {
    const s = farm(3); // harvest
    const f = s.fields.find(x => x.id === s.team!.parcels[0])!;
    s.team!.week = Math.floor((Math.floor(MON / DAY_MS) + 3) / 7);
    expect(parcelRule(s, f, 'harvest', false)).toMatch(/Thursday/);
    s.presence!.wall = THU;
    expect(parcelRule(s, f, 'harvest', false)).toMatch(/Needs 2 farmers/);
    expect(apply(s, { type: 'online', by: A, users: [A, B, 'stranger'] })).toBeNull();
    expect(s.online).toEqual([A, B]);
    expect(teamLive(s)).toBe(true);
    expect(parcelRule(s, f, 'harvest', false)).toBeNull();
    expect(parcelRule(s, f, 'harvest', true)).toMatch(/team/);
    const bee = farm(5);
    const g = bee.fields.find(x => x.id === bee.team!.parcels[0])!;
    expect(parcelRule(bee, g, 'plough', true)).toBeNull();
    expect(parcelRule(bee, g, 'sow', false)).toMatch(/Thursday/);
  });

  it('seed store takes grain, credits the giver and pays out the contract', () => {
    const s = farm(4); // contract
    const t = s.team!;
    expect(apply(s, { type: 'teamStore', by: B, good: 'wheat', litres: 100 })).toMatch(/No wheat/);
    s.storage.wheat = t.store + t.target + 500;
    const money = s.money;
    expect(apply(s, { type: 'teamStore', by: B, good: 'wheat', litres: 1e9 })).toBeNull();
    expect(t.stored).toBe(t.store);
    expect(t.got).toBe(t.target);
    expect(t.done).toBe(true);
    expect(s.money - money).toBe(t.paid);
    expect(t.paid).toBe(Math.round((t.reward + t.store * 0.2) / 10) * 10);
    expect(s.storage.wheat).toBe(500);
    expect(s.trophies).toHaveLength(1);
    expect(s.trophies[0].farmers).toEqual([B]);
    expect(drainEvents().some(e => e.k === 'teamDone')).toBe(true);
    expect(apply(s, { type: 'teamStore', by: B, good: 'wheat', litres: 1 })).toMatch(/No team job/);
  });

  it('mill deliveries count only while the team is live', () => {
    const s = farm(4);
    const t = s.team!;
    t.week = Math.floor((Math.floor(THU / DAY_MS) + 3) / 7);
    s.presence!.wall = THU;
    const ev = [{ k: 'delivered', by: A, drop: 'mill', litres: 1000 } as any];
    teamRecord(s, ev);
    expect(t.got).toBe(0);
    s.online = [A, B];
    teamRecord(s, ev);
    expect(t.got).toBe(1000);
    expect(t.live).toEqual([A]);
  });

  it('farm-night votes pick the most popular slot', () => {
    const s = farm(3);
    apply(s, { type: 'teamVote', by: A, slot: 3, on: true });
    apply(s, { type: 'teamVote', by: B, slot: 3, on: true });
    apply(s, { type: 'teamVote', by: B, slot: 1, on: true });
    expect(bestSlot(s.team!)).toBe(3);
    apply(s, { type: 'teamVote', by: A, slot: 3, on: false });
    expect(bestSlot(s.team!)).toBe(1);
    expect(apply(s, { type: 'teamVote', by: A, slot: 9, on: true })).toMatch(/Pick/);
  });

  it('Co-op Gold machines unlock after two trophies', () => {
    const s = farm(3);
    s.money = 1e7;
    expect(apply(s, { type: 'buyMachine', by: A, model: 't_gold' })).toBeTruthy();
    s.trophies.push({ week: 1, kind: 'bee', name: 'x', farmers: [A], day: 1 }, { week: 2, kind: 'bee', name: 'x', farmers: [A], day: 1 });
    expect(goldUnlocked(s)).toBe(true);
    expect(apply(s, { type: 'buyMachine', by: A, model: 't_gold' })).toBeNull();
  });

  it('netKey is trust-on-first-use', () => {
    const s = farm(3);
    apply(s, { type: 'netKey', by: A, user: B, key: 'one' });
    apply(s, { type: 'netKey', by: A, user: B, key: 'two' });
    expect(s.netKeys[B]).toBe('one');
  });

  it('v7 saves gain online / netKeys / trophies', () => {
    const s: any = createFarm({ farmId: 'f', name: 'T', owner: A });
    delete s.online; delete s.netKeys; delete s.trophies; s.formatVersion = 7;
    const m = migrate(s);
    expect(m.formatVersion).toBe(FORMAT_VERSION);
    expect(m.online).toEqual([]); expect(m.netKeys).toEqual({}); expect(m.trophies).toEqual([]);
  });
});
