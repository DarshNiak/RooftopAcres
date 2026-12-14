// State hash (§3.5): 32-bit FNV-1a over a canonical subset, for desync detection
// and determinism tests.
import type { GameState } from './state';

export function hashState(s: GameState): number {
  let h = 0x811c9dc5;
  const add = (v: number | string) => {
    const str = typeof v === 'number' ? String(Math.round(v * 100)) : v;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    h ^= 0x7c; h = Math.imul(h, 0x01000193);
  };
  add(s.tick); add(s.money); add(s.clock.day); add(s.clock.minute);
  for (const v of s.vehicles) {
    add(v.id); add(v.pos.x); add(v.pos.y); add(v.dir.x * 1000); add(v.dir.y * 1000); add(v.speed); add(v.pathIdx);
    // who sits in it and whether it's broken: a copy that differs here locks a cab on one phone only
    add(v.drive?.by ?? '-'); add(v.rider ?? '-'); add(v.wreck?.tick ?? -1); add(v.engineOut?.tick ?? -1);
    // grain / seed on board: a copy that differs here sells a different load
    add(v.tank?.litres ?? -1);
    // stuck in the mud, or on a tow rope
    add(v.mud ? v.mud.depth * 100 + (v.mud.stuck ? 1000 : 0) : -1); add(v.tow?.to ?? -1);
  }
  add((s.online ?? []).join(','));
  for (const f of s.fields) {
    add(f.id); add(f.state); add(f.crop ?? '-'); add(f.growth * 1000);
    // worked patch by patch: every cell, and every planting's growth
    if (f.cells) {
      let c = 0;
      for (let i = 0; i < f.cells.length; i++) c = (Math.imul(c, 31) + f.cells[i] + i) | 0;
      add(c);
      for (const p of f.plants ?? []) add(p ? p.growth * 1000 + p.n : -1);
    }
  }
  for (const j of s.jobs) { add(j.id); add(j.phase); add(j.covered); }
  return h >>> 0;
}
