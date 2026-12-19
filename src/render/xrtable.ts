// Headset tabletop maths (Quest MR/VR, step 1). Pure: no three.js, no DOM, so the tests can drive it.
//
// The farm stays in metres. In the headset the *player* is scaled up instead (a "dolly" holding the
// headset camera and the controllers), so the farm looks like a model on the table and every shader
// that works in world metres (cloud shadows, puddles, wind) keeps working.
//
// Spaces:
//  - real:  the room, in metres (WebXR local-floor: y up, floor at 0)
//  - table: the table's own frame, origin at its centre, y up, the player on the +z side
//  - world: the farm (three.js world: x east, y up, z south = the map's y)
// world = c + Ry(rot)·s·table,   table = Ry(−place.yaw)·(real − place)

/** Half the table's width (m): the farm shows on a 0.9 m square. */
export const HALF = 0.45;
/** World metres per real metre: from close in (a tractor ~7 cm) to the whole map on the table. */
export const S_MIN = 40, S_MAX = 1300;
/** The view a phone starts with spans ~160 m: the same on the table. */
export const S_START = 180;
const MAP = 1024;

export interface V3 { x: number; y: number; z: number }
export interface TableState {
  /** world point at the table's centre (map x, y) */
  cx: number; cy: number;
  /** world metres per real metre */
  s: number;
  /** turn of the farm on the table (radians, about up) */
  rot: number;
  /** where the table's centre is in the room, and which way it faces (the player's heading when placed) */
  place: V3 & { yaw: number };
}

/** three.js's rotation about y applied to (x, z). */
export function rotY(x: number, z: number, a: number): [number, number] {
  const c = Math.cos(a), s = Math.sin(a);
  return [x * c + z * s, -x * s + z * c];
}

export function clampState(st: TableState): TableState {
  const s = Math.min(S_MAX, Math.max(S_MIN, st.s));
  return { ...st, s, cx: Math.min(MAP, Math.max(0, st.cx)), cy: Math.min(MAP, Math.max(0, st.cy)) };
}

/** A room point in the table's frame. */
export function realToTable(st: TableState, p: V3): V3 {
  const [x, z] = rotY(p.x - st.place.x, p.z - st.place.z, -st.place.yaw);
  return { x, y: p.y - st.place.y, z };
}
/** A table point on the farm (world metres, three.js axes: z = map y). */
export function tableToWorld(st: TableState, t: V3): V3 {
  const [x, z] = rotY(t.x * st.s, t.z * st.s, st.rot);
  return { x: st.cx + x, y: t.y * st.s, z: st.cy + z };
}
export const realToWorld = (st: TableState, p: V3) => tableToWorld(st, realToTable(st, p));

/** The dolly (parent of the headset camera and controllers): world = pos + Ry(rotY)·scale·real. */
export function dolly(st: TableState): { pos: V3; rotY: number; scale: number } {
  const r = st.rot - st.place.yaw;
  const [x, z] = rotY(st.place.x * st.s, st.place.z * st.s, r);
  return { pos: { x: st.cx - x, y: -st.place.y * st.s, z: st.cy - z }, rotY: r, scale: st.s };
}

/** Where to put the table for a player standing at `head` facing `yaw`: a comfortable reach in front, below the eyes. */
export function placeFor(head: V3, yaw: number): TableState['place'] {
  const [fx, fz] = rotY(0, -0.6, yaw);
  return { x: head.x + fx, y: Math.max(0.45, head.y - 0.55), z: head.z + fz, yaw };
}

/** One hand holding the farm moved from `a` to `b` (room points): the farm under the hand comes along. */
export function grab(st: TableState, a: V3, b: V3): TableState {
  const ta = realToTable(st, a), tb = realToTable(st, b);
  const [dx, dz] = rotY((ta.x - tb.x) * st.s, (ta.z - tb.z) * st.s, st.rot);
  return clampState({ ...st, cx: st.cx + dx, cy: st.cy + dz });
}

/** Two hands holding the farm moved from (a0, b0) to (a1, b1): hands apart zooms in, a twist turns it,
 *  and the spot between the hands stays under them. */
export function pinch(st: TableState, a0: V3, b0: V3, a1: V3, b1: V3): TableState {
  const A0 = realToTable(st, a0), B0 = realToTable(st, b0), A1 = realToTable(st, a1), B1 = realToTable(st, b1);
  const d0x = B0.x - A0.x, d0z = B0.z - A0.z, d1x = B1.x - A1.x, d1z = B1.z - A1.z;
  const l0 = Math.hypot(d0x, d0z), l1 = Math.hypot(d1x, d1z);
  if (l0 < 0.02 || l1 < 0.02) return st;
  const s = Math.min(S_MAX, Math.max(S_MIN, st.s * l0 / l1));
  const rot = st.rot + Math.atan2(d1z, d1x) - Math.atan2(d0z, d0x);
  // the farm point that was between the hands …
  const m0 = tableToWorld(st, { x: (A0.x + B0.x) / 2, y: 0, z: (A0.z + B0.z) / 2 });
  // … is where the middle of the hands is now
  const [ox, oz] = rotY((A1.x + B1.x) / 2 * s, (A1.z + B1.z) / 2 * s, rot);
  return clampState({ ...st, s, rot, cx: m0.x - ox, cy: m0.z - oz });
}

