// Animals in their pens (§11, M9): little cartoon chickens, sheep, cows and pigs wander inside the fenced
// pasture, hop when the pen is happy, and a small shed shows where the pen is. Purely visual: positions come
// from the clock, nothing here touches the sim.
import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, type BufferGeometry, type Scene } from 'three';
import { ANIMALS, ANIMAL_IDS, VISIBLE, penRect, type AnimalId } from '../data/animals';
import type { GameState } from '../sim/state';
import { penOf } from '../sim/animals';

const mat = new Map<string, MeshStandardMaterial>();
const M = (c: string) => { let m = mat.get(c); if (!m) { m = new MeshStandardMaterial({ color: c, roughness: 0.85 }); mat.set(c, m); } return m; };
const part = (g: BufferGeometry, c: string, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => {
  const m = new Mesh(g, M(c)); m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.castShadow = true; return m;
};
const ball = (r: number) => new SphereGeometry(r, 10, 8);
const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);

/** One animal, nose pointing +x, standing on y = 0. */
function model(a: AnimalId, i: number): Group {
  const g = new Group();
  switch (a) {
    case 'chicken': {
      const col = i % 5 === 0 ? '#B5733A' : '#F7F3E8';
      g.add(part(ball(0.32), col, 0, 0.42, 0, 1.15, 1, 0.9), part(ball(0.17), col, 0.3, 0.72, 0), part(box(0.16, 0.08, 0.05), '#F2B632', 0.5, 0.7, 0), part(box(0.1, 0.1, 0.05), '#D8402F', 0.3, 0.9, 0), part(box(0.12, 0.2, 0.3), col, -0.36, 0.55, 0), part(box(0.04, 0.22, 0.04), '#F2B632', 0, 0.11, 0.1), part(box(0.04, 0.22, 0.04), '#F2B632', 0, 0.11, -0.1));
      break;
    }
    case 'sheep':
      g.add(part(ball(0.55), '#F4F0E4', 0, 0.85, 0, 1.2, 1, 1), part(ball(0.2), '#F4F0E4', 0.2, 1.2, 0.0), part(ball(0.22), '#3A332E', 0.72, 0.98, 0, 1.2, 1, 0.9), part(box(0.1, 0.5, 0.1), '#3A332E', 0.3, 0.25, 0.25), part(box(0.1, 0.5, 0.1), '#3A332E', 0.3, 0.25, -0.25), part(box(0.1, 0.5, 0.1), '#3A332E', -0.3, 0.25, 0.25), part(box(0.1, 0.5, 0.1), '#3A332E', -0.3, 0.25, -0.25));
      break;
    case 'cow': {
      const patch = i % 3 === 0 ? '#5A3B26' : '#2E2E2E';
      g.add(part(box(1.9, 1.0, 0.9), '#F7F4EC', 0, 1.2, 0), part(box(0.7, 0.5, 0.92), patch, -0.2, 1.35, 0), part(box(0.5, 0.45, 0.4), patch, 0.5, 1.5, 0.3),
        part(box(0.6, 0.55, 0.6), '#F7F4EC', 1.2, 1.45, 0), part(box(0.3, 0.3, 0.5), '#F2A7A7', 1.55, 1.3, 0), part(box(0.08, 0.2, 0.08), '#E9DDB8', 1.1, 1.8, 0.22), part(box(0.08, 0.2, 0.08), '#E9DDB8', 1.1, 1.8, -0.22));
      for (const [x, z] of [[0.7, 0.3], [0.7, -0.3], [-0.7, 0.3], [-0.7, -0.3]]) g.add(part(box(0.2, 0.75, 0.2), '#F7F4EC', x, 0.38, z));
      g.scale.setScalar(0.8);
      break;
    }
    case 'pig':
      g.add(part(ball(0.5), '#F2A7B0', 0, 0.62, 0, 1.4, 1, 1), part(ball(0.28), '#F2A7B0', 0.62, 0.7, 0), part(box(0.14, 0.16, 0.26), '#E88C99', 0.9, 0.66, 0), part(new ConeGeometry(0.1, 0.18, 4), '#E88C99', 0.6, 1.02, 0.14), part(new ConeGeometry(0.1, 0.18, 4), '#E88C99', 0.6, 1.02, -0.14), part(box(0.14, 0.4, 0.14), '#E88C99', 0.35, 0.2, 0.22), part(box(0.14, 0.4, 0.14), '#E88C99', 0.35, 0.2, -0.22), part(box(0.14, 0.4, 0.14), '#E88C99', -0.35, 0.2, 0.22), part(box(0.14, 0.4, 0.14), '#E88C99', -0.35, 0.2, -0.22));
      break;
  }
  return g;
}

