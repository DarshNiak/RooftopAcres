// Ground relief under machine tyres (suspension, M5.5 / M5.8): irregular, natural bumps
// instead of a repeating wave. Value noise on a hashed grid (smooth, random-looking,
// the same at the same spot every time), two sizes of bump, and a slow "patchiness"
// so some stretches of a field are nearly smooth and others bumpier.

/** Repeatable pseudo-random value −1..1 for a grid corner. */
function hash(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h & 0xffff) / 32767.5 - 1;
}

/** Smooth value noise −1..1 with grid cells `cell` metres across. */
function noise(x: number, y: number, cell: number, seed: number): number {
  const fx = x / cell, fy = y / cell;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  let tx = fx - ix, ty = fy - iy;
  tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
  const a = hash(ix, iy, seed), b = hash(ix + 1, iy, seed), c = hash(ix, iy + 1, seed), d = hash(ix + 1, iy + 1, seed);
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

/** How bumpy this stretch of ground is, 0.2..1 (patches tens of metres across; about a third nearly smooth). */
export function patchiness(x: number, y: number): number {
  const n = noise(x, y, 17, 3) * 0.5 + 0.5; // 0..1
  return 0.2 + 0.8 * n * n;
}

/** Ground relief under a tyre, within ±2 and mostly ±0.7 (scaled by the surface's roughness in metres). */
export function relief(x: number, y: number): number {
  return (noise(x, y, 2.3, 1) * 0.7 + noise(x, y, 0.9, 2) * 0.3) * 2 * patchiness(x, y);
}
