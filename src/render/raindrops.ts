// Raindrops on the screen (v0.62): while it rains the screen is a wet pane of glass. Small beads gather and dry,
// bigger drops cling, then slide down in jerks and leave a line of tiny beads behind; every drop is a little lens
// that shows the farm behind it upside down and blurred, with a dark rim and a glint of sky.
// Drawn in the premium-look pass (post.ts), which has the frame as a picture to bend. This file has no three.js:
// the wetness easing is tested on its own, and the GLSL below is only text the final pass includes.

/** Seconds for the glass to get wet when rain starts, and to dry once it stops. */
export const WET_UP = 3, DRY = 18;

/**
 * How wet the glass looks (0..1) one frame on: it follows the rain falling now (seasonlook's `rain`; drizzle ≈ 0.3,
 * rain ≈ 1), quickly when the rain comes and slowly when it stops, so the last drops linger and dry instead of vanishing.
 */
export function wetStep(shown: number, rain: number, dt: number): number {
  const target = rain < 0 ? 0 : rain > 1 ? 1 : rain;
  const tau = target > shown ? WET_UP : DRY;
  const k = dt <= 0 ? 0 : dt >= tau ? 1 : dt / tau;
  const next = shown + (target - shown) * k;
  return next < 0.002 && target === 0 ? 0 : next;
}

/** Glint brightness on the drops: a dull grey sky at night. */
export const dropLight = (night: number) => 0.38 * (1 - 0.75 * (night < 0 ? 0 : night > 1 ? 1 : night));

/**
 * GLSL: `vec4 drops(vec2 P, float t, float slideT, float a)`, the drop under screen point P (in units of the
 * screen's shorter side, y up): xy = where in the drop (-1..1 across it, 0 at its centre), z = its radius (same units),
 * w = how much drop is here (0 none, 1 inside). `t` runs on for beads that come and go, `slideT` moves the sliding
 * drops (it stands still with Reduce motion), `a` is the wetness.
 */
export const DROPS_GLSL = /* glsl */`
// a hash with no sine in it (sine-based hashes band on phone GPUs)
float dh(vec2 p) {
  vec3 q = fract(vec3(p.x, p.y, p.x + p.y) * vec3(0.1213, 0.1677, 0.0931));
  q += dot(q, q.zxy + 27.17);
  return fract((q.x + q.z) * q.y);
}
// small beads: each cell may hold one; it gathers, sits a while and dries
vec4 beadLayer(vec2 P, float cell, float seed, float t, float a) {
  vec2 g = P / cell, id = floor(g), f = fract(g) - 0.5;
  float h = dh(id + seed);
  if (h > a) return vec4(0.0);
  vec2 c = (vec2(dh(id + seed + 1.7), dh(id + seed + 2.9)) - 0.5) * 0.44;
  float R = cell * (0.14 + 0.12 * dh(id + seed + 4.3));
  float life = fract(t * (0.05 + 0.08 * dh(id + seed + 6.1)) + h * 3.0);
  float s = smoothstep(0.0, 0.06, life) * smoothstep(1.0, 0.55, life);
  vec2 d = (f - c) * cell / R;
  return vec4(d, R, smoothstep(1.0, 0.78, length(d)) * s);
}
// big drops: one per tall cell; it clings, then slides down in four quick hops and leaves tiny beads behind
vec4 slideLayer(vec2 P, vec2 cell, float seed, float slideT, float a) {
  vec2 g = P / cell;
  g.y += dh(vec2(floor(g.x), seed)) * 7.0;                 // each column starts at its own height
  vec2 id = floor(g), f = fract(g) - 0.5;
  float h = dh(id + seed);
  if (h > a) return vec4(0.0);
  float ph = fract(slideT * (0.16 + 0.26 * dh(id + seed + 7.7)) + h * 5.0);
  float hop = (floor(ph * 4.0) + smoothstep(0.55, 1.0, fract(ph * 4.0))) * 0.25;   // stick, slip, stick…
  float R = cell.x * (0.11 + 0.09 * dh(id + seed + 5.1));
  float xb = (dh(id + seed + 3.3) - 0.5) * 0.4;
  float sway = dh(id + seed + 8.9) * 6.283;
  vec2 c = vec2(xb + 0.04 * sin(hop * 14.0 + sway), 0.4 - 0.8 * hop);
  float s = smoothstep(0.0, 0.05, ph) * smoothstep(1.0, 0.92, ph);               // forms at the top, gone at the bottom
  vec2 d = (f - c) * cell / vec2(R, R * 1.25);                                     // a little taller than wide
  vec4 best = vec4(d, R, smoothstep(1.0, 0.8, length(d)) * s);
  // the trail: beads where the drop has just been (fixed on the glass, drying a little way behind it)
  float up = (f.y - c.y) * cell.y;                                                  // how far above the drop (P units)
  float trail = 0.16 * cell.y / 0.45;
  if (up > R * 1.2 && up < trail) {
    float gap = R * 1.1, k = floor((f.y + 0.5) * cell.y / gap), yk = (k + 0.5) * gap / cell.y - 0.5;
    float hk = dh(id + seed + k * 1.31);
    float hopK = (0.4 - yk) / 0.8;
    vec2 ck = vec2(xb + 0.04 * sin(hopK * 14.0 + sway) + (hk - 0.5) * 0.1, yk);
    float Rk = R * (0.25 + 0.2 * hk) * (1.0 - (yk - c.y) * cell.y / trail);
    vec2 dk = (f - ck) * cell / Rk;
    float mk = smoothstep(1.0, 0.75, length(dk)) * step(0.35, hk) * s;
    if (mk > best.w) best = vec4(dk, Rk, mk);
  }
  return best;
}
vec4 drops(vec2 P, float t, float slideT, float a) {
  vec4 r = beadLayer(P, 0.034, 1.0, t, a * 0.42);
  vec4 b = beadLayer(P + vec2(0.37, 0.11), 0.05, 5.0, t, a * 0.28); if (b.w > r.w) r = b;
  b = slideLayer(P, vec2(0.12, 0.45), 11.0, slideT, a * 0.42); if (b.w > r.w) r = b;
  b = slideLayer(P + vec2(0.05, 0.21), vec2(0.08, 0.32), 23.0, slideT * 1.1, a * 0.32); if (b.w > r.w) r = b;
  return r;
}
`;