/** Thumbsticks: the left one glides over the farm (pushed away from you = forward), the right one zooms
 *  (up = closer) and turns it. `headYaw` is where the player looks, in the room. */
export function sticks(st: TableState, left: [number, number], right: [number, number], headYaw: number, dt: number): TableState {
  const dz = (v: number) => (Math.abs(v) < 0.15 ? 0 : v);
  const lx = dz(left[0]), ly = dz(left[1]), rx = dz(right[0]), ry = dz(right[1]);
  if (!lx && !ly && !rx && !ry) return st;
  // the stick's push in the room, then in the table's frame
  const [px, pz] = rotY(lx, ly, headYaw);
  const [tx, tz] = rotY(px, pz, -st.place.yaw);
  const speed = 0.35 * dt; // a third of a table a second
  const [wx, wz] = rotY(tx * speed * st.s, tz * speed * st.s, st.rot);
  return clampState({ ...st, cx: st.cx + wx, cy: st.cy + wz, s: st.s * Math.exp(ry * dt * 1.4), rot: st.rot + rx * dt * 1.3 });
}

/** The table's edges as four clipping planes on the farm: [nx, nz, constant] with nx·x + nz·z + constant ≥ 0 kept. */
export function edgePlanes(st: TableState): [number, number, number][] {
  const h = HALF * st.s, out: [number, number, number][] = [];
  for (const [ax, az] of [[1, 0], [0, 1]] as const) {
    const [ux, uz] = rotY(ax, az, st.rot);
    const d = ux * st.cx + uz * st.cy;
    out.push([-ux, -uz, d + h], [ux, uz, -d + h]);
  }
  return out;
}

/** Which headset view to offer, from the browser and what it says it can do.
 *  Android phones' Chrome also says yes to immersive-ar (handheld AR), but this mode is for headsets:
 *  Android counts only when it is a headset's browser (Quest, Pico). */
export function headsetKind(ua: string, arOk: boolean, vrOk: boolean): 'immersive-ar' | 'immersive-vr' | null {
  const headset = /OculusBrowser|Quest|Pico/i.test(ua);
  if (/Android/i.test(ua) && !headset) return null;
  if (/iPhone|iPad/i.test(ua)) return null;
  if (arOk && headset) return 'immersive-ar';
  return vrOk ? 'immersive-vr' : null;
}

/** Heading (yaw about up) of a view direction in the room: 0 = looking down −z. */
export function yawOf(fx: number, fz: number): number { return Math.atan2(-fx, -fz); }

// ---- the table's edge: where its buttons go (table frame, metres; the player stands on the +z side)
export interface Slot { x: number; z: number; w: number; h: number }
/** a strip just beyond the rim */
const EDGE = HALF + 0.016 + 0.05;
export const BTN = { w: 0.08, h: 0.055 };
/** Buttons on the table's edges.
 *  Looking at the farm: the help card, Drive (when a machine is picked) and Leave along the front.
 *  Driving: the dash, Exit and Leave along the front, the gearbox, cruise and straight line down the left edge,
 *  the machine's tool buttons down the right edge (nearest you first). */
export function edgeLayout(driving: boolean, tools: number): { front: Record<string, Slot>; left: Slot[]; right: Slot[] } {
  const f = (x: number, w: number, h = BTN.h): Slot => ({ x, z: EDGE, w, h });
  const col = (x: number, n: number, gap = BTN.h + 0.012): Slot[] => Array.from({ length: n }, (_, i) => ({ x, z: HALF - 0.04 - i * gap, w: BTN.w, h: BTN.h }));
  if (!driving) return { front: { help: f(-0.24, 0.38, 0.07), drive: f(0.04, 0.13), leave: f(0.3, 0.13) }, left: [], right: [] };
  return {
    front: { dash: f(-0.1, 0.4, 0.09), exit: f(0.21, 0.11), leave: f(0.35, 0.11) },
    left: col(-EDGE + 0.005, 6),
    right: col(EDGE - 0.005, Math.min(tools, 12)),
  };
}
/** Is a point (in a button's own frame, metres: x across, y up its face, z out of it) pressing that button? */
export function poking(p: V3, w: number, h: number): boolean {
  return Math.abs(p.x) <= w / 2 + 0.008 && Math.abs(p.y) <= h / 2 + 0.008 && p.z > -0.02 && p.z < 0.035;
}
