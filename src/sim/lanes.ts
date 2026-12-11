// Lane planner (§7.3): boustrophedon lanes along the field's long axis,
// spacing = width × 0.95, headland "bulb" U-turns outside the field.
import type { Rect } from '../data/map';
import type { PathPt, Vec } from './state';
import { densify } from './nav';
import { LOOKAHEAD } from './vehicles';

export const TURN_RADIUS = 6;
const LEAD_IN = 9; // metres driven straight before the field edge to line up

export interface LanePlan {
  /** first point to drive to (outside the field, lined up with lane 0) */
  entry: Vec;
  /** the working path, starting at `entry` */
  path: PathPt[];
  lanes: number;
  workLength: number;
}

/** Lane centre offsets across the short axis. */
export function laneOffsets(short: number, width: number): number[] {
  const spacing = width * 0.95;
  const out: number[] = [];
  let c = width / 2;
  for (;;) {
    const v = Math.min(c, short - width / 2);
    out.push(v < width / 2 ? short / 2 : v);
    if (v >= short - width / 2 - 1e-9) break;
    c += spacing;
  }
  return out;
}

/**
 * Plan lanes for an implement of `width` whose working centre trails `trail` metres behind
 * the tractor. Starts at the corner nearest `from`.
 */
export function planLanes(r: Rect, width: number, trail: number, from: Vec, turnR = TURN_RADIUS, done?: (b0: number, b1: number) => boolean): LanePlan {
  const alongX = r.w >= r.h;
  const long = alongX ? r.w : r.h, short = alongX ? r.h : r.w;
  // local (a = along, b = across) → world
  const W = (a: number, b: number): Vec => alongX ? { x: r.x + a, y: r.y + b } : { x: r.x + b, y: r.y + a };
  let offs = laneOffsets(short, width);
  // carrying on a stopped job: leave out the lanes already done (keep at least one)
  if (done) { const left = offs.filter(b => !done(b - width / 2, b + width / 2)); offs = left.length ? left : offs.slice(-1); }
  // start on the side / end nearest to where we come from
  const fl = alongX ? from.y - r.y : from.x - r.x, fa = alongX ? from.x - r.x : from.y - r.y;
  if (fl > short / 2) offs = offs.slice().reverse();
  let forward = fa <= long / 2;
  const startA = -LEAD_IN, endA = long + trail + 1; // tractor positions so the implement covers 0..long
  const pts: PathPt[] = [];
  let first: Vec | null = null;
  let workLength = 0;
  for (let i = 0; i < offs.length; i++) {
    const b = offs[i];
    const a0 = forward ? startA : long - startA, a1 = forward ? endA : long - endA;
    const p0 = W(a0, b), p1 = W(a1, b);
    if (!first) first = p0;
    else pts.push({ ...p0, s: 3, low: 0 });
    // lower 1 m before the edge; the stretch up to the edge is driven at turn speed
    pts.push({ ...W(forward ? -1 : long + 1, b), s: 3, low: 1 });
    pts.push({ ...W(forward ? 0 : long, b), s: 2, low: 1 });
    pts.push({ ...p1, s: 2, low: 1 });
    // steering aims LOOKAHEAD m ahead, so keep the tool down that much longer
    pts.push({ ...W(a1 + (forward ? 1 : -1) * LOOKAHEAD, b), s: 3, low: 1 });
    workLength += Math.abs(a1 - a0);
    if (i < offs.length - 1) {
      // headland bulb turn beyond the lane end, toward the next lane
      const nb = offs[i + 1], dir = forward ? 1 : -1, side = nb > b ? 1 : -1;
      const mid = (b + nb) / 2, R = Math.max(TURN_RADIUS, turnR, Math.abs(nb - b) / 2);
      const cA = a1 + dir * (R * 0.6 + LOOKAHEAD);
      // semicircle in local (a,b), 7 points, from the lane side to the next lane side
      for (let k = 1; k <= 6; k++) {
        const [ct, st] = SEMI[k]; // cos / sin of k·π/7
        pts.push({ ...W(cA + dir * R * st, mid - side * R * ct), s: 3, low: 0 });
      }
    }
    forward = !forward;
  }
  return { entry: first!, path: densify(first!, pts, 2.5), lanes: offs.length, workLength };
}

// cos and sin of k·π/7 for k = 0..7 (constants, so no trig at runtime)
const SEMI: [number, number][] = [
  [1, 0], [0.9009688679024191, 0.4338837391175581], [0.6234898018587336, 0.7818314824680298],
  [0.22252093395631445, 0.9749279121818236], [-0.22252093395631434, 0.9749279121818236],
  [-0.6234898018587335, 0.7818314824680299], [-0.900968867902419, 0.43388373911755823], [-1, 0],
];
