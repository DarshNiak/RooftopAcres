// Keepsakes on the farmhouse porch (§17.2): each farmer's little item — a mug, a guitar,
// a kite… — on a plank by the door, standing on a ring in their colour. It glows softly
// when they played in the last 24 hours; after a long absence it simply waits there.
import {
  BoxGeometry, Color, CylinderGeometry, Group, Mesh, MeshStandardMaterial, RingGeometry, SphereGeometry, TorusGeometry,
  type BufferGeometry, type Scene,
} from 'three';
import type { GameState } from '../sim/state';
import type { Keepsake } from '../sim/presence';
import { colourFor } from '../account/profiles';

/** The farmhouse door faces south; the porch runs along that wall (see data/scenery). */
const PORCH = { x0: 561.2, x1: 576.8, y: 663.6, door: 569 };
const DAY_MS = 86_400_000;

type Part = [BufferGeometry, string, number, number, number, number?, number?, number?];
const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);
const cyl = (r: number, h: number, r2 = r) => new CylinderGeometry(r2, r, h, 14);
const ball = (r: number) => new SphereGeometry(r, 14, 10);
const at = (m: Mesh, x: number, y: number, z: number) => { m.position.set(x, y, z); return m; };

/** Each keepsake from a few primitives: [geometry, colour, x, y, z, rotX, rotY, rotZ] (~1 m tall, cartoon size). */
function parts(k: Keepsake): Part[] {
  switch (k) {
    case 'mug': return [[cyl(0.32, 0.6), '#F4EDE1', 0, 0.3, 0], [new TorusGeometry(0.17, 0.05, 8, 14), '#F4EDE1', 0.36, 0.32, 0, 0, 0, 0], [cyl(0.29, 0.02), '#6B4329', 0, 0.59, 0]];
    case 'cap': return [[new SphereGeometry(0.4, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), '#3E7FB8', 0, 0.02, 0], [box(0.5, 0.04, 0.4), '#2F6596', 0, 0.04, 0.42], [ball(0.06), '#F4EDE1', 0, 0.42, 0]];
    case 'guitar': return [[ball(0.32), '#C8873E', 0, 0.36, 0], [ball(0.24), '#C8873E', 0, 0.78, 0], [box(0.1, 0.8, 0.08), '#6B4329', 0, 1.3, 0], [cyl(0.08, 0.04), '#3E2F22', 0, 0.5, 0.25, Math.PI / 2]];
    case 'football': return [[ball(0.38), '#F7F7F2', 0, 0.38, 0], [ball(0.12), '#2E2E2E', 0.25, 0.55, 0.2], [ball(0.12), '#2E2E2E', -0.3, 0.42, 0.12], [ball(0.12), '#2E2E2E', 0.05, 0.4, -0.34]];
    case 'bat': return [[box(0.22, 1.1, 0.1), '#E3C48D', 0, 0.75, 0, 0, 0, 0.25], [cyl(0.05, 0.45), '#2E2E2E', -0.2, 1.45, 0, 0, 0, 0.25], [ball(0.13), '#C8463A', 0.35, 0.13, 0.15]];
    case 'kite': return [[box(0.8, 0.8, 0.04), '#F06B5A', 0, 1.0, 0, 0, 0, Math.PI / 4], [box(0.04, 1.1, 0.05), '#FFF7E6', 0, 1.0, 0.03], [box(0.04, 0.6, 0.03), '#F2B632', 0, 0.3, 0, 0, 0, 0.3]];
    case 'headphones': return [[new TorusGeometry(0.35, 0.06, 8, 16, Math.PI), '#2E2E2E', 0, 0.3, 0], [cyl(0.16, 0.14), '#5BAA45', -0.35, 0.3, 0, 0, 0, Math.PI / 2], [cyl(0.16, 0.14), '#5BAA45', 0.35, 0.3, 0, 0, 0, Math.PI / 2]];
    case 'teddy': return [[ball(0.36), '#A8794E', 0, 0.36, 0], [ball(0.26), '#A8794E', 0, 0.9, 0], [ball(0.1), '#A8794E', -0.2, 1.12, 0], [ball(0.1), '#A8794E', 0.2, 1.12, 0], [ball(0.08), '#E9D8B4', 0, 0.86, 0.23]];
    case 'book': return [[box(0.7, 0.18, 0.5), '#3E7FB8', 0, 0.09, 0], [box(0.66, 0.14, 0.46), '#FFF7E6', 0.03, 0.09, 0], [box(0.6, 0.16, 0.45), '#C8463A', 0, 0.27, 0, 0, 0.3]];
    case 'camera': return [[box(0.7, 0.45, 0.35), '#2E2E2E', 0, 0.23, 0], [cyl(0.16, 0.22), '#8A8F94', 0, 0.25, 0.26, Math.PI / 2], [box(0.16, 0.08, 0.1), '#C8463A', -0.22, 0.5, 0]];
  }
}

export class Keepsakes3D {
  private group = new Group();
  private key = '';
  /** where each farmer's keepsake stands (for name tags) */
  spots: { who: string; x: number; y: number; recent: boolean }[] = [];
  private mats: { m: MeshStandardMaterial; base: Color }[][] = [];
  /** gift crates waiting by the porch (§17.3) */
  private crates = new Group();
  private crateKey = '';

