// 🧭 Fleet's guide on the HUD: a little compass card — an arrow that turns smoothly toward the machine (as
// the screen sees it: from your farmer or cab, or from the middle of the map), its name, how far, and ✕.
// The bouncing marker over the machine itself stays in the world (render/world.ts).

const h = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
/** a → b the short way round (radians) */
export const turnToward = (a: number, b: number, k: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
};

export class NavHud {
  readonly root = h('div', 'navhud');
  private dial = h('span', 'navdial');
  private needle = h('i', 'navneedle');
  private name = h('b');
  private dist = h('small');
  private angle: number | null = null;
  private shownText = '';
  private textAt = 0;

  constructor(parent: HTMLElement, stop: () => void) {
    this.dial.append(this.needle);
    const txt = h('span', 'navtext'); txt.append(this.name, this.dist);
    const x = h('button', 'navstop', '✕') as HTMLButtonElement;
    x.type = 'button'; x.setAttribute('aria-label', 'Stop guiding');
    x.addEventListener('pointerdown', e => e.stopPropagation());
    x.addEventListener('click', e => { e.stopPropagation(); stop(); });
    this.root.addEventListener('pointerdown', e => e.stopPropagation());
    this.root.append(this.dial, txt, x);
    parent.append(this.root);
  }

  /** Each frame: `angle` is the screen direction to the machine (0 = right, clockwise), or null to hide. */
  update(dt: number, nav: { angle: number; name: string; dist: string } | null) {
    if (!nav) { if (this.angle !== null) { this.root.classList.remove('open'); this.angle = null; } return; }
    if (this.angle === null) { this.angle = nav.angle; this.root.classList.add('open'); }
    // ease toward it (about a fifth of a second), so a jiggle of the camera or the farmer doesn't jerk it
    this.angle = turnToward(this.angle, nav.angle, 1 - Math.exp(-dt * 7));
    this.needle.style.transform = `rotate(${(this.angle * 180 / Math.PI).toFixed(1)}deg)`;
    // the words change a few times a second, not every frame
    const now = performance.now();
    const text = `${nav.name}|${nav.dist}`;
    if (text !== this.shownText && now - this.textAt > 250) {
      this.shownText = text; this.textAt = now;
      this.name.textContent = nav.name; this.dist.textContent = nav.dist;
    }
  }
}
