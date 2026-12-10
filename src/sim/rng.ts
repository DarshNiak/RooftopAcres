// mulberry32 seeded RNG (§3.4). The state is a single uint32 stored in GameState,
// so a save / a peer reproduces exactly the same random sequence.

export interface RngHolder { rng: number }

/** Advance the holder's RNG and return a float in [0, 1). */
export function rand(h: RngHolder): number {
  let t = (h.rng = (h.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** Integer in [lo, hi] inclusive. */
export function randInt(h: RngHolder, lo: number, hi: number): number {
  return lo + Math.floor(rand(h) * (hi - lo + 1));
}
/** Float in [lo, hi). */
export function randRange(h: RngHolder, lo: number, hi: number): number {
  return lo + rand(h) * (hi - lo);
}
/** "gauss-ish" value in about [-0.5, 0.5], centred on 0 (§9.2). */
export function gaussish(h: RngHolder): number {
  return (rand(h) + rand(h) + rand(h)) / 3 - 0.5;
}
/** Stateless hash of integers to [0,1): for seeded decoration placement. */
export function hash2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
