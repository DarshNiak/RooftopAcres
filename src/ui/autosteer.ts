// Straight-line assist (v0.49): while you work a field by hand, the wheel holds you on a straight
// row — like GPS auto-steer on a real tractor. It runs on the phone only: it decides the steer the
// hand-drive UI sends with its `drive` command (like cruise control), so the sim stays input-driven
// and co-op copies stay identical. Rows follow the field's long side and are spaced like the hired
// drivers' lanes (sim/lanes.ts laneOffsets), so your rows and theirs line up.
import type { Rect } from '../data/map';
import { laneOffsets } from '../sim/lanes';

interface Vec { x: number; y: number }

/** Grab a row when you are heading within this many degrees of it with the wheel let go. */
export const GRAB_DEG = 15;
/** Let go of a row that has got this far off (pushed, bumped): you are steering yourself again. */
export const DROP_DEG = 40;
/** Wheel input (−1..1) beyond which you take over. */
export const DEADZONE = 0.08;
/** The most the assist turns the wheel (part of full lock). */
const MAX_STEER = 0.6;

export interface AssistIn {
  /** the machine's centre and heading (unit), its speed (m/s, negative reversing) */
  pos: Vec; dir: Vec; speed: number;
  /** the point it turns about, along the heading from the centre (data/machines pivotOffset) */
  pivot: number;
  /** turning radius at full lock (m) */
  turnR: number;
  /** the field being worked and the tool's working width (m) */
  rect: Rect; width: number;
  /** your own wheel (−1..1) */
  wheel: number;
  /** holding a row since the last step */
  holding: boolean;
}

export interface AssistOut {
  /** the steer to send (−1..1), or null: steer by hand */
  steer: number | null;
  holding: boolean;
  /** the row being held, from field edge to field edge (for the guide line) */
  row?: { a: Vec; b: Vec };
}

const HAND: AssistOut = { steer: null, holding: false };
const GRAB = Math.cos(GRAB_DEG * Math.PI / 180), DROP = Math.cos(DROP_DEG * Math.PI / 180);

/** One step of the assist. */
export function straightLine(i: AssistIn): AssistOut {
  if (Math.abs(i.wheel) > DEADZONE || i.speed < 0.3 || i.width <= 0) return HAND;
  const r = i.rect, alongX = r.w >= r.h;
  // the row direction: the field's long axis, the way you are already going
  const a: Vec = alongX ? { x: i.dir.x >= 0 ? 1 : -1, y: 0 } : { x: 0, y: i.dir.y >= 0 ? 1 : -1 };
  const cos = i.dir.x * a.x + i.dir.y * a.y;
  if (cos < (i.holding ? DROP : GRAB)) return HAND;
  // the nearest row: same spacing as the hired lanes, measured across the field from its edge
  const p = { x: i.pos.x + i.dir.x * i.pivot, y: i.pos.y + i.dir.y * i.pivot };
  const across = alongX ? p.y - r.y : p.x - r.x;
  const lanes = laneOffsets(alongX ? r.h : r.w, i.width);
  let o = lanes[0];
  for (const l of lanes) if (Math.abs(l - across) < Math.abs(o - across)) o = l;
  const line: Vec = alongX ? { x: p.x, y: r.y + o } : { x: r.x + o, y: p.y };
  // pure pursuit: aim at a point on the row a little ahead (further at speed), steer the arc that reaches it
  const ld = Math.max(5, 1.6 * i.speed);
  const tx = line.x + a.x * ld - p.x, ty = line.y + a.y * ld - p.y;
  const L = Math.hypot(tx, ty);
  const sinA = (i.dir.x * ty - i.dir.y * tx) / L;   // + : the point is to the left of the heading (turn +)
  const k = 2 * sinA / L;                            // curvature of the arc through it
  const steer = Math.max(-MAX_STEER, Math.min(MAX_STEER, k * i.turnR));
  const row = alongX
    ? { a: { x: r.x, y: r.y + o }, b: { x: r.x + r.w, y: r.y + o } }
    : { a: { x: r.x + o, y: r.y }, b: { x: r.x + o, y: r.y + r.h } };
  return { steer, holding: true, row };
}