  constructor(scene: Scene) {
    scene.add(this.group);
    // the porch plank
    const plank = new Mesh(box(PORCH.x1 - PORCH.x0 + 0.6, 0.25, 1.8), new MeshStandardMaterial({ color: '#B08355', roughness: 0.9 }));
    plank.position.set((PORCH.x0 + PORCH.x1) / 2, 0.12, PORCH.y);
    plank.receiveShadow = true;
    this.group.add(plank);
    scene.add(this.crates);
  }

  /** Rebuild when farmers or keepsakes change; update the "played today" glow. */
  sync(s: GameState, now: number) {
    const p = s.presence;
    if (!p) return;
    const ck = p.gifts.map(g => g.id).join(',');
    if (ck !== this.crateKey) this.buildCrates(s, ck);
    // a little wiggle so they get noticed
    this.crates.children.forEach((c, i) => { c.rotation.z = Math.sin(now / 180 + i * 2) * 0.06 * (Math.sin(now / 1400 + i) > 0.6 ? 1 : 0); });
    const who = [s.owner, ...s.members].filter(f => p.keepsakes[f]);
    const key = who.map(f => `${f}:${p.keepsakes[f]}`).join(',');
    if (key !== this.key) this.rebuild(s, who, key);
    this.spots.forEach((sp, i) => {
      const recent = now - (p.played[sp.who] ?? 0) < DAY_MS;
      if (recent === sp.recent) return;
      sp.recent = recent;
      for (const { m, base } of this.mats[i]) m.emissive.copy(base).multiplyScalar(recent ? 0.45 : 0);
    });
  }

  /** Is anything moving (so the world keeps redrawing)? */
  get animating() { return this.crates.children.length > 0; }

  private buildCrates(s: GameState, key: string) {
    this.crateKey = key;
    for (const c of this.crates.children.slice()) { this.crates.remove(c); c.traverse(o => { if ((o as Mesh).isMesh) { (o as Mesh).geometry.dispose(); ((o as Mesh).material as MeshStandardMaterial).dispose(); } }); }
    s.presence.gifts.slice(0, 8).forEach((g, i) => {
      const c = new Group();
      // stacked in a little row just in front of the porch, beside the door
      c.position.set(PORCH.door + 2 + (i % 4) * 1.2, 0, PORCH.y + 2.2 + Math.floor(i / 4) * 1.2);
      const tint = colourFor(g.to);
      if (g.flower) {
        c.add(at(new Mesh(cyl(0.18, 0.4, 0.24), new MeshStandardMaterial({ color: '#B5653A' })), 0, 0.2, 0));
        c.add(at(new Mesh(box(0.05, 0.5, 0.05), new MeshStandardMaterial({ color: '#4F8F35' })), 0, 0.65, 0));
        c.add(at(new Mesh(ball(0.16), new MeshStandardMaterial({ color: '#F7D354', emissive: new Color('#F7D354').multiplyScalar(0.2) })), 0, 0.95, 0));
      } else {
        c.add(at(new Mesh(box(0.9, 0.7, 0.9), new MeshStandardMaterial({ color: '#C99B62', roughness: 0.9 })), 0, 0.35, 0));
        c.add(at(new Mesh(box(0.95, 0.72, 0.16), new MeshStandardMaterial({ color: tint })), 0, 0.36, 0));
        c.add(at(new Mesh(box(0.16, 0.72, 0.95), new MeshStandardMaterial({ color: tint })), 0, 0.36, 0));
        c.add(at(new Mesh(new TorusGeometry(0.14, 0.05, 6, 12), new MeshStandardMaterial({ color: tint })), 0, 0.8, 0));
      }
      c.traverse(o => { (o as Mesh).castShadow = true; });
      this.crates.add(c);
    });
  }

  private rebuild(s: GameState, who: string[], key: string) {
    this.key = key;
    for (const c of this.group.children.slice(1)) { this.group.remove(c); c.traverse(o => { if ((o as Mesh).isMesh) { (o as Mesh).geometry.dispose(); ((o as Mesh).material as MeshStandardMaterial).dispose(); } }); }
    this.spots = []; this.mats = [];
    // slots along the porch, leaving the door clear
    const slots: number[] = [];
    for (let x = PORCH.x0 + 0.7; x <= PORCH.x1 - 0.5 && slots.length < 16; x += 1.5) if (Math.abs(x - PORCH.door) > 1.3) slots.push(x);
    who.forEach((f, i) => {
      const x = slots[i % slots.length], y = PORCH.y + (i >= slots.length ? 0.6 : 0);
      const g = new Group();
      g.position.set(x, 0.25, y);
      g.rotation.y = ((i * 37) % 60 - 30) * Math.PI / 180;
      const ring = new Mesh(new RingGeometry(0.5, 0.66, 20), new MeshStandardMaterial({ color: colourFor(f), roughness: 0.6 }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01;
      g.add(ring);
      const mats: { m: MeshStandardMaterial; base: Color }[] = [];
      for (const [geo, col, px, py, pz, rx = 0, ry = 0, rz = 0] of parts(s.presence.keepsakes[f])) {
        const base = new Color(col);
        const m = new MeshStandardMaterial({ color: base, roughness: 0.7 });
        const mesh = new Mesh(geo, m);
        mesh.position.set(px, py, pz); mesh.rotation.set(rx, ry, rz);
        mesh.castShadow = true;
        g.add(mesh);
        mats.push({ m, base: base.clone().lerp(new Color(colourFor(f)), 0.5) });
      }
      this.group.add(g);
      this.mats.push(mats);
      this.spots.push({ who: f, x, y, recent: false });
    });
  }
}
