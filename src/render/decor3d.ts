// Yard decorations (M12) and the golden Valley Legend sign: small primitives at fixed spots (data/decor).
import {
  BoxGeometry, CanvasTexture, ConeGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, TorusGeometry,
  type BufferGeometry, type Scene,
} from 'three';
import { DECOR, LEGEND_SIGN } from '../data/decor';
import { legendDone } from '../sim/book';
import type { GameState } from '../sim/state';

const std = (c: string, emissive = '#000000', e = 0) => new MeshStandardMaterial({ color: c, roughness: 0.85, emissive, emissiveIntensity: e });
const add = (g: Group, geo: BufferGeometry, c: string, x: number, y: number, z: number, em = 0) => {
  const m = new Mesh(geo, std(c, em ? c : '#000000', em)); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m;
};
const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);
const cyl = (r: number, h: number, r2 = r) => new CylinderGeometry(r2, r, h, 12);
const ball = (r: number) => new SphereGeometry(r, 12, 8);

function build(id: string): Group {
  const g = new Group();
  switch (id) {
    case 'flowers':
      add(g, box(3, 0.3, 1.2), '#7A5233', 0, 0.15, 0);
      for (let i = 0; i < 7; i++) { const x = -1.2 + i * 0.4; add(g, cyl(0.03, 0.5), '#4E8E3A', x, 0.5, (i % 2) * 0.3 - 0.15); add(g, ball(0.17), ['#E85D75', '#F2B632', '#F4EDE1', '#B07AD8'][i % 4], x, 0.8, (i % 2) * 0.3 - 0.15); }
      break;
    case 'gnome':
      add(g, cyl(0.28, 0.6), '#3E7FB8', 0, 0.3, 0); add(g, ball(0.22), '#F0C9A0', 0, 0.72, 0);
      add(g, new ConeGeometry(0.25, 0.55, 10), '#C8463A', 0, 1.1, 0); add(g, cyl(0.2, 0.15, 0.3), '#F4EDE1', 0, 0.62, 0.08);
      break;
    case 'bench':
      add(g, box(2.2, 0.14, 0.6), '#B07A45', 0, 0.55, 0); add(g, box(2.2, 0.5, 0.1), '#B07A45', 0, 0.95, -0.28);
      for (const x of [-0.9, 0.9]) add(g, box(0.12, 0.55, 0.55), '#6B4329', x, 0.27, 0);
      break;
    case 'lanterns':
      for (const x of [-1.5, 1.5]) { add(g, cyl(0.07, 2.2), '#3E2F22', x, 1.1, 0); add(g, box(0.4, 0.5, 0.4), '#FFD98A', x, 2.4, 0, 0.9); add(g, new ConeGeometry(0.34, 0.3, 4), '#3E2F22', x, 2.8, 0); }
      break;
    case 'flag':
      add(g, cyl(0.07, 6), '#E9E2D2', 0, 3, 0); add(g, ball(0.12), '#F2C94C', 0, 6.1, 0); add(g, box(1.6, 0.9, 0.05), '#5BAA45', 0.85, 5.4, 0);
      add(g, box(0.4, 0.4, 0.06), '#FFF7E6', 0.5, 5.4, 0.01);
      break;
    case 'birdhouse':
      add(g, cyl(0.06, 2), '#6B4329', 0, 1, 0); add(g, box(0.6, 0.55, 0.6), '#D9A066', 0, 2.2, 0);
      add(g, new ConeGeometry(0.55, 0.4, 4), '#B55A3C', 0, 2.7, 0).rotation.y = Math.PI / 4; add(g, cyl(0.1, 0.05), '#2E2E2E', 0, 2.2, 0.31).rotation.x = Math.PI / 2;
      break;
    case 'scarecrow':
      add(g, cyl(0.06, 2.4), '#6B4329', 0, 1.2, 0); add(g, box(1.8, 0.1, 0.1), '#6B4329', 0, 1.8, 0);
      add(g, box(0.7, 0.9, 0.3), '#B07AD8', 0, 1.6, 0); add(g, ball(0.28), '#E9C98A', 0, 2.3, 0);
      add(g, cyl(0.5, 0.06), '#D9A21B', 0, 2.55, 0); add(g, cyl(0.28, 0.3, 0.2), '#D9A21B', 0, 2.7, 0);
      break;
    case 'hay':
      for (const [x, z, y] of [[-0.9, 0, 0.5], [0.9, 0, 0.5], [0, 0, 1.5], [-0.9, 1.4, 0.5]] as const) {
        const b = add(g, cyl(0.55, 1.0), '#E0C35A', x, y, z); b.rotation.z = Math.PI / 2;
      }
      break;
    case 'apple': {
      add(g, cyl(0.3, 2.2, 0.4), '#6B4329', 0, 1.1, 0); add(g, ball(2.0), '#5BAA45', 0, 3.6, 0); add(g, ball(1.3), '#6BBE50', 1.0, 4.4, 0.4);
      for (const [x, y, z] of [[1.4, 3.4, 1.2], [-1.2, 4.1, 1.0], [0.2, 4.8, -1.2], [-1.5, 3.0, -0.6], [1.7, 4.0, -0.5]] as const) add(g, ball(0.17), '#D8432F', x, y, z);
      break;
    }
    case 'fountain':
      add(g, cyl(2.6, 0.7), '#B8B4A8', 0, 0.35, 0); add(g, cyl(2.3, 0.1), '#7FC4E8', 0, 0.72, 0);
      add(g, cyl(0.4, 1.8, 0.3), '#B8B4A8', 0, 1.2, 0); add(g, cyl(1.0, 0.3, 0.7), '#B8B4A8', 0, 2.0, 0); add(g, cyl(0.9, 0.08), '#7FC4E8', 0, 2.2, 0);
      add(g, ball(0.3), '#CFEAF7', 0, 2.5, 0, 0.3);
      break;
    case 'statue':
      add(g, box(2.4, 0.9, 1.8), '#B8B4A8', 0, 0.45, 0);
      add(g, box(1.6, 0.6, 0.8), '#F2C94C', 0, 1.3, 0, 0.25); add(g, box(0.8, 0.6, 0.7), '#F2C94C', 0.3, 1.9, 0, 0.25);
      for (const x of [-0.5, 0.6]) { const w = add(g, new TorusGeometry(0.28, 0.1, 6, 12), '#D9A21B', x, 1.1, 0.5, 0.2); void w; }
      break;
  }
  return g;
}

