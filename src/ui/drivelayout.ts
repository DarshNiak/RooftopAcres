import { clampPart, clampScale, emptyLayout, isDefault, LAYOUT_KEY, parseLayout, SCALE_MAX, SCALE_MIN, type LayoutData, type Orient, type PartPos } from './layoutstore';

/** One control the player can move and resize. */
export interface Part { key: string; el: HTMLElement; name: string }

const h = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

/**
 * Arrange the driving controls: drag a control to move it, pinch it or use the slider to resize it.
 * Saved on this phone, one layout for portrait and one for landscape. The controls read touches with
 * getBoundingClientRect, so moving them with CSS translate/scale keeps them working.
 */
export class DriveLayout {
  private data: LayoutData = emptyLayout();
  private panel = h('div', 'dlayout');
  private slider: HTMLInputElement;
  private selName: HTMLElement;
  private sel: Part | null = null;
  private drags = new Map<number, { x: number; y: number }>();
  private grab: { part: Part; base: { cx: number; cy: number; w: number; h: number }; start: PartPos; x: number; y: number; pinch0: number } | null = null;
  editing = false;
  private onDone: (() => void) | null = null;

  constructor(private root: HTMLElement, private parts: Part[], private toast: (t: string) => void) {
    try { this.data = parseLayout(localStorage.getItem(LAYOUT_KEY)); } catch { /* private mode */ }
    for (const p of parts) p.el.dataset.part = p.key;
    this.panel.innerHTML = `<b>✥ Arrange the controls</b>
      <small class="dl-hint">Drag a control to move it. Tap it, then pinch or slide to resize.</small>
      <label class="dl-size"><span class="dl-name">Pick a control</span><input type="range" min="${SCALE_MIN * 100}" max="${SCALE_MAX * 100}" step="5" value="100" disabled><em>100%</em></label>
      <div class="dl-btns"><button type="button" data-dl="one" disabled>↺ Reset</button><button type="button" data-dl="all">↺ Reset all</button><button type="button" data-dl="done" class="primary">✓ Done</button></div>`;
    this.slider = this.panel.querySelector('input')!;
    this.selName = this.panel.querySelector('.dl-name')!;
    this.slider.addEventListener('input', () => {
      if (!this.sel) return;
      const p = this.get(this.sel.key);
      this.set(this.sel, { ...p, s: Number(this.slider.value) / 100 });
    });
    this.panel.querySelector('[data-dl=one]')!.addEventListener('click', () => { if (this.sel) { this.set(this.sel, { x: 0, y: 0, s: 1 }); this.paintPanel(); } });
    this.panel.querySelector('[data-dl=all]')!.addEventListener('click', () => {
      this.data[this.orient()] = {};
      this.save(); this.apply(); this.paintPanel();
      this.toast(`↺ Controls back where they started (${this.orient()})`);
    });
    this.panel.querySelector('[data-dl=done]')!.addEventListener('click', () => this.stop());

    // while arranging, a touch on a control moves it instead of pressing it
    root.addEventListener('pointerdown', this.down, true);
    root.addEventListener('click', this.swallow, true);
    window.addEventListener('pointermove', this.move);
    window.addEventListener('pointerup', this.up);
    window.addEventListener('pointercancel', this.up);
    window.addEventListener('resize', () => requestAnimationFrame(() => { if (this.root.classList.contains('open')) this.apply(); }));
  }

