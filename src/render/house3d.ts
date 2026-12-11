// The farmhouse grows (M12): each bought tier adds something you can see from the yard.
// Farmhouse: roofed porch + flower boxes. Big House: an east wing. Manor: a round tower with a weathervane.
import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, type BufferGeometry, type Scene } from 'three';
import type { GameState } from '../sim/state';

// the house in data/scenery: x 560..578, y 650..662, walls 4 high, roof 3.5
const H = { x0: 560, x1: 578, y0: 650, y1: 662, wall: 4, wallCol: '#E9D8B4', roofCol: '#B55A3C' };
const mat = (c: string) => new MeshStandardMaterial({ color: c, roughness: 0.85 });
const mesh = (g: BufferGeometry, c: string, x: number, y: number, z: number) => { const m = new Mesh(g, mat(c)); m.position.set(x, y, z); m.castShadow = true; return m; };

export class House3D {
  private group = new Group();
  private tier = -1;
  constructor(scene: Scene) { scene.add(this.group); }

  sync(s: GameState) {
    const t = s.house ?? 0;
    if (t === this.tier) return;
    this.tier = t;
    this.group.clear();
    if (t >= 1) this.porch();
    if (t >= 2) this.wing();
    if (t >= 3) this.tower();
  }

  private porch() {
    const g = this.group, y = 663.6, x0 = 561.2, x1 = 576.8;
    for (const x of [x0, (x0 + x1) / 2 - 4, (x0 + x1) / 2 + 4, x1]) g.add(mesh(new CylinderGeometry(0.14, 0.14, 3, 8), '#F3E6C8', x, 1.5, y + 0.8));
    const roof = mesh(new BoxGeometry(x1 - x0 + 1.4, 0.2, 2.6), H.roofCol, (x0 + x1) / 2, 3.05, y + 0.1);
    roof.rotation.x = -0.12; g.add(roof);
    for (const wx of [563, 566, 572, 575]) {
      g.add(mesh(new BoxGeometry(1.3, 0.3, 0.35), '#8A5A33', wx, 1.5, H.y1 + 0.3));
      for (let i = 0; i < 3; i++) g.add(mesh(new SphereGeometry(0.16, 8, 6), ['#E85D75', '#F2B632', '#F4EDE1'][i], wx - 0.4 + i * 0.4, 1.78, H.y1 + 0.3));
    }
    g.add(mesh(new BoxGeometry(0.8, 2.4, 0.8), '#8E5B45', H.x0 + (H.x1 - H.x0) * 0.25, H.wall + 3.2, H.y0 + (H.y1 - H.y0) * 0.55));
  }

  private wing() {
    const g = this.group, x0 = H.x1, x1 = H.x1 + 9, y0 = H.y0 + 1.5, y1 = H.y1;
    g.add(mesh(new BoxGeometry(x1 - x0, H.wall, y1 - y0), H.wallCol, (x0 + x1) / 2, H.wall / 2, (y0 + y1) / 2));
    g.add(mesh(new BoxGeometry(x1 - x0 + 0.2, 0.5, y1 - y0 + 0.2), '#A89870', (x0 + x1) / 2, 0.25, (y0 + y1) / 2));
    // gable roof running north–south
    const w = x1 - x0 + 1.2, r = (w / 2) * Math.SQRT2;
    const hip = new Group();
    const cone = mesh(new ConeGeometry(r, 3, 4), H.roofCol, 0, 0, 0);
    cone.rotation.y = Math.PI / 4; hip.add(cone);
    hip.position.set((x0 + x1) / 2, H.wall + 1.5, (y0 + y1) / 2);
    hip.scale.set(1, 1, (y1 - y0 + 1.2) / w); g.add(hip);
    for (const wx of [x0 + 2.4, x0 + 6.4]) g.add(mesh(new BoxGeometry(1.2, 1.1, 0.12), '#A9D3E6', wx, 2.3, y1 + 0.05));
    g.add(mesh(new BoxGeometry(0.12, 1.1, 1.2), '#A9D3E6', x1 + 0.05, 2.3, (y0 + y1) / 2));
  }

  private tower() {
    const g = this.group, cx = H.x0 - 1.5, cz = H.y1 - 2.5;
    g.add(mesh(new CylinderGeometry(2.6, 2.8, 9, 16), H.wallCol, cx, 4.5, cz));
    g.add(mesh(new CylinderGeometry(2.9, 2.9, 0.4, 16), '#A89870', cx, 0.2, cz));
    g.add(mesh(new ConeGeometry(3.4, 4.5, 16), '#6E3F7A', cx, 9 + 2.25, cz));
    for (const [a, h] of [[0.3, 6.5], [-0.9, 3], [1.6, 6.5], [2.6, 3]] as const) g.add(mesh(new BoxGeometry(0.9, 1.2, 0.2), '#A9D3E6', cx + Math.sin(a) * 2.65, h, cz + Math.cos(a) * 2.65));
    g.add(mesh(new CylinderGeometry(0.05, 0.05, 1.8, 6), '#D9A21B', cx, 9 + 5.4, cz));
    const fin = mesh(new BoxGeometry(1.2, 0.5, 0.06), '#F2C94C', cx + 0.4, 9 + 6.0, cz);
    g.add(fin);
  }
}