function signTexture(names: string[]): CanvasTexture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const x = c.getContext('2d')!;
  const gr = x.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, '#FFE58A'); gr.addColorStop(1, '#D9A21B');
  x.fillStyle = gr; x.fillRect(0, 0, 512, 256);
  x.strokeStyle = '#8A6410'; x.lineWidth = 10; x.strokeRect(8, 8, 496, 240);
  x.fillStyle = '#5A3E0B'; x.textAlign = 'center'; x.font = 'bold 44px sans-serif';
  x.fillText('👑 Valley Legend', 256, 64);
  x.font = 'bold 34px sans-serif';
  const shown = names.slice(0, 6);
  shown.forEach((n, i) => x.fillText(n.slice(0, 18), 256, 118 + i * 38));
  const t = new CanvasTexture(c); t.anisotropy = 4; return t;
}

export class Decor3D {
  private group = new Group();
  private key = '';
  constructor(scene: Scene) { scene.add(this.group); }

  sync(s: GameState) {
    const legend = legendDone(s);
    const key = `${(s.decor ?? []).join(',')}|${legend ? s.members.join(',') + s.owner : ''}`;
    if (key === this.key) return;
    this.key = key;
    this.group.clear();
    for (const d of DECOR) {
      if (!s.decor?.includes(d.id)) continue;
      const m = build(d.id); m.position.set(d.x, 0, d.y); this.group.add(m);
    }
    if (legend) {
      const names = [...new Set([s.owner, ...s.members])];
      const sign = new Group();
      for (const x of [-2.2, 2.2]) { const p = new Mesh(cyl(0.15, 3.4), std('#6B4329')); p.position.set(x, 1.7, 0); sign.add(p); }
      const board = new Mesh(box(5.6, 2.8, 0.2), new MeshStandardMaterial({ map: signTexture(names), roughness: 0.4, metalness: 0.3 }));
      board.position.set(0, 3.5, 0); sign.add(board);
      sign.position.set(LEGEND_SIGN.x, 0, LEGEND_SIGN.y);
      this.group.add(sign);
    }
  }
}
