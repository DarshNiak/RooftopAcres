import { describe, expect, it } from 'vitest';
import { BATTERY_TOP, LADDER, QualityLadder, TOP } from '../src/render/quality';

const run = (q: QualityLadder, ms: number, total: number) => { const moves: number[] = []; for (let t = 0; t < total; t += ms) if (q.frame(ms)) moves.push(q.level); return moves; };

describe('graphics quality ladder', () => {
  it('drops grass and shadows before resolution', () => {
    const order = LADDER.slice().reverse();
    const firstRes = order.findIndex(s => s.res < 1);
    expect(order.slice(0, firstRes).every(s => s.res === 1)).toBe(true);
    expect(order[0].grass).toBeGreaterThan(order[firstRes - 1].grass);
    expect(order[0].shadow[0]).toBeGreaterThan(order[firstRes - 1].shadow[0]);
  });
  it('steps down a little at a time on a slow phone, and stays put on a smooth one', () => {
    const q = new QualityLadder('auto');
    expect(run(q, 16.7, 30_000)).toEqual([]);
    expect(q.level).toBe(TOP);
    const moves = run(q, 25, 3000); // 40 fps
    expect(moves.length).toBeGreaterThanOrEqual(1);
    expect(moves.length).toBeLessThanOrEqual(2);
    run(q, 40, 20_000);
    expect(q.level).toBe(0);
  });
  it('climbs back once frames are on time, waiting longer for a step that was too much', () => {
    const q = new QualityLadder('auto', 3);
    run(q, 25, 2000);
    expect(q.level).toBe(2);
    run(q, 16.7, 12_000);
    expect(q.level).toBe(2); // step 3 proved too much once: wait 16 s
    run(q, 16.7, 6000);
    expect(q.level).toBe(3);
    run(q, 25, 2000);
    expect(q.level).toBe(2);
    run(q, 16.7, 20_000);
    expect(q.level).toBe(2); // and now 32 s
    run(q, 16.7, 14_000);
    expect(q.level).toBe(3);
  });
  it('ignores pauses; best never moves; battery saver aims for 30 fps and a lighter top', () => {
    const q = new QualityLadder('auto');
    for (let i = 0; i < 50; i++) q.frame(3000);
    expect(q.level).toBe(TOP);
    const b = new QualityLadder('best');
    run(b, 50, 10_000);
    expect(b.level).toBe(TOP);
    const s = new QualityLadder('battery');
    expect(s.level).toBe(BATTERY_TOP);
    expect(run(s, 33.3, 60_000)).toEqual([]);
    s.setMode('best');
    expect(s.level).toBe(TOP);
  });
});
