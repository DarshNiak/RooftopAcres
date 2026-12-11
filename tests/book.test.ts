import { describe, expect, it } from 'vitest';
import { createFarm, FORMAT_VERSION, type GameState } from '../src/sim/state';
import { BOOK, BOOK_BY_ID } from '../src/data/book';
import { checkBook, hasEntry, legendDone, legendProgress } from '../src/sim/book';
import { checkMilestones, milestoneCoins, stats } from '../src/sim/milestones';
import { drainEvents } from '../src/sim/events';
import { migrate } from '../src/save/migrate';

const ME = 'yumpri';
const farm = (): GameState => { const s = createFarm({ farmId: 'b', name: 'B', owner: ME }); s.money = 0; s.loan = 0; return s; };

describe('Farm Book (M12)', () => {
  it('has unique entry ids and covers every page', () => {
    expect(BOOK.length).toBeGreaterThan(60);
    expect(new Set(BOOK.map(e => e.id)).size).toBe(BOOK.length);
    expect(Object.keys(BOOK_BY_ID).length).toBe(BOOK.length);
  });
  it('stamps an entry once, pays coins, records who and when', () => {
    const s = farm(); drainEvents();
    stats(s).cropL = { wheat: 1200 };
    expect(checkBook(s, ME)).toBeGreaterThan(0);
    const r = s.book!.find(x => x.id === 'crop_wheat_1')!;
    expect(r).toMatchObject({ by: ME, day: s.clock.day });
    const m = s.money;
    expect(checkBook(s, ME)).toBe(0);
    expect(s.money).toBe(m);
    expect(s.money).toBe(milestoneCoins(s));
    expect(drainEvents().some(e => e.k === 'book' && e.id === 'crop_wheat_1')).toBe(true);
  });
  it('crop litres accumulate and unlock the bigger stamps', () => {
    const s = farm();
    stats(s).cropL = { wheat: 12000 };
    checkBook(s, ME);
    expect(hasEntry(s, 'crop_wheat_10k')).toBe(true);
    expect(hasEntry(s, 'crop_wheat_100k')).toBe(false);
  });
  it('an old format-12 save migrates with an empty book', () => {
    const s: any = farm(); delete s.book; s.formatVersion = 12;
    const m = migrate(s);
    expect(m.formatVersion).toBe(FORMAT_VERSION);
    expect(m.book).toBeUndefined();
  });
  it('the Valley Legend needs everything, then the milestone fires', () => {
    const s = farm();
    expect(legendDone(s)).toBe(false);
    expect(legendProgress(s).length).toBeGreaterThanOrEqual(5);
    s.fields.forEach(f => { f.owned = true; });
    s.production = { plants: ['mill', 'bakery', 'dairy', 'oil', 'sugar', 'spinnery', 'jam'].map(id => ({ id, level: 2 })) } as any;
    s.animals = { named: 50, pens: [] } as any;
    s.finance = { days: [], life: { in: 10_000_000, out: 0 } };
    s.book = BOOK.map(e => ({ id: e.id, day: 1, by: ME }));
    expect(legendDone(s)).toBe(true);
    checkMilestones(s, ME);
    expect(s.milestones.some(r => r.id === 'valley_legend')).toBe(true);
    expect(s.title).toBe('Valley Legend');
  });
});
