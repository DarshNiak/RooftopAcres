import { describe, expect, it } from 'vitest';
import { dolly, edgePlanes, grab, HALF, pinch, placeFor, realToWorld, rotY, S_MAX, S_MIN, sticks, yawOf, type TableState, type V3 } from '../src/render/xrtable';

const st0 = (o: Partial<TableState> = {}): TableState => ({ cx: 470, cy: 730, s: 180, rot: 0.3, place: { x: 0.2, y: 0.8, z: -0.5, yaw: 0.7 }, ...o });
const v = (x: number, y: number, z: number): V3 => ({ x, y, z });
const viaDolly = (st: TableState, p: V3) => {
  const d = dolly(st), [x, z] = rotY(p.x * d.scale, p.z * d.scale, d.rotY);
  return v(d.pos.x + x, d.pos.y + p.y * d.scale, d.pos.z + z);
};
const close = (a: V3, b: V3, eps = 1e-6) => { expect(a.x).toBeCloseTo(b.x, 4); expect(a.y).toBeCloseTo(b.y, 4); expect(a.z).toBeCloseTo(b.z, 4); void eps; };

describe('headset tabletop', () => {
  it('the dolly puts the table centre on the farm point and the table top on the ground', () => {
    const st = st0();
    close(realToWorld(st, st.place), v(470, 0, 730));
    for (const p of [v(0, 1.6, 0), v(0.6, 0.8, -0.9), v(-0.3, 1.2, 0.4)]) close(viaDolly(st, p), realToWorld(st, p));
    // a real metre is s farm metres
    const a = realToWorld(st, v(0, 0.8, 0)), b = realToWorld(st, v(1, 0.8, 0));
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(180, 4);
  });
  it('the table goes in front of the player, below the eyes, the player on its +z side', () => {
    const head = v(1, 1.6, 2), yaw = 1.1, p = placeFor(head, yaw);
    expect(p.y).toBeCloseTo(1.05, 6);
    expect(Math.hypot(p.x - head.x, p.z - head.z)).toBeCloseTo(0.6, 6);
    const st = st0({ place: p });
    // the head is straight behind the table's front edge (table +z)
    const [hx, hz] = rotY(head.x - p.x, head.z - p.z, -p.yaw);
    expect(hx).toBeCloseTo(0, 6); expect(hz).toBeCloseTo(0.6, 6);
    expect(yawOf(-Math.sin(yaw), -Math.cos(yaw))).toBeCloseTo(yaw, 6);
    void st;
  });
  it('grabbing drags the farm: the spot under the hand stays under it', () => {
    const st = st0(), a = v(0.3, 0.85, -0.4), b = v(0.1, 0.9, -0.6);
    const held = realToWorld(st, { ...a, y: st.place.y });
    const n = grab(st, a, b);
    close(realToWorld(n, { ...b, y: n.place.y }), held);
    expect(n.s).toBe(st.s);
  });
  it('two hands: apart zooms in, a twist turns, the middle stays put', () => {
    const st = st0(), a0 = v(0, 0.8, -0.5), b0 = v(0.3, 0.8, -0.5);
    const z = pinch(st, a0, b0, v(-0.15, 0.8, -0.5), v(0.45, 0.8, -0.5));
    expect(z.s).toBeCloseTo(90, 4); // hands twice as far apart: twice as close
    expect(z.rot).toBeCloseTo(st.rot, 6);
    close(realToWorld(z, v(0.15, 0.8, -0.5)), realToWorld(st, v(0.15, 0.8, -0.5)));
    // both hands keep their farm spot
    close(realToWorld(z, v(0.45, 0.8, -0.5)), realToWorld(st, b0));
    const t = pinch(st, a0, b0, v(0.15, 0.8, -0.65), v(0.15, 0.8, -0.35));
    expect(Math.abs(t.rot - st.rot)).toBeCloseTo(Math.PI / 2, 4);
    expect(t.s).toBeCloseTo(st.s, 4);
    close(realToWorld(t, v(0.15, 0.8, -0.35)), realToWorld(st, b0));
  });
  it('zoom and the farm centre stay in bounds', () => {
    const st = st0(), a0 = v(0, 0.8, -0.5), b0 = v(0.3, 0.8, -0.5);
    expect(pinch(st, a0, b0, v(-2, 0.8, -0.5), v(2, 0.8, -0.5)).s).toBe(S_MIN);
    expect(pinch(st, a0, b0, v(0.14, 0.8, -0.5), v(0.165, 0.8, -0.5)).s).toBe(S_MAX);
    expect(grab(st0({ cx: 5 }), v(0, 0.8, 0), v(2, 0.8, 0)).cx).toBeGreaterThanOrEqual(0);
  });
  it('thumbsticks glide forward, zoom and turn; a resting stick does nothing', () => {
    const st = st0({ rot: 0, place: { x: 0, y: 0.8, z: -0.6, yaw: 0 } });
    expect(sticks(st, [0.05, -0.1], [0, 0], 0, 0.1)).toBe(st);
    const f = sticks(st, [0, -1], [0, 0], 0, 0.1);
    expect(f.cy).toBeLessThan(st.cy); // forward: the far side of the table (−z) comes closer
    expect(f.cx).toBeCloseTo(st.cx, 6);
    expect(sticks(st, [0, 0], [0, -1], 0, 0.5).s).toBeLessThan(st.s);
    expect(sticks(st, [0, 0], [1, 0], 0, 0.5).rot).toBeGreaterThan(0);
  });
  it('the clipping planes keep exactly the farm on the table', () => {
    const st = st0(), pl = edgePlanes(st);
    const kept = (w: V3) => pl.every(([nx, nz, c]) => nx * w.x + nz * w.z + c >= -1e-6);
    for (const [tx, tz] of [[0, 0], [0.44, 0.44], [-0.44, 0.2], [0.44, -0.44]]) {
      expect(kept(realToWorld(st, { x: st.place.x + rotY(tx, tz, st.place.yaw)[0], y: st.place.y, z: st.place.z + rotY(tx, tz, st.place.yaw)[1] }))).toBe(true);
    }
    for (const [tx, tz] of [[HALF + 0.02, 0], [0, -HALF - 0.02], [-HALF - 0.05, HALF + 0.05]]) {
      expect(kept(realToWorld(st, { x: st.place.x + rotY(tx, tz, st.place.yaw)[0], y: st.place.y, z: st.place.z + rotY(tx, tz, st.place.yaw)[1] }))).toBe(false);
    }
  });
});
