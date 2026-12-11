// Processing plants (§12, M10): a small factory on its pad for each plant you have built, in its own colours.
// A chimney puffs smoke while a batch is running. Purely visual.
import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, type BufferGeometry, type Scene } from 'three';
import { PLANTS, PLANT_IDS, PLANT_SPOTS, type PlantId } from '../data/production';
import { plantOf } from '../sim/production';
import type { GameState } from '../sim/state';

const mat = new Map<string, MeshStandardMaterial>();
const M = (c: string, o = 1) => { const k = c + o; let m = mat.get(k); if (!m) { m = new MeshStandardMaterial({ color: c, roughness: 0.85, transparent: o < 1, opacity: o }); mat.set(k, m); } return m; };
const part = (g: BufferGeometry, c: string, x: number, y: number, z: number) => {
  const m = new Mesh(g, M(c)); m.position.set(x, y, z); m.castShadow = true; return m;
};
const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);

function factory(id: PlantId, level: number): Group {
  const d = PLANTS[id], g = new Group();
  g.add(part(box(30, 0.5, 28), '#B9B2A2', 0, 0.25, 0));                        // pad
  g.add(part(box(20, 8, 16), d.wall, -2, 4.5, 0));                              // hall
  const roof = part(new ConeGeometry(12, 4, 4), d.roof, -2, 11.5, 0); roof.rotation.y = Math.PI / 4; roof.scale.z = 0.8; g.add(roof);
  g.add(part(box(3.4, 5, 0.3), '#3E2F22', -2, 3, 8.1));                         // door
  g.add(part(new CylinderGeometry(1.1, 1.3, 11, 10), '#8A8378', 6, 6, -5));     // chimney
  g.add(part(new CylinderGeometry(2.6, 2.6, 9, 12), '#D8D4C8', 10, 5, 6));      // silo tank
  g.add(part(new SphereGeometry(2.6, 12, 8), '#C5C0B2', 10, 9.5, 6));
  if (level >= 2) g.add(part(box(7, 5, 8), d.wall, 9, 3, -4));                  // extension
  return g;
}

export class Plants3D {
  private group = new Group();
  private key = '';
  private smoke: { m: Mesh; x: number; z: number; ph: number }[] = [];
  private running = new Set<number>();
  constructor(scene: Scene) { scene.add(this.group); }

  sync(s: GameState) {
    const key = PLANT_IDS.map(id => { const p = plantOf(s, id); return p ? p.level : 0; }).join('');
    this.running = new Set(PLANT_IDS.flatMap((id, i) => (plantOf(s, id)?.cycle ? [i] : [])));
    if (key === this.key) return;
    this.key = key;
    for (const c of this.group.children.slice()) this.group.remove(c);
    this.smoke = [];
    PLANT_IDS.forEach((id, i) => {
      const p = plantOf(s, id);
      if (!p) return;
      const r = PLANT_SPOTS[PLANTS[id].spot];
      const f = factory(id, p.level);
      f.position.set(r.x + r.w / 2, 0, r.y + r.h / 2);
      f.scale.setScalar(Math.min(r.w / 30, r.h / 28));
      this.group.add(f);
      for (let k = 0; k < 3; k++) {
        const m = new Mesh(new SphereGeometry(1.4, 8, 6), M('#E8E4DC', 0.7));
        m.visible = false; this.group.add(m);
        this.smoke.push({ m, x: f.position.x + 6 * f.scale.x, z: f.position.z - 5 * f.scale.z, ph: k / 3 + i });
      }
    });
    this.smokeOwner = PLANT_IDS.flatMap((id, i) => (plantOf(s, id) ? [i] : []));
  }
  private smokeOwner: number[] = [];

  get animating() { return this.running.size > 0; }

  update(now: number) {
    const t = now / 1000;
    this.smoke.forEach((sm, n) => {
      const on = this.running.has(this.smokeOwner[Math.floor(n / 3)]);
      sm.m.visible = on;
      if (!on) return;
      const u = (t * 0.35 + sm.ph) % 1;
      sm.m.position.set(sm.x + u * 3, 12 + u * 9, sm.z);
      sm.m.scale.setScalar(0.6 + u * 1.6);
      (sm.m.material as MeshStandardMaterial).opacity = 0.7 * (1 - u);
    });
  }
}
