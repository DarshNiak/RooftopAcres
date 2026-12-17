// Gearbox and engine strain (hand driving). L is the low gear: slow but strong, for ploughing and
// other heavy pulling. Drag a lowered plough or cultivator through the soil in D and the engine lugs:
// it shudders and smokes black, and after STRAIN_BLOW seconds it blows out of the machine, throwing
// the driver out coughing. It lies beside the machine until a farmer walks up and fixes it (repair).
// Deterministic: + - * / only.
import { MACHINES } from '../data/machines';
import { inRect } from '../data/map';
import { emit } from './events';
import { byId } from './vehicles';
import type { GameState, Gear, Vehicle } from './state';

/** Seconds of lugging in D before the engine blows. */
export const STRAIN_BLOW = 5;
/** Low gear: top speed with nothing in the ground (× the normal top), what's left of it with a tool
 *  dragging in the soil (the load holds it back), and pulling power (× the engine's). */
export const LOW_TOP = 0.7;
export const LOW_LOADED = 0.9;
export const LOW_TORQUE = 2;
export const GEARS: readonly Gear[] = ['D', 'N', 'R', 'L'];

/** A lowered drawn tool that needs a low gear (plough, cultivator), if the machine pulls one. */
export function heavyTool(s: GameState, v: Vehicle): Vehicle | undefined {
  const t = byId(s, v.implement);
  if (!t || t.kind !== 'implement' || !t.lowered) return undefined;
  const tool = MACHINES[t.model].tool;
  return tool === 'plough' || tool === 'cultivator' ? t : undefined;
}

/** Is this driven machine lugging: in D, pushing on, with a heavy tool down in a field's soil, and the
 *  engine (sim/drivetrain.ts) at full torque under its torque peak? A tractor with power to spare
 *  pulls a small plough in D; one matched to its plough can't. (Without engine data — an older
 *  friend's pose — any heavy tool in D counts, as it used to.) */
export function lugging(s: GameState, v: Vehicle): boolean {
  if (!v.drive || (v.drive.gear ?? 'D') !== 'D' || v.drive.throttle <= 20) return false;
  const t = heavyTool(s, v);
  if (!t || !s.fields.some(f => inRect(t.pos.x, t.pos.y, f.rect))) return false;
  const e = v.drive.eng;
  return e ? e.lug > 0.5 && e.range === 'D' : true;
}

/** One stretch of driving: build up (or ease off) the strain; blow the engine when it's too much. */
export function strainStep(s: GameState, v: Vehicle, dt: number, leave: (v: Vehicle) => void) {
  const was = v.strain ?? 0;
  if (lugging(s, v)) {
    v.strain = was + dt;
    if (was === 0) emit({ k: 'strain', vehicle: v.id, by: v.drive!.by });
    if (v.strain >= STRAIN_BLOW) blow(s, v, leave);
  } else if (was > 0) {
    const n = was - dt * 1.5;
    if (n > 0) v.strain = n; else delete v.strain;
  }
}

function blow(s: GameState, v: Vehicle, leave: (v: Vehicle) => void) {
  const driver = v.drive?.by;
  // it pops out of the bonnet and lands off to the right
  v.engineOut = { tick: s.tick, nx: Math.round(-v.dir.y * 100) / 100, ny: Math.round(v.dir.x * 100) / 100 };
  delete v.strain;
  if (v.drive) leave(v);
  v.speed = 0; v.slip = 0; v.mode = 'parked';
  emit({ k: 'engineOut', vehicle: v.id, driver });
}
