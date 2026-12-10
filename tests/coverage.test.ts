// Field coverage (§7.1, M5 fix): 1 m cells, and a combine clears the crop at its header.
import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, createFarm } from '../src/sim/state';
import { CELL } from '../src/data/map';
import { MACHINES } from '../src/data/machines';
import { gridSize, markRect, workStrip } from '../src/sim/fields';
import { migrate } from '../src/save/migrate';
import type { Job } from '../src/sim/state';

const ME = 'yumpri';

describe('coverage cells (§7.1)', () => {
  it('are 1 m: Field 1 (48 × 32 m) has 1 536 of them', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    const f1 = s.fields.find(f => f.num === 1)!;
    expect(CELL).toBe(1);
    expect(gridSize(f1)).toEqual({ cols: 48, rows: 32 });
  });

  it('a combine marks the crop up to its header, not just under its middle', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
    const f = s.fields.find(f => f.num === 3)!;
    const { cols, rows } = gridSize(f);
    const job = { mask: new Array(cols * rows).fill(0), covered: 0, total: cols * rows } as unknown as Job;
    const def = MACHINES.h_small;
    const v = { pos: { x: f.rect.x + 20, y: f.rect.y + 20 }, dir: { x: 1, y: 0 } } as never;
    const st = workStrip(v, def, 3, 0.1);
    markRect(f, job, st.c, { x: 1, y: 0 }, def.width! * 1.1, st.depth);
    const at = (x: number, y: number) => job.mask[Math.floor(y - f.rect.y) * cols + Math.floor(x - f.rect.x)];
    const cutter = f.rect.x + 20 + def.length * 0.5 + 1.3;
    expect(at(cutter - 0.6, f.rect.y + 20)).toBe(1); // just behind the cutter bar: cut
    expect(at(cutter + 0.6, f.rect.y + 20)).toBe(0); // just ahead of it: still standing
    // a plough works at its own position
    const p = workStrip(v, MACHINES.p_small, 3, 0.1);
    expect(p.c).toEqual((v as { pos: unknown }).pos);
  });

  it('save v5 → v6 turns each 2 m cell of a job in progress into four 1 m cells', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: ME }) as any;
    const f1 = s.fields.find((f: any) => f.num === 1);
    const oc = 24, or = 16;
    const old = new Array(oc * or).fill(0);
    old[0] = 1; old[oc + 3] = 1; // two old cells
    s.formatVersion = 5;
    s.jobs = [{ id: 99, kind: 'plough', fieldId: f1.id, mask: old, covered: 2, total: oc * or, swept: 3, phase: 'manual' }];
    const m = migrate(JSON.parse(JSON.stringify(s))) as any;
    expect(m.formatVersion).toBe(FORMAT_VERSION);
    const j = m.jobs[0];
    expect(j.total).toBe(48 * 32);
    expect(j.covered).toBe(8);
    expect(j.swept).toBe(12);
    for (const [k, r] of [[0, 0], [1, 0], [0, 1], [1, 1], [6, 2], [7, 3]]) expect(j.mask[r * 48 + k], `${k},${r}`).toBe(1);
    expect(j.mask[2]).toBe(0);
  });
});
