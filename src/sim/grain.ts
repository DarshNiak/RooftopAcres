// Grain volume (FS-style logistics): every container holds so much and no more.
// A hand-driven combine swings its pipe out and pours into a trailer alongside or into
// the farmyard silo; a trailer tips its load into the silo; seeders, planters and
// spreaders carry a hopper that empties as they work and is filled again in the yard.
// Deterministic: integer litres for grain, plain arithmetic for hoppers (§3.4).
import { FERT_PRICE, HOPPER_RATE, MACHINES, PICKUP_BED, newTank } from '../data/machines';
import { GOODS } from '../data/goods';
import { CELL } from '../data/map';
import { book } from './economy';
import { emit } from './events';
import { SILO_SPOT } from './jobs';
import { store } from './market';
import { binName, byId, carriesLoad, haulerOf } from './vehicles';
import type { FarmerId, GameState, Vehicle } from './state';

/** Harvester → silo: within this distance of the silo's unloading spot (m). */
const SILO_REACH = 12;
/** Litres per second a trailer tips into the silo. */
export const TIP_RATE = 1500;

const room = (v: Vehicle) => (MACHINES[v.model].capacity ?? MACHINES[v.model].tank ?? 0) - (v.tank?.litres ?? 0);

/** Is the farmer in that cab (driver or ride-along)? */
function cab(s: GameState, by: FarmerId, id: number): Vehicle | string {
  const v = byId(s, id);
  if (v?.drive && (v.drive.by === by || v.rider === by)) return v;
  return 'You’re not in that cab';
}

/**
 * Where a harvester's pipe can pour right now: a trailer alongside it (either side, beside the
 * combine rather than in front or behind) with room for this grain, else the silo if it is close.
 */
export function pipeTarget(s: GameState, h: Vehicle): Vehicle | 'silo' | undefined {
  const good = h.tank?.good;
  if (!good) return undefined;
  const lx = -h.dir.y, ly = h.dir.x;
  let best: Vehicle | undefined, bestD = Infinity;
  for (const tr of s.vehicles) {
    if (!carriesLoad(tr) || tr.loading || tr.tipping) continue;
    if (tr.tank && tr.tank.litres > 0 && tr.tank.good !== good) continue;
    if (room(tr) <= 0) continue;
    // a pickup: aim at its tub, behind the cab
    const pk = tr.kind === 'pickup';
    const tx = pk ? tr.pos.x + tr.dir.x * PICKUP_BED.at : tr.pos.x, ty = pk ? tr.pos.y + tr.dir.y * PICKUP_BED.at : tr.pos.y;
    const dx = tx - h.pos.x, dy = ty - h.pos.y;
    const side = dx * lx + dy * ly, along = dx * h.dir.x + dy * h.dir.y;
    const aside = side < 0 ? -side : side, ahead = along < 0 ? -along : along;
    if (aside < 2.5 || aside > 10 || ahead > 4 + (pk ? PICKUP_BED.len : MACHINES[tr.model].length) * 0.5) continue;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = tr; }
  }
  if (best) return best;
  const sx = h.pos.x - SILO_SPOT.x, sy = h.pos.y - SILO_SPOT.y;
  return sx * sx + sy * sy < SILO_REACH * SILO_REACH ? 'silo' : undefined;
}

/** Swing the combine's unloading pipe out (or fold it). Grain flows while something is under it. */
export function setPipe(s: GameState, by: FarmerId, id: number, on: boolean): string | null {
  const v = cab(s, by, id);
  if (typeof v === 'string') return v;
  if (v.kind !== 'harvester' || MACHINES[v.model].npc) return 'Only a combine has an unloading pipe';
  if (!on) { v.pipe = undefined; return null; }
  if (!v.tank || v.tank.litres <= 0) return 'The grain tank is empty';
  if (!pipeTarget(s, v)) return 'Pull up beside a trailer, or drive to the silo';
  v.pipe = { sofar: 0 };
  return null;
}

/** A pipe pouring: finish with a "loaded / stored" note for what went where. */
function pipeDone(h: Vehicle, to: number | undefined) {
  const p = h.pipe;
  if (!p || p.sofar <= 0 || !h.tank?.good) return;
  if (to) emit({ k: 'loaded', vehicle: to, good: h.tank.good, litres: p.sofar });
  else if (to === 0) emit({ k: 'stored', good: h.tank.good, litres: p.sofar });
  p.sofar = 0;
}

/**
 * One tick of a driven combine's pipe: pours its unload rate into the trailer alongside or
 * the silo. Works while the combine keeps harvesting and moving (side-by-side unloading).
 * Returns true while grain is flowing.
 */
export function pipeFlow(s: GameState, h: Vehicle, dt: number): boolean {
  const p = h.pipe;
  if (!p) return false;
  const tank = h.tank;
  if (!tank?.good || tank.litres <= 0) { pipeDone(h, p.to); h.pipe = undefined; return false; }
  const target = pipeTarget(s, h);
  const to = target === 'silo' ? 0 : target?.id;
  if (to !== p.to) { pipeDone(h, p.to); p.to = to; }
  if (!target) return false;
  const rate = Math.ceil((MACHINES[h.model].unloadRate ?? 400) * dt);
  let n = Math.min(tank.litres, rate);
  const good = tank.good;
  if (target === 'silo') store(s, good, n, h.drive?.by ?? h.lastDriver ?? s.owner);
  else {
    n = Math.min(n, room(target));
    if (n <= 0) return false;
    target.tank = { good, litres: (target.tank?.litres ?? 0) + n };
    target.trip ??= { bumps: 0, start: s.tick };
  }
  tank.litres -= n;
  p.sofar += n;
  if (tank.litres <= 0) { tank.litres = 0; pipeDone(h, to); h.pipe = undefined; }
  return true;
}

