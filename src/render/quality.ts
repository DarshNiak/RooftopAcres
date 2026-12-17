// Graphics quality ladder (M14 performance pass). Pure: no DOM, no three.js, so the tests can drive it.
//
// When a phone can't keep up, the costly extras go first (grass tufts, then shadow detail) and only then
// the resolution, so the picture stays sharp as long as it can. When the phone has spare time again the
// ladder climbs back, a step at a time, waiting longer before retrying a step that was too much.

export type GraphicsMode = 'auto' | 'best' | 'battery';

export interface Step {
  /** share of the device's own resolution (1 = full, capped at 2× pixels) */
  res: number;
  /** sun shadow map size on a phone / a computer */
  shadow: [number, number];
  /** share of the grass tufts drawn */
  grass: number;
}

/** From lightest (0) to finest (top). */
export const LADDER: Step[] = [
  { res: 0.6, shadow: [1024, 2048], grass: 0.25 },
  { res: 0.72, shadow: [1024, 2048], grass: 0.3 },
  { res: 0.85, shadow: [1024, 2048], grass: 0.35 },
  { res: 1, shadow: [1024, 2048], grass: 0.45 },
  { res: 1, shadow: [1536, 3072], grass: 0.7 },
  { res: 1, shadow: [2048, 4096], grass: 1 },
];
export const TOP = LADDER.length - 1;
/** Battery saver: never finer than this step, and 30 frames a second. */
export const BATTERY_TOP = 3;
export const BATTERY_FPS = 30;

/** The frame interval a mode aims for (ms). */
export const targetMs = (mode: GraphicsMode) => (mode === 'battery' ? 1000 / BATTERY_FPS : 1000 / 60);

/**
 * Watches frame times and moves along the ladder.
 * Down: frames ~15 % slower than the target for 1.2 s. Up: frames on time for `upAfter` ms
 * (8 s at first; each time a step proves too much it waits twice as long before trying it again, up to 2 min).
 */
export class QualityLadder {
  level: number;
  private ema: number;
  private slow = 0; private fine = 0;
  /** per level: how long to wait (ms) before climbing to it again */
  private wait: number[] = LADDER.map(() => 8000);
  /** a step change happened this frame (the caller applies it) */
  changed = false;

  constructor(public mode: GraphicsMode = 'auto', start = TOP) {
    this.level = this.cap(start);
    this.ema = targetMs(mode);
  }
  private cap(l: number) { return Math.max(0, Math.min(this.mode === 'battery' ? BATTERY_TOP : TOP, l)); }
  get step(): Step { return LADDER[this.level]; }

  setMode(mode: GraphicsMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.ema = targetMs(mode); this.slow = 0; this.fine = 0;
    const l = mode === 'best' ? TOP : mode === 'battery' ? Math.min(this.level, BATTERY_TOP) : this.level;
    this.changed = l !== this.level; this.level = l;
  }

  /** One rendered frame that took `ms` since the one before. Returns true when the step changed. */
  frame(ms: number): boolean {
    this.changed = false;
    if (ms > 1000 || ms <= 0) return false; // a tab switch or a pause, not the game being slow (idle gaps are left out by the caller)
    if (this.mode === 'best') return false; // full detail whatever it costs
    const t = targetMs(this.mode);
    this.ema = this.ema * 0.9 + ms * 0.1;
    if (this.ema > t * 1.15) { this.slow += ms; this.fine = 0; }
    else if (this.ema < t * 1.06) { this.fine += ms; this.slow = 0; }
    else { this.slow = 0; this.fine = 0; }
    if (this.slow > 1200 && this.level > 0) {
      // the step we leave was too much: try it again later than last time
      this.wait[this.level] = Math.min(120_000, this.wait[this.level] * 2);
      this.level--; this.slow = 0; this.fine = 0; this.ema = t;
      return (this.changed = true);
    }
    const up = this.cap(this.level + 1);
    if (up > this.level && this.fine > this.wait[up]) {
      this.level = up; this.fine = 0; this.slow = 0;
      return (this.changed = true);
    }
    return false;
  }
}
