/** Where the player put each on-screen driving control, and how big (pure: no DOM, so the tests can run it). */
export interface PartPos { x: number; y: number; s: number }
export type Orient = 'portrait' | 'landscape';
export type LayoutData = Record<Orient, Record<string, PartPos>>;

export const SCALE_MIN = 0.5;
export const SCALE_MAX = 1.8;
export const LAYOUT_KEY = 'ra.driveLayout';

export const emptyLayout = (): LayoutData => ({ portrait: {}, landscape: {} });

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
export const clampScale = (s: number) => Math.max(SCALE_MIN, Math.min(SCALE_MAX, s));

/** Read a saved layout, dropping anything broken. */
export function parseLayout(raw: string | null): LayoutData {
  const out = emptyLayout();
  if (!raw) return out;
  try {
    const j = JSON.parse(raw) as Record<string, Record<string, Partial<PartPos>>>;
    for (const o of ['portrait', 'landscape'] as const) {
      const src = j?.[o];
      if (!src || typeof src !== 'object') continue;
      for (const [k, p] of Object.entries(src)) {
        if (!p || typeof p !== 'object') continue;
        out[o][k] = { x: num(p.x, 0), y: num(p.y, 0), s: clampScale(num(p.s, 1)) };
      }
    }
  } catch { /* broken: start fresh */ }
  return out;
}

/** True when a part sits where the game put it. */
export const isDefault = (p: PartPos | undefined) => !p || (Math.abs(p.x) < 0.5 && Math.abs(p.y) < 0.5 && Math.abs(p.s - 1) < 0.01);

/**
 * Keep a part on screen. base: its centre and size where the game puts it (no move, no resize);
 * the part is resized about its centre, so its new centre is base + offset.
 * At least `keep` px of it stays visible on every side (all of it when it fits).
 */
export function clampPart(base: { cx: number; cy: number; w: number; h: number }, p: PartPos, vw: number, vh: number, keep = 8): PartPos {
  const s = clampScale(p.s);
  const hw = base.w * s / 2, hh = base.h * s / 2;
  const lim = (c: number, half: number, size: number) => {
    const lo = Math.min(half + keep, size / 2), hi = Math.max(size - half - keep, size / 2);
    return Math.max(lo, Math.min(hi, c));
  };
  const cx = lim(base.cx + p.x, hw, vw), cy = lim(base.cy + p.y, hh, vh);
  return { x: Math.round(cx - base.cx), y: Math.round(cy - base.cy), s: Math.round(s * 100) / 100 };
}
