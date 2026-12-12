// Walk-mode controls: an on-screen joystick (bottom left) with Jump and Get-in buttons (bottom right) on
// touch screens, WASD / arrow keys, Space to jump and F to get in on a keyboard. The stick floats: put
// your thumb down anywhere in its corner and it centres there.
const h = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

export class WalkStick {
  readonly root = h('div', 'walkui');
  private pad = h('div', 'wstick');
  private knob = h('div', 'wknob');
  private jumpBtn = h('button', 'wbtn wjump', '<b>⤒</b><small>Jump</small>');
  readonly getInBtn = h('button', 'wbtn wgetin', '<b>🚜</b><small>Get in</small>');
  private sx = 0; private sy = 0; private touchId: number | null = null; private cx = 0; private cy = 0;
  private keys = new Set<string>();
  private jumpQ = false;
  /** last time the player pushed the stick or a key (to re-attach the camera) */
  pushed = false;
  enabled = false;

  constructor(private act: { getIn: () => void }) {
    this.pad.append(this.knob);
    this.root.append(this.pad, this.jumpBtn, this.getInBtn);
    this.getInBtn.hidden = true;
    const R = 46;
    const move = (x: number, y: number) => {
      let dx = x - this.cx, dy = y - this.cy;
      const l = Math.hypot(dx, dy);
      if (l > R) { dx = dx / l * R; dy = dy / l * R; }
      this.sx = dx / R; this.sy = -dy / R;
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    this.pad.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      this.touchId = e.pointerId; this.pad.setPointerCapture(e.pointerId);
      const r = this.pad.getBoundingClientRect();
      this.cx = r.left + r.width / 2; this.cy = r.top + r.height / 2;
      move(e.clientX, e.clientY);
      this.pad.classList.add('on');
    });
    this.pad.addEventListener('pointermove', e => { if (e.pointerId === this.touchId) { e.preventDefault(); move(e.clientX, e.clientY); } });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.touchId) return;
      this.touchId = null; this.sx = this.sy = 0; this.knob.style.transform = ''; this.pad.classList.remove('on');
    };
    this.pad.addEventListener('pointerup', end); this.pad.addEventListener('pointercancel', end);
    this.jumpBtn.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); this.jumpQ = true; });
    this.getInBtn.addEventListener('click', e => { e.stopPropagation(); this.act.getIn(); });
    window.addEventListener('keydown', e => {
      if (!this.enabled || (e.target as HTMLElement)?.closest?.('input, textarea')) return;
      const k = e.key.toLowerCase();
      if (k === ' ') { this.jumpQ = true; e.preventDefault(); return; }
      if (k === 'f' && !this.getInBtn.hidden && !e.repeat) { this.act.getIn(); return; }
      if ('wasd'.includes(k) || k.startsWith('arrow') || k === 'shift') { this.keys.add(k); if (k.startsWith('arrow')) e.preventDefault(); }
    });
    window.addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  /** Is a walking key held? (the farm view's key panning steps aside while walking is on) */
  get keyHeld() { return this.keys.size > 0; }

  /** Stick (right, up), length 0..1. Keys run; hold Shift to walk. */
  vec(): [number, number] {
    const k = this.keys;
    let x = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    let y = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    if (x || y) {
      const l = Math.hypot(x, y), m = k.has('shift') ? 0.45 : 1;
      x = x / l * m; y = y / l * m;
    } else { x = this.sx; y = this.sy; }
    this.pushed = Math.hypot(x, y) > 0.1;
    return [x, y];
  }
  takeJump() { const j = this.jumpQ; this.jumpQ = false; return j; }

  show(on: boolean) {
    this.enabled = on;
    this.root.hidden = !on;
    if (!on) { this.keys.clear(); this.sx = this.sy = 0; this.knob.style.transform = ''; this.touchId = null; }
  }
  /** Name the machine you can get into (or hide the button). */
  offer(label: string | null, icon = '🚜') {
    this.getInBtn.hidden = !label;
    if (label) { this.getInBtn.querySelector('small')!.textContent = label; this.getInBtn.querySelector('b')!.textContent = icon; }
  }
}
