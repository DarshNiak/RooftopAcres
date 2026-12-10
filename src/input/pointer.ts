// Touch / mouse / keyboard → camera moves and taps (§20).
// Pointer Events give one code path for finger and mouse.
import type { Camera } from '../render/camera';

export interface InputHooks {
  changed(): void;
  tap(sx: number, sy: number): void;
  escape(): void;
  /** Called when the user drags the camera somewhere else (stops following a vehicle). Zooming doesn't. */
  userMoved?(): void;
  /** While true the keyboard belongs to something else (hand driving). */
  keysBlocked?(): boolean;
}

const TAP_SLOP = 9; // px
const DOUBLE_TAP_MS = 300;

export class PointerInput {
  private pts = new Map<number, { x: number; y: number; sx: number; sy: number; t: number }>();
  private pinch: { d: number; mx: number; my: number } | null = null;
  private moved = false;
  private lastTap = { t: 0, x: 0, y: 0 };
  private keys = new Set<string>();

  constructor(private el: HTMLElement, private cam: Camera, private hooks: InputHooks) {
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.cancel);
    el.addEventListener('wheel', this.wheel, { passive: false });
    el.addEventListener('contextmenu', e => e.preventDefault());
    window.addEventListener('keydown', this.keydown);
    window.addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  private down = (e: PointerEvent) => {
    this.el.setPointerCapture?.(e.pointerId);
    this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() });
    if (this.pts.size === 1) this.moved = false;
    if (this.pts.size === 2) { this.pinch = this.pinchInfo(); this.moved = true; }
  };
  private move = (e: PointerEvent) => {
    const p = this.pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (this.pts.size === 1) {
      if (!this.moved && Math.hypot(p.x - p.sx, p.y - p.sy) < TAP_SLOP) return;
      if (!this.moved) { this.moved = true; this.cam.panScreen(p.x - p.sx - dx, p.y - p.sy - dy); }
      this.cam.panScreen(dx, dy);
      this.hooks.userMoved?.();
      this.hooks.changed();
    } else if (this.pts.size === 2 && this.pinch) {
      const now = this.pinchInfo();
      // following a vehicle: a pinch only zooms (the camera keeps following)
      if (!this.cam.tracking) this.cam.panScreen(now.mx - this.pinch.mx, now.my - this.pinch.my);
      if (this.pinch.d > 0) this.cam.zoomAt(now.d / this.pinch.d, now.mx, now.my);
      this.pinch = now;
      if (!this.cam.tracking) this.hooks.userMoved?.();
      this.hooks.changed();
    }
  };
  private up = (e: PointerEvent) => {
    const p = this.pts.get(e.pointerId);
    this.pts.delete(e.pointerId);
    if (this.pts.size < 2) this.pinch = null;
    if (!p || this.moved || this.pts.size > 0) return;
    if (e.button === 2) return;
    const now = performance.now();
    if (now - this.lastTap.t < DOUBLE_TAP_MS && Math.hypot(p.x - this.lastTap.x, p.y - this.lastTap.y) < 30 && e.pointerType === 'touch') {
      this.cam.zoomAt(1.4, p.x, p.y);
      this.lastTap.t = 0;
      this.hooks.changed();
      return;
    }
    this.lastTap = { t: now, x: p.x, y: p.y };
    this.hooks.tap(p.x, p.y);
  };
  private cancel = (e: PointerEvent) => { this.pts.delete(e.pointerId); this.pinch = null; };
  private pinchInfo() {
    const [a, b] = [...this.pts.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }
  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
    this.cam.zoomAt(f, e.clientX, e.clientY);
    this.hooks.changed();
  };
  private keydown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement)?.closest?.('input, textarea')) return;
    const k = e.key.toLowerCase();
    if (k === 'escape') { this.hooks.escape(); return; }
    if (this.hooks.keysBlocked?.()) return;
    if (k === '+' || k === '=') { this.cam.zoomAt(1.2, this.cam.W / 2, this.cam.H / 2); this.hooks.changed(); return; }
    if (k === '-' || k === '_') { this.cam.zoomAt(1 / 1.2, this.cam.W / 2, this.cam.H / 2); this.hooks.changed(); return; }
    this.keys.add(k);
  };

  /** Per-frame: keyboard panning. */
  update(dt: number) {
    if (this.hooks.keysBlocked?.()) return;
    let dx = 0, dy = 0;
    const k = this.keys;
    if (k.has('a') || k.has('arrowleft')) dx += 1;
    if (k.has('d') || k.has('arrowright')) dx -= 1;
    if (k.has('w') || k.has('arrowup')) dy += 1;
    if (k.has('s') || k.has('arrowdown')) dy -= 1;
    if (dx || dy) {
      const sp = 700 * dt;
      this.cam.panScreen(dx * sp, dy * sp);
      this.hooks.userMoved?.();
      this.hooks.changed();
    }
  }
}