  private orient(): Orient { return document.body.classList.contains('portrait') ? 'portrait' : 'landscape'; }
  private get(key: string): PartPos { return this.data[this.orient()][key] ?? { x: 0, y: 0, s: 1 }; }
  private save() { try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(this.data)); } catch { /* private mode */ } }

  /** Moved or resized from where the game puts it (this orientation). */
  get custom() { return this.parts.some(p => !isDefault(this.data[this.orient()][p.key])); }

  private style(el: HTMLElement, p: PartPos | undefined) {
    if (isDefault(p)) { el.style.translate = ''; el.style.scale = ''; return; }
    el.style.translate = `${p!.x}px ${p!.y}px`;
    el.style.scale = String(p!.s);
  }
  /** Where the game puts a part: centre and size without the player's move and resize. */
  private base(part: Part) {
    const r = part.el.getBoundingClientRect();
    const p = this.get(part.key);
    const on = !isDefault(this.data[this.orient()][part.key]);
    const s = on ? p.s : 1;
    return { cx: r.left + r.width / 2 - (on ? p.x : 0), cy: r.top + r.height / 2 - (on ? p.y : 0), w: r.width / s, h: r.height / s };
  }
  private fit(part: Part, p: PartPos, base = this.base(part)) {
    return base.w > 0 ? clampPart(base, p, window.innerWidth, window.innerHeight) : { x: p.x, y: p.y, s: clampScale(p.s) };
  }

  /** Put every part where the player left it (for this orientation), kept on screen. */
  apply() {
    const o = this.orient();
    for (const part of this.parts) {
      const p = this.data[o][part.key];
      if (isDefault(p)) { this.style(part.el, undefined); continue; }
      const f = this.fit(part, p!);
      this.data[o][part.key] = f;
      this.style(part.el, f);
    }
  }
  private set(part: Part, p: PartPos, base?: { cx: number; cy: number; w: number; h: number }) {
    const f = this.fit(part, p, base);
    if (isDefault(f)) delete this.data[this.orient()][part.key]; else this.data[this.orient()][part.key] = f;
    this.style(part.el, f);
    this.save();
    if (part === this.sel) this.paintSize();
  }

  start(onDone?: () => void) {
    if (this.editing) return;
    this.editing = true;
    this.onDone = onDone ?? null;
    this.root.classList.add('editing');
    this.root.append(this.panel);
    this.select(null);
    this.apply();
  }
  stop() {
    if (!this.editing) return;
    this.editing = false;
    this.grab = null; this.drags.clear();
    this.select(null);
    this.root.classList.remove('editing');
    this.panel.remove();
    this.save();
    const done = this.onDone; this.onDone = null;
    done?.();
  }

  private select(part: Part | null) {
    this.sel?.el.classList.remove('dl-sel');
    this.sel = part;
    part?.el.classList.add('dl-sel');
    this.paintPanel();
  }
  private paintPanel() {
    const has = !!this.sel;
    this.selName.textContent = this.sel ? this.sel.name : 'Pick a control';
    this.slider.disabled = !has;
    (this.panel.querySelector('[data-dl=one]') as HTMLButtonElement).disabled = !has;
    this.paintSize();
  }
  private paintSize() {
    const s = this.sel ? this.get(this.sel.key).s : 1;
    this.slider.value = String(Math.round(s * 100));
    this.panel.querySelector('em')!.textContent = `${Math.round(s * 100)}%`;
  }

  private partAt(t: EventTarget | null) {
    const el = (t as Element | null)?.closest?.('[data-part]');
    return el ? this.parts.find(p => p.el === el) ?? null : null;
  }
  private swallow = (e: Event) => {
    if (!this.editing || this.panel.contains(e.target as Node)) return;
    e.stopPropagation(); e.preventDefault();
  };
  private down = (e: PointerEvent) => {
    if (!this.editing || this.panel.contains(e.target as Node)) return;
    e.stopPropagation(); e.preventDefault();
    this.drags.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.drags.size === 2 && this.grab) { this.grab.pinch0 = this.spread(); this.grab.start = { ...this.get(this.grab.part.key) }; this.grab.x = this.mid().x; this.grab.y = this.mid().y; return; }
    if (this.drags.size > 2) return;
    const part = this.partAt(e.target);
    this.select(part);
    if (!part) { this.grab = null; return; }
    this.grab = { part, base: this.base(part), start: { ...this.get(part.key) }, x: e.clientX, y: e.clientY, pinch0: 0 };
    this.panel.classList.add('faint');
  };
  private spread() { const [a, b] = [...this.drags.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; }
  private mid() { const v = [...this.drags.values()]; return { x: v.reduce((n, p) => n + p.x, 0) / v.length, y: v.reduce((n, p) => n + p.y, 0) / v.length }; }
  private move = (e: PointerEvent) => {
    if (!this.editing || !this.drags.has(e.pointerId)) return;
    this.drags.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = this.grab;
    if (!g) return;
    const m = this.drags.size >= 2 ? this.mid() : { x: e.clientX, y: e.clientY };
    const s = this.drags.size >= 2 && g.pinch0 > 10 ? g.start.s * this.spread() / g.pinch0 : g.start.s;
    this.set(g.part, { x: g.start.x + m.x - g.x, y: g.start.y + m.y - g.y, s }, g.base);
  };
  private up = (e: PointerEvent) => {
    if (!this.drags.delete(e.pointerId)) return;
    const g = this.grab;
    if (g && this.drags.size === 1) {
      // one finger left after a pinch: carry on dragging from here
      const [p] = [...this.drags.values()];
      g.start = { ...this.get(g.part.key) }; g.x = p.x; g.y = p.y; g.pinch0 = 0;
    }
    if (this.drags.size === 0) { this.grab = null; this.panel.classList.remove('faint'); }
  };
}
