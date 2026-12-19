import { describe, expect, it } from 'vitest';
import { dolly, edgeLayout, edgePlanes, grab, HALF, headsetKind, poking, type Slot, pinch, placeFor, realToWorld, rotY, S_MAX, S_MIN, sticks, yawOf, type TableState, type V3 } from '../src/render/xrtable';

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
  it('the 🥽 button is for headsets: Quest and Pico yes, Android and iPhone phones no', () => {
    const quest3 = 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.2.0 SamsungBrowser/4.0 Chrome/126.0.6478.188 VR Safari/537.36';
    const quest2 = 'Mozilla/5.0 (Linux; Android 10; Quest 2) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/23.0.0 SamsungBrowser/4.0 Chrome/104.0 Mobile VR Safari/537.36';
    const pico = 'Mozilla/5.0 (Linux; Android 12; Pico 4) AppleWebKit/537.36 (KHTML, like Gecko) PicoBrowser/3.3 Chrome/105.0 VR Safari/537.36';
    const pixel = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const desk = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
    expect(headsetKind(quest3, true, true)).toBe('immersive-ar');
    expect(headsetKind(quest2, true, true)).toBe('immersive-ar');
    expect(headsetKind(quest2, false, true)).toBe('immersive-vr');
    expect(headsetKind(pico, true, true)).toBe('immersive-ar');
    expect(headsetKind(pixel, true, false)).toBeNull();
    expect(headsetKind(pixel, true, true)).toBeNull();
    expect(headsetKind(iphone, true, true)).toBeNull();
    // a computer with a VR headset plugged in gets VR; without one, nothing
    expect(headsetKind(desk, false, true)).toBe('immersive-vr');
    expect(headsetKind(desk, false, false)).toBeNull();
    expect(headsetKind(desk, true, false)).toBeNull();
  });
  it('the table-edge buttons never overlap, sit outside the farm and within reach', () => {
    const overlap = (a: Slot, b: Slot) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.z - b.z) < (a.h + b.h) / 2;
    for (const [driving, tools] of [[false, 0], [true, 0], [true, 5], [true, 12], [true, 20]] as const) {
      const L = edgeLayout(driving, tools), all = [...Object.values(L.front), ...L.left, ...L.right];
      expect(L.right.length).toBe(driving ? Math.min(tools, 12) : 0);
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlap(all[i], all[j])).toBe(false);
      for (const sl of all) {
        // outside the farm square (on the rim strip or beyond), and no further than a short reach from the table's middle
        expect(Math.max(Math.abs(sl.x) - sl.w / 2, Math.abs(sl.z) - sl.h / 2)).toBeGreaterThan(HALF);
        expect(Math.hypot(sl.x, sl.z)).toBeLessThan(0.75);
      }
    }
  });
  it('a controller tip presses a button only when touching its face', () => {
    expect(poking({ x: 0.01, y: -0.01, z: 0.01 }, 0.08, 0.055)).toBe(true);
    expect(poking({ x: 0.06, y: 0, z: 0.01 }, 0.08, 0.055)).toBe(false);
    expect(poking({ x: 0, y: 0, z: 0.08 }, 0.08, 0.055)).toBe(false);
    expect(poking({ x: 0, y: 0, z: -0.05 }, 0.08, 0.055)).toBe(false);
  });
});
