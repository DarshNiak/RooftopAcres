// Crashes (on foot / hand driving): a machine driven hard into another falls apart — cosmetically,
// it keeps its load and fuel — and stays in bits until a farmer walks up and repairs it.
// Who breaks: a machine's front is its battering ram — the machine a front hits falls apart. Head to
// head, both. Nobody's front in it (a back into a side), the one driven into. Deterministic: no trig, no randomness.
import { MACHINES } from '../data/machines';
import { bodyCircles } from './collide';
import { emit } from './events';
import { byId } from './vehicles';
import type { FarmerId, GameState, Vehicle } from './state';

/** Closing speed (m/s, head-on part) that wrecks a machine: a fast crash, not a nudge. */
export const CRASH_SPEED = 4.5;

/** The other machine a driven machine at pos/dir is touching (nearest), if any. */
export function struckMachine(s: GameState, v: Vehicle, pos: { x: number; y: number }, dir: { x: number; y: number }): Vehicle | null {
  const me = bodyCircles(v.model, pos, dir);
  let best: Vehicle | null = null, bd = Infinity;
  for (const o of s.vehicles) {
    if (o.id === v.id || o.id === v.implement || o.attachedTo === v.id) continue;
    const ox = o.pos.x - pos.x, oy = o.pos.y - pos.y, d2 = ox * ox + oy * oy;
    if (d2 > 400) continue;
    for (const oc of bodyCircles(o.model, o.pos, o.dir)) for (const c of me) {
      const ex = oc.x - c.x, ey = oc.y - c.y, rr = oc.r + c.r;
      if (ex * ex + ey * ey < rr * rr && d2 < bd) { bd = d2; best = o; }
    }
  }
  return best;
}

/** Can this machine fall apart? Our own tractors, harvesters, pickups and utility machines, not on a hired job. */
export function canWreck(s: GameState, v: Vehicle): boolean {
  if (v.kind !== 'tractor' && v.kind !== 'harvester' && v.kind !== 'utility' && v.kind !== 'pickup') return false;
  if (MACHINES[v.model]?.npc) return false;
  return !s.jobs.some(j => j.tractor === v.id && j.phase !== 'manual');
}

/** Is a's front pointing at b (within about 60° of its heading)? */
function facing(a: Vehicle, b: Vehicle): boolean {
  const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y, d = Math.sqrt(dx * dx + dy * dy);
  return d > 1e-6 && (a.dir.x * dx + a.dir.y * dy) > 0.5 * d;
}

/** Which machines a crash of v into other at this head-on speed breaks (none below CRASH_SPEED). */
export function whoBreaks(s: GameState, v: Vehicle, other: Vehicle, impact: number): Vehicle[] {
  if (!(impact >= CRASH_SPEED)) return [];
  const mine = canWreck(s, v) && !v.wreck, theirs = canWreck(s, other) && !other.wreck;
  const vFront = facing(v, other), oFront = facing(other, v);
  if (vFront && oFront) return [...(mine ? [v] : []), ...(theirs ? [other] : [])];   // head to head: both
  if (oFront) return mine ? [v] : [];                                                 // other's front hit v: v breaks
  return theirs ? [other] : [];                                                       // v's front (or back) hit other: other breaks
}

/** v's crash (head-on speed `impact`, into `other`): break whoever it breaks. */
export function crash(s: GameState, v: Vehicle, other: Vehicle | null, impact: number, leave: (v: Vehicle) => void) {
  if (!other) return;
  // who rammed whom, read before anyone leaves a cab (head to head, both drivers hop out)
  const drivers = new Map([[v.id, v.drive?.by], [other.id, other.drive?.by]]);
  for (const x of whoBreaks(s, v, other, impact)) wreck(s, x, x === v ? other : v, drivers.get((x === v ? other : v).id), leave);
}

/** Which way a wrecked machine's bits fly: away from what it hit (rounded, so every phone agrees). */
export function flingDir(x: { pos: { x: number; y: number } }, by: { pos: { x: number; y: number } }): { nx: number; ny: number } {
  const dx = x.pos.x - by.pos.x, dy = x.pos.y - by.pos.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
  return { nx: Math.round(dx / d * 100) / 100, ny: Math.round(dy / d * 100) / 100 };
}

function wreck(s: GameState, x: Vehicle, by: Vehicle, culprit: FarmerId | undefined, leave: (v: Vehicle) => void) {
  const driver = x.drive?.by;
  x.wreck = { tick: s.tick, ...flingDir(x, by) };
  if (x.drive) leave(x);
  x.speed = 0; x.slip = 0; x.mode = 'parked';
  emit({ k: 'wreck', vehicle: x.id, driver, ...(culprit ? { by: culprit } : {}) });
}

/** repair: a farmer by the bits puts the machine back together (the client checks they're standing there). */
export function repair(s: GameState, by: FarmerId, id: number): string | null {
  void by;
  const v = byId(s, id);
  if (!v) return 'No such machine';
  if (!v.wreck && !v.engineOut) return 'It isn’t broken';
  v.wreck = undefined;
  v.engineOut = undefined;
  v.parkedTick = s.tick;
  emit({ k: 'repaired', vehicle: v.id });
  return null;
}
