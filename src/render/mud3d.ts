// Mud holes on the ground (sim/mud.ts): a dark, wet, shiny blob of churned soil with a few
// puddles and a rim of drier mud, so a careful driver sees it coming. Holes that only open
// after rain show (and fade) with the weather.
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, type Scene } from 'three';
import { activeMud, allMud, type MudPatch } from '../sim/mud';
import type { GameState } from '../sim/state';

/** A flat irregular blob (triangle fan) lying on the ground, radius r with a wobbly edge. */
function blob(r: number, seed: number, y: number, wob = 0.22, n = 28): BufferGeometry {
  const pos: number[] = [0, y, 0];
  let h = seed >>> 0;
  const rnd = () => { h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return (h & 0xffff) / 0xffff; };
  const k1 = rnd() * 6, k2 = rnd() * 6, a1 = 0.5 + rnd(), a2 = 0.5 + rnd();
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = r * (1 + wob * (Math.sin(a * 3 + k1) * a1 + Math.sin(a * 5 + k2) * a2) / 2);
    pos.push(Math.cos(a) * rr, y, Math.sin(a) * rr);
  }
  const idx: number[] = [];
  for (let i = 1; i <= n; i++) idx.push(0, i + 1, i);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const RIM = new MeshStandardMaterial({ color: '#6E5338', roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1 });
const MUD = new MeshStandardMaterial({ color: '#3F2C1C', roughness: 0.32, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -2 });
const WATER = new MeshStandardMaterial({ color: '#7D8A86', roughness: 0.06, metalness: 0.35, transparent: true, opacity: 0.82, polygonOffset: true, polygonOffsetFactor: -3 });

export class Mud3D {
  private group = new Group();
  private farm = '';
  private holes = new Map<MudPatch, Group>();
  private wetKey = '';

  constructor(scene: Scene) { scene.add(this.group); }

  sync(s: GameState) {
    if (s.farmId !== this.farm) {
      this.farm = s.farmId;
      for (const g of this.holes.values()) this.group.remove(g);
      this.holes.clear();
      for (const p of allMud(s.farmId)) {
        const g = new Group();
        g.position.set(p.x, 0, p.y);
        g.add(new Mesh(blob(p.r * 1.12, p.seed, 0.03, 0.18), RIM));
        g.add(new Mesh(blob(p.r * 0.95, p.seed + 1, 0.05, 0.14), MUD));
        // two or three puddles, off-centre
        let h = p.seed;
        for (let i = 0; i < 3; i++) {
          h = (h * 1103515245 + 12345) >>> 0;
          const a = (h % 628) / 100, d = p.r * (0.15 + ((h >>> 10) % 50) / 100);
          const pr = p.r * (0.18 + ((h >>> 16) % 20) / 100);
          const m = new Mesh(blob(pr, h, 0.07, 0.35, 18), WATER);
          m.position.set(Math.cos(a) * d, 0, Math.sin(a) * d);
          g.add(m);
        }
        g.receiveShadow = true;
        this.holes.set(p, g);
        this.group.add(g);
      }
      this.wetKey = '';
    }
    const live = new Set(activeMud(s));
    const key = [...live].length + ':' + s.clock.day;
    if (key === this.wetKey) return;
    this.wetKey = key;
    for (const [p, g] of this.holes) g.visible = live.has(p);
  }
}
