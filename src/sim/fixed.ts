// Deterministic math helpers (§3.4). Only + - * / sqrt floor round min max abs are used:
// these are IEEE-exact in every JS engine, so every peer gets identical bits.

/** Angle units: 256 = one full turn. */
export const ANGLE_UNITS = 256;
const PI = 3.141592653589793;

/** sin(x) for x in [-PI, PI] via a Taylor polynomial (Horner form, + - * / only). */
function taylorSin(x: number): number {
  // fold into [-PI/2, PI/2] where the series converges fast: sin(x) = sin(PI - x)
  if (x > PI / 2) x = PI - x;
  else if (x < -PI / 2) x = -PI - x;
  const x2 = x * x;
  // x - x^3/3! + x^5/5! - ... + x^17/17!
  let t = 1 / 355687428096000; // 1/17!
  t = 1 / 1307674368000 - x2 * t; // 1/15!
  t = 1 / 6227020800 - x2 * t; // 1/13!
  t = 1 / 39916800 - x2 * t; // 1/11!
  t = 1 / 362880 - x2 * t; // 1/9!
  t = 1 / 5040 - x2 * t; // 1/7!
  t = 1 / 120 - x2 * t; // 1/5!
  t = 1 / 6 - x2 * t; // 1/3!
  t = 1 - x2 * t;
  return x * t;
}

export const SIN = new Float64Array(ANGLE_UNITS);
export const COS = new Float64Array(ANGLE_UNITS);
for (let i = 0; i < ANGLE_UNITS; i++) {
  let a = (i / ANGLE_UNITS) * 2 * PI;
  if (a > PI) a -= 2 * PI;
  SIN[i] = taylorSin(a);
  let c = a + PI / 2;
  if (c > PI) c -= 2 * PI;
  COS[i] = taylorSin(c);
}

export interface Vec { x: number; y: number }

/** Unit vector for an angle in angle units (0 = +x / east, 64 = +y / south). */
export function dirOf(angle: number): Vec {
  const i = ((Math.round(angle) % ANGLE_UNITS) + ANGLE_UNITS) % ANGLE_UNITS;
  return { x: COS[i], y: SIN[i] };
}
/** Rotate a vector by k angle units (k may be negative), then renormalise. */
export function rot(v: Vec, k: number): Vec {
  const i = ((Math.round(k) % ANGLE_UNITS) + ANGLE_UNITS) % ANGLE_UNITS;
  const c = COS[i], s = SIN[i];
  return norm({ x: v.x * c - v.y * s, y: v.x * s + v.y * c });
}
export function len(v: Vec): number { return Math.sqrt(v.x * v.x + v.y * v.y); }
export function norm(v: Vec): Vec {
  const l = len(v);
  return l > 1e-12 ? { x: v.x / l, y: v.y / l } : { x: 1, y: 0 };
}
export function dist(a: Vec, b: Vec): number { const dx = a.x - b.x, dy = a.y - b.y; return Math.sqrt(dx * dx + dy * dy); }
export function dot(a: Vec, b: Vec): number { return a.x * b.x + a.y * b.y; }
/** 2D cross product z-component: >0 means b is clockwise of a in screen coords (y down). */
export function cross(a: Vec, b: Vec): number { return a.x * b.y - a.y * b.x; }
export function clamp(v: number, lo: number, hi: number): number { return v < lo ? lo : v > hi ? hi : v; }

/**
 * Integer power table helper: x^p for p = n/d rational computed with sqrt + multiply only.
 * Used for the level curve 120 * L^1.6 (= L * L^(3/5)) so the sim never calls Math.pow.
 * L^0.6 via Newton iteration for the 5th root of L^3 (deterministic: + - * / only).
 */
export function pow06(x: number): number {
  if (x <= 0) return 0;
  const a = x * x * x; // target: r^5 = a
  let r = x > 1 ? x : 1;
  for (let i = 0; i < 60; i++) {
    const r4 = r * r * r * r;
    const next = r - (r4 * r - a) / (5 * r4);
    if (Math.abs(next - r) < 1e-12 * r) { r = next; break; }
    r = next;
  }
  return r;
}

/** Rotate a vector by a small angle `a` in radians (|a| < 0.5) with a polynomial sin/cos, then renormalise. */
export function rotSmall(v: Vec, a: number): Vec {
  const a2 = a * a;
  const c = 1 - a2 / 2 + (a2 * a2) / 24, s = a * (1 - a2 / 6 + (a2 * a2) / 120);
  return norm({ x: v.x * c - v.y * s, y: v.x * s + v.y * c });
}