/** A small shed in the pen's north-west corner. */
function shed(a: AnimalId): Group {
  const col = { chicken: '#C8463A', sheep: '#8A6A45', cow: '#B5472F', pig: '#9A6A4A' }[a];
  const g = new Group();
  g.add(part(box(7, 3.4, 5), col, 0, 1.7, 0), part(new CylinderGeometry(0.01, 3.9, 2, 4, 1), '#6B4329', 0, 4.4, 0, 1, 1, 0.78));
  g.children[1].rotation.y = Math.PI / 4;
  g.add(part(box(1.6, 2.2, 0.15), '#3E2F22', 0, 1.1, 2.55));
  return g;
}

interface Walker { g: Group; hx: number; hz: number; ax: number; az: number; ph: number; sp: number }

export class Animals3D {
  private group = new Group();
  private key = '';
  private walkers: { a: AnimalId; w: Walker[]; happy: number; rect: { x: number; y: number; w: number; h: number } }[] = [];
  constructor(scene: Scene) { scene.add(this.group); }

  /** Rebuild when pens, counts or tiers change. */
  sync(s: GameState) {
    const key = ANIMAL_IDS.map(a => { const p = penOf(s, a); return p ? `${a}${p.count > 0 ? Math.min(p.count, VISIBLE) : 0}` : ''; }).join('|') + '#' + ANIMAL_IDS.map(a => penOf(s, a) ? 1 : 0).join('');
    if (key === this.key) { for (const pw of this.walkers) pw.happy = penOf(s, pw.a)?.happy ?? 0; return; }
    this.key = key;
    for (const c of this.group.children.slice()) this.group.remove(c);   // geometries are tiny and shared per build
    this.walkers = [];
    for (const a of ANIMAL_IDS) {
      const p = penOf(s, a);
      if (!p) continue;
      const r = penRect(a);
      const sh = shed(a);
      sh.position.set(r.x + 5.2, 0, r.y + 4.2);
      this.group.add(sh);
      const n = Math.min(p.count, VISIBLE), ws: Walker[] = [];
      const cols = Math.max(1, Math.ceil(Math.sqrt(n * (r.w / r.h))));
      for (let i = 0; i < n; i++) {
        const g = model(a, i);
        g.scale.multiplyScalar(({ chicken: 2.2, sheep: 1.9, cow: 1.7, pig: 2 } as const)[a]);   // cartoon scale: readable from the farm camera
        const col = i % cols, row = Math.floor(i / cols), rows = Math.ceil(n / cols);
        const hx = r.x + 12 + (r.w - 20) * ((col + 0.5) / cols), hz = r.y + 12 + (r.h - 18) * ((row + 0.5) / rows);
        const wk: Walker = { g, hx, hz, ax: Math.min(3.5, (r.w - 20) / cols / 2.4), az: Math.min(3, (r.h - 18) / rows / 2.4), ph: i * 1.9 + a.length, sp: 0.18 + (i % 4) * 0.04 };
        g.position.set(hx, 0, hz);
        this.group.add(g);
        ws.push(wk);
      }
      this.walkers.push({ a, w: ws, happy: p.happy, rect: r });
    }
  }

  /** Is anything moving (so the world keeps redrawing)? */
  get animating() { return this.walkers.some(p => p.w.length > 0); }

  update(now: number) {
    const t = now / 1000;
    for (const pw of this.walkers) for (const k of pw.w) {
      const u = t * k.sp + k.ph;
      const x = k.hx + Math.sin(u) * k.ax, z = k.hz + Math.cos(u * 0.8) * k.az;
      const dx = Math.cos(u) * k.ax, dz = -Math.sin(u * 0.8) * 0.8 * k.az;
      k.g.position.x = x; k.g.position.z = z;
      k.g.rotation.y = Math.atan2(-dz, dx);
      // happy pens hop a little now and then
      const hop = pw.happy > 70 ? Math.max(0, Math.sin(t * 2.2 + k.ph * 3) - 0.92) * 4 : 0;
      k.g.position.y = hop * (ANIMALS[pw.a].id === 'cow' ? 0.15 : 0.5);
    }
  }
}
