// M7 presence (§17): the journal records who did what, hand-offs between friends,
// thanks, notes, gifts, keepsakes, the shared weekly goal and drive tracks — and
// survives the trip through a save file to a friend's browser.
import { describe, expect, it } from 'vitest';
import { createFarm, FORMAT_VERSION, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { handoffs, record, unseen, DAY_MS, LOG_MAX } from '../src/sim/presence';
import { migrate } from '../src/save/migrate';
import { makeBlob } from '../src/save/store';
import { readState } from '../src/save/session';

const A = 'yumpri', B = 'hsay';
const T0 = Date.UTC(2026, 11, 7, 9); // a Monday morning
const field = (s: GameState, n: number) => s.fields.find(f => f.num === n)!;
const run = (s: GameState, until: () => boolean, max: number) => { let n = 0; while (!until() && n < max) { step(s); n++; } drainEvents(); return n; };
const ok = (s: GameState, c: Parameters<typeof step>[1]) => expect(step(s, c)).toEqual(c!.map(() => null));
function farm() {
  const s = createFarm({ farmId: 'f', name: 'T', owner: A });
  ok(s, [{ type: 'addMember', by: A, user: B }, { type: 'hello', by: A, now: T0 }]);
  drainEvents();
  return s;
}

describe('presence journal (§17)', () => {
  it('records who ploughed, sowed, harvested and sold — and the hand-off between friends', () => {
    const s = farm();
    expect(s.presence.log.map(e => e.k)).toEqual(['join']);
    ok(s, [{ type: 'startJob', by: A, kind: 'plough', fieldId: field(s, 1).id }]);
    run(s, () => !s.jobs.length, 8000);
    ok(s, [{ type: 'hello', by: B, now: T0 + 3600_000 }, { type: 'startJob', by: B, kind: 'sow', fieldId: field(s, 1).id, crop: 'wheat' }]);
    run(s, () => !s.jobs.length, 8000);
    run(s, () => field(s, 1).state === 'READY', 5 * 7200);
    ok(s, [{ type: 'hireContractor', by: B, fieldId: field(s, 1).id }]);
    run(s, () => !s.jobs.length, 12000);
    ok(s, [{ type: 'sell', by: A, good: 'wheat', litres: s.storage.wheat! }]);
    run(s, () => !s.trucks.length, 3000);

    const lines = s.presence.log.map(e => `${e.who}:${e.k}${e.d.op ? ':' + e.d.op : ''}`);
    expect(lines).toEqual(expect.arrayContaining([`${A}:work:plough`, `${B}:work:sow`, `${B}:harvest`, `${A}:sale`]));
    const h = s.presence.log.find(e => e.k === 'harvest')!;
    expect(h.d).toMatchObject({ field: 1, good: 'wheat' });
    expect(h.w).toBe(T0 + 3600_000);
    const chain = handoffs(s.presence.log).get(h.id)!;
    expect(chain.steps).toEqual([{ who: A, op: 'plough' }, { who: B, op: 'sow' }, { who: B, op: 'harvest' }]);
    // the hired machines left tracks for the replay, credited to whoever hired them
    expect(s.presence.tracks.some(t => t.who === A && t.hired && t.pts.length >= 10)).toBe(true);
    expect(s.presence.tracks.some(t => t.who === B)).toBe(true);
    // B hasn't seen A's work yet; once seen, it's gone from "unseen"
    expect(unseen(s, B).some(e => e.who === A && e.k === 'sale')).toBe(true);
    ok(s, [{ type: 'seen', by: B, upTo: s.presence.seq }]);
    expect(unseen(s, B)).toEqual([]);
  }, 30000);

  it('a job finished by someone else is a relay line', () => {
    const s = farm();
    record(s, [{ k: 'fieldDone', fieldId: field(s, 1).id, kind: 'plough', perfect: true, by: A, hand: true, fin: B }]);
    expect(s.presence.log.at(-1)).toMatchObject({ who: B, k: 'work', d: { op: 'plough', started: A, perfect: true, hand: true } });
  });

  it('thanks: once per line, never yourself', () => {
    const s = farm();
    s.money = 1e6;
    ok(s, [{ type: 'buyField', by: A, fieldId: field(s, 4).id }]);
    const buy = s.presence.log.filter(e => e.k === 'buy').at(-1)!;
    expect(step(s, [{ type: 'thanks', by: A, ref: buy.id }])[0]).toMatch(/you/);
    ok(s, [{ type: 'thanks', by: B, ref: buy.id }]);
    expect(step(s, [{ type: 'thanks', by: B, ref: buy.id }])[0]).toMatch(/Already/);
    expect(s.presence.log.at(-1)).toMatchObject({ who: B, k: 'thanks', d: { to: A, ref: buy.id } });
  });

  it('notice board: pin, claim, done (with an automatic thanks), take down', () => {
    const s = farm();
    expect(step(s, [{ type: 'note', by: A, text: '  ' }])[0]).toMatch(/Write/);
    expect(step(s, [{ type: 'note', by: A, text: 'x'.repeat(81) }])[0]).toMatch(/80/);
    ok(s, [{ type: 'note', by: A, text: 'Harvest me when ripe 🌾', field: 2 }]);
    const n = s.presence.notes[0];
    ok(s, [{ type: 'noteAct', by: B, id: n.id, act: 'claim' }]);
    expect(step(s, [{ type: 'noteAct', by: A, id: n.id, act: 'claim' }])[0]).toMatch(/hsay is already/);
    ok(s, [{ type: 'noteAct', by: B, id: n.id, act: 'done' }]);
    expect(s.presence.log.slice(-2).map(e => `${e.who}:${e.k}`)).toEqual([`${B}:noteDone`, `${A}:thanks`]);
    expect(step(s, [{ type: 'noteAct', by: B, id: n.id, act: 'remove' }])[0]).toMatch(/Only/);
    ok(s, [{ type: 'noteAct', by: A, id: n.id, act: 'remove' }]);
    expect(s.presence.notes).toEqual([]);
  });

  it('gifts: a flower a day, goods from storage, only the recipient unwraps', () => {
    const s = farm();
    expect(step(s, [{ type: 'gift', by: A, to: A }])[0]).toMatch(/someone else/);
    expect(step(s, [{ type: 'gift', by: A, to: 'stranger' }])[0]).toMatch(/not on this farm/);
    ok(s, [{ type: 'gift', by: A, to: B }]);
    expect(step(s, [{ type: 'gift', by: A, to: B }])[0]).toMatch(/One flower a day/);
    ok(s, [{ type: 'hello', by: A, now: T0 + DAY_MS }, { type: 'gift', by: A, to: B }]);
    s.storage.wheat = 1000;
    expect(step(s, [{ type: 'gift', by: A, to: B, good: 'wheat', litres: 2000 }])[0]).toMatch(/Only 1000/);
    ok(s, [{ type: 'gift', by: A, to: B, good: 'wheat', litres: 600 }]);
    expect(s.storage.wheat).toBe(400);
    const crate = s.presence.gifts.find(g => g.good)!;
    expect(step(s, [{ type: 'openGift', by: A, id: crate.id }])[0]).toMatch(/for hsay/);
    ok(s, [{ type: 'openGift', by: B, id: crate.id }]);
    expect(s.storage.wheat).toBe(1000);
    expect(s.presence.gifts).toHaveLength(2);
  });

  it('keepsakes go on the porch', () => {
    const s = farm();
    expect(step(s, [{ type: 'keepsake', by: B, item: 'piano' }])[0]).toMatch(/Unknown/);
    ok(s, [{ type: 'keepsake', by: B, item: 'kite' }]);
    expect(s.presence.keepsakes).toEqual({ [B]: 'kite' });
    expect(s.presence.log.at(-1)).toMatchObject({ who: B, k: 'keepsake', d: { item: 'kite' } });
  });

  it('the weekly goal is shared: contributions per farmer, one reward for the farm, new goal next week', () => {
    const s = farm();
    const g = s.presence.week!;
    expect(g.target).toBeGreaterThan(0);
    g.kind = 'sell'; g.target = 1000;
    const m0 = s.money;
    record(s, [{ k: 'sold', good: 'wheat', litres: 400, coins: 500, by: A }, { k: 'sold', good: 'wheat', litres: 700, coins: 800, by: B }]);
    expect(g.got).toEqual({ [A]: 400, [B]: 700 });
    expect(g.done).toBe(true);
    expect(s.money - m0).toBe(g.reward);
    expect(drainEvents().some(e => e.k === 'weekGoal')).toBe(true);
    ok(s, [{ type: 'hello', by: A, now: T0 + 7 * DAY_MS }]);
    expect(s.presence.week!.week).toBe(g.week + 1);
    expect(s.presence.week!.done).toBeUndefined();
  });

  it('the log is bounded and travels in the save (v6 saves migrate)', () => {
    const s = farm();
    for (let i = 0; i < LOG_MAX + 50; i++) record(s, [{ k: 'chest', by: A, coins: 1, xp: 0, streak: 1 }]);
    expect(s.presence.log).toHaveLength(LOG_MAX);
    const b = makeBlob(s, { rev: 0 }, A, T0);
    expect(readState(structuredClone(b))!.presence.seq).toBe(s.presence.seq);
    expect(JSON.stringify(b).length).toBeLessThan(400_000);
    const old: any = structuredClone(s);
    delete old.presence; old.formatVersion = 6;
    const m = migrate(old);
    expect(m.formatVersion).toBe(FORMAT_VERSION);
    expect(m.presence.log).toEqual([]);
  });
});