/** The trailer a driven tractor is pulling (or a pickup's own tub) and whether it stands by the silo. */
function trailerAtSilo(s: GameState, v: Vehicle): Vehicle | string {
  const tr = v.kind === 'pickup' ? v : byId(s, v.implement);
  if (!tr || tr.kind !== 'trailer' && tr.kind !== 'pickup') return 'Hitch a trailer first';
  const near = (x: Vehicle) => { const dx = x.pos.x - SILO_SPOT.x, dy = x.pos.y - SILO_SPOT.y; return dx * dx + dy * dy < 16 * 16; };
  if (!near(v) && !near(tr)) return 'Drive to the silo to tip';
  return tr;
}

/** Tip a trailer's grain into the farmyard silo (it runs out over a few seconds, while you stay put). */
export function tipTrailer(s: GameState, by: FarmerId, id: number): string | null {
  const v = byId(s, id);
  if (!v?.drive || v.drive.by !== by) return 'You’re not driving that';
  const tr = trailerAtSilo(s, v);
  if (typeof tr === 'string') return tr;
  if (v.speed > 0.5 || v.speed < -0.5) return 'Stop to tip';
  if (tr.loading) return 'It’s loading from the silo';
  if (tr.tipping) return 'Already tipping';
  if (!tr.tank?.good || tr.tank.litres <= 0) return `The ${binName(tr)} is empty`;
  if (GOODS[tr.tank.good].store !== 'silo') return 'That doesn’t go in the silo';
  tr.tipping = { good: tr.tank.good, sofar: 0 };
  return null;
}

/** Trailers tipping into the silo: a little every tick; driving off stops it with what has gone in. */
export function tickTipping(s: GameState, dt: number) {
  for (const tr of s.vehicles) {
    const tp = tr.tipping;
    if (!tp) continue;
    const tractor = haulerOf(s, tr);
    const ok = tractor?.drive && typeof trailerAtSilo(s, tractor) !== 'string' && tractor.speed < 0.5 && tractor.speed > -0.5;
    const cur = tr.tank?.good === tp.good ? tr.tank.litres : 0;
    const n = ok ? Math.min(cur, Math.round(TIP_RATE * dt)) : 0;
    if (n > 0) {
      store(s, tp.good, n, tractor!.drive!.by);
      tr.tank!.litres = cur - n;
      tp.sofar += n;
    }
    if (!ok || n <= 0 || tr.tank!.litres <= 0) {
      tr.tipping = undefined;
      if (tr.tank && tr.tank.litres <= 0) { tr.tank = { litres: 0 }; tr.trip = undefined; }
      if (tp.sofar > 0) emit({ k: 'stored', good: tp.good, litres: tp.sofar });
    }
  }
}

/** Seed / fertiliser left in a tool's hopper, 0..1 (1 for tools without one). */
export function hopperShare(t: Vehicle): number {
  const cap = MACHINES[t.model].hopper;
  if (!cap) return 1;
  t.tank ??= newTank(t.model);
  return Math.max(0, t.tank!.litres) / cap;
}

/** Use the hopper for `cells` newly worked cells; false (and nothing used) if it is already empty. */
export function useHopper(t: Vehicle, cells: number): boolean {
  const d = MACHINES[t.model], rate = d.tool ? HOPPER_RATE[d.tool] : undefined;
  if (!d.hopper || !rate) return true;
  t.tank ??= newTank(t.model);
  if (t.tank!.litres <= 0) return false;
  const left = t.tank!.litres - cells * CELL * CELL * rate;
  t.tank!.litres = left > 0 ? left : 0;
  return true;
}

/**
 * Fill the hopper of the tool behind a driven tractor at the farmyard silo. Seed is free here
 * (it is paid when a field is started, as before); fertiliser is bought by the litre.
 */
export function refill(s: GameState, by: FarmerId, id: number): string | null {
  const v = cab(s, by, id);
  if (typeof v === 'string') return v;
  const t = byId(s, v.implement);
  const d = t ? MACHINES[t.model] : undefined;
  if (!t || !d?.hopper) return 'Hitch a seeder, planter or spreader first';
  const dx = v.pos.x - SILO_SPOT.x, dy = v.pos.y - SILO_SPOT.y, tx = t.pos.x - SILO_SPOT.x, ty = t.pos.y - SILO_SPOT.y;
  if (dx * dx + dy * dy > 16 * 16 && tx * tx + ty * ty > 16 * 16) return 'Drive to the silo in the yard to fill up';
  if (v.speed > 0.5 || v.speed < -0.5) return 'Stop to fill up';
  t.tank ??= newTank(t.model);
  let need = Math.floor(d.hopper - t.tank!.litres);
  if (need <= 0) return 'Already full';
  let coins = 0;
  if (d.tool === 'spreader') {
    need = Math.min(need, Math.floor(Math.max(0, s.money) / FERT_PRICE));
    if (need <= 0) return `Fertiliser costs ${FERT_PRICE} coins a litre`;
    coins = need * FERT_PRICE;
    s.money -= coins;
    book(s, 'work', -coins);
  }
  t.tank!.litres += need;
  emit({ k: 'refilled', vehicle: t.id, litres: need, coins, by });
  return null;
}
