// Machines in 3D (§22.4): every model from models.ts becomes rounded meshes with
// spinning wheels, a tool that lowers into the soil, a harvester pipe that swings
// out to unload, working lamps and headlight pools at night.
import {
  AdditiveBlending, BufferGeometry, Color, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Object3D, PlaneGeometry, RingGeometry, Vector3, BoxGeometry,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { modelOf, type Box, type Cyl } from './models';
import { colored } from './props3d';
import { glowTexture } from './textures';
import type { Vehicle } from '../sim/state';

const GLASS = '#A9D3E6';
const bodyMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.12 });
const glassMat = new MeshStandardMaterial({ color: '#8EC3DD', roughness: 0.06, metalness: 0.3, transparent: true, opacity: 0.82 });
const tyreMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.02 });
const lampMat = new MeshStandardMaterial({ color: '#FFF4D6', emissive: '#FFE3A0', emissiveIntensity: 0.2, roughness: 0.3 });
const beaconMat = new MeshStandardMaterial({ color: '#F29A2E', emissive: '#FF8A1E', emissiveIntensity: 0.15, roughness: 0.35 });
const poolMat = new MeshBasicMaterial({ map: glowTexture(), color: '#FFE2A0', transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false });
const blobMat = new MeshBasicMaterial({ map: glowTexture(), color: '#000000', transparent: true, opacity: 0.32, depthWrite: false });

interface Template {
  body: BufferGeometry | null; glass: BufferGeometry | null; tool: BufferGeometry | null; toolGlass: BufferGeometry | null;
  lamps: BufferGeometry | null; beacons: BufferGeometry | null;
  reel: { geo: BufferGeometry; pivot: Vector3 } | null;
  pipe: { geo: BufferGeometry; pivot: Vector3 } | null;
  wheels: { geo: BufferGeometry; pos: Vector3; r: number; steer: boolean }[];
  length: number; width: number; motor: boolean;
}
const templates = new Map<string, Template>();

/** Box in model space (x forward, z up) → three space (x forward, y up, z lateral), tilted if asked. */
function boxGeo(p: Box, ox = 0, oy = 0, oz = 0) {
  const small = Math.min(p.l, p.w, p.h);
  // only bigger panels get rounded edges: small detail parts stay cheap 12-triangle boxes
  const g = small >= 0.15 ? new RoundedBoxGeometry(p.l, p.h, p.w, 2, Math.min(0.12, small * 0.3)) : new BoxGeometry(p.l, p.h, p.w);
  if (p.a) g.rotateZ(p.a);
  if (p.yw) g.rotateY(p.yw);
  g.translate(p.x - ox, p.z + p.h / 2 - oy, p.y - oz);
  return g;
}
function cylGeo(p: Cyl, ox = 0, oy = 0, oz = 0) {
  const g = new CylinderGeometry(p.r, p.r, p.w, p.seg ?? 12);
  if ((p.axis ?? 'y') === 'y') g.rotateX(Math.PI / 2); else if (p.axis === 'x') g.rotateZ(Math.PI / 2);
  g.translate(p.x - ox, p.z - oy, p.y - oz);
  return g;
}
/** Vertex colour with a soft top-to-bottom falloff: reads as ambient occlusion for free. */
function paint(g: BufferGeometry, hex: string, lo: number, hi: number) {
  const ng = colored(g, hex);
  const pos = ng.attributes.position, col = ng.attributes.color;
  const span = Math.max(0.3, hi - lo);
  for (let i = 0; i < pos.count; i++) {
    const f = 0.72 + 0.28 * Math.min(1, Math.max(0, (pos.getY(i) - lo) / span));
    col.setXYZ(i, col.getX(i) * f, col.getY(i) * f, col.getZ(i) * f);
  }
  return ng;
}

function template(model: string): Template {
  const hit = templates.get(model);
  if (hit) return hit;
  const prims = modelOf(model);
  const body: BufferGeometry[] = [], glass: BufferGeometry[] = [], tool: BufferGeometry[] = [], toolGlass: BufferGeometry[] = [];
  const lamps: BufferGeometry[] = [], beacons: BufferGeometry[] = [], reel: BufferGeometry[] = [];
  let pipe: Template['pipe'] = null, reelPivot: Vector3 | null = null;
  // the reel spins around its axle (the first reel part)
  const axle = prims.find(p => p.reel && p.t === 'cyl') as Cyl | undefined;
  if (axle) reelPivot = new Vector3(axle.x, axle.z, axle.y);
  // wheels: tyres and rims sharing a centre become one spinning wheel
  const wheelMap = new Map<string, { parts: BufferGeometry[]; pos: Vector3; r: number; z: number }>();
  let minX = Infinity, maxX = -Infinity, maxW = 0, top = 0;
  for (const p of prims) top = Math.max(top, p.t === 'box' ? p.z + p.h : p.z + p.r);
  for (const p of prims) {
    if (p.t === 'cyl' && !p.fixed) {
      const key = `${p.x.toFixed(2)}|${p.z.toFixed(2)}|${Math.sign(p.y)}`;
      let w = wheelMap.get(key);
      if (!w) { w = { parts: [], pos: new Vector3(p.x, p.z, Math.sign(p.y) * 0.0001), r: 0, z: p.y }; wheelMap.set(key, w); }
      const isTyre = p.r >= w.r;
      const g = new CylinderGeometry(p.r, p.r, p.w, isTyre ? 20 : 14);
      g.rotateX(Math.PI / 2);
      g.translate(0, 0, p.y);
      w.parts.push(colored(g, p.c));
      if (isTyre) {
        w.r = p.r; w.z = p.y;
        // chevron tread lugs
        const n = p.r > 0.6 ? 16 : 12;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          for (const side of [-1, 1]) {
            const tb = new BoxGeometry(p.r * 0.16, p.r * 0.1, p.w * 0.5);
            tb.rotateY(side * 0.45);
            tb.translate(0, p.r + p.r * 0.02, side * p.w * 0.24);
            tb.rotateZ(a + side * 0.06); tb.translate(0, 0, p.y);
            w.parts.push(colored(tb, '#211E1B'));
          }
        }
      }
      minX = Math.min(minX, p.x - p.r); maxX = Math.max(maxX, p.x + p.r);
      continue;
    }
    if (p.t === 'box') { minX = Math.min(minX, p.x - p.l / 2); maxX = Math.max(maxX, p.x + p.l / 2); maxW = Math.max(maxW, p.w); }
    if (p.t === 'box' && p.pipe) {
      const pivot = new Vector3(p.x - p.l / 2, p.z + p.h / 2, p.y);
      pipe = { geo: paint(boxGeo(p, pivot.x, pivot.y, pivot.z), p.c, -pivot.y, top - pivot.y), pivot };
      continue;
    }
    if (p.reel && reelPivot) {
      const g = p.t === 'box' ? boxGeo(p, reelPivot.x, reelPivot.y, reelPivot.z) : cylGeo(p, reelPivot.x, reelPivot.y, reelPivot.z);
      reel.push(colored(g, p.c));
      continue;
    }
    const g = p.t === 'box' ? boxGeo(p) : cylGeo(p);
    if (p.lamp) { lamps.push(stripUv(g)); continue; }
    if (p.beacon) { beacons.push(stripUv(g)); continue; }
    const isGlass = p.c === GLASS;
    const list = p.tool ? (isGlass ? toolGlass : tool) : (isGlass ? glass : body);
    list.push(isGlass ? stripUv(g) : paint(g, p.c, 0, top));
  }
  const merge = (l: BufferGeometry[]) => l.length ? mergeGeometries(l) : null;
  const t: Template = {
    body: merge(body), glass: merge(glass), tool: merge(tool), toolGlass: merge(toolGlass), lamps: merge(lamps), beacons: merge(beacons),
    reel: reel.length && reelPivot ? { geo: mergeGeometries(reel), pivot: reelPivot } : null,
    pipe,
    wheels: [...wheelMap.values()].map(w => {
      // centre each wheel on its own hub so it can spin and (front wheels) steer
      const g = mergeGeometries(w.parts);
      g.translate(0, 0, -w.z);
      const xs = [...wheelMap.values()].map(o => o.pos.x);
      const axles = new Set(xs.map(x => x.toFixed(2))).size;
      // tractors / trucks steer at the front, combines at the back
      const steer = axles > 1 && /^(t_|h_|npc_truck)/.test(model) && (model.startsWith('h_') ? w.pos.x === Math.min(...xs) : w.pos.x === Math.max(...xs));
      return { geo: g, pos: new Vector3(w.pos.x, w.pos.y, w.z), r: w.r, steer };
    }),
    length: maxX - minX, width: maxW, motor: /^(t_|h_|npc_truck)/.test(model),
  };
  templates.set(model, t);
  return t;
}
/** Plain geometry for single-colour materials: same attributes everywhere so they merge. */
function stripUv(g: BufferGeometry) {
  const n = g.index ? g.toNonIndexed() : g;
  if (n.attributes.uv) n.deleteAttribute('uv');
  return n;
}

export class VehicleObj {
  readonly root = new Group();
  private wheels: { o: Object3D; r: number }[] = [];
  private steerers: Object3D[] = [];
  /** body rock (§1a.2): pitch on accelerating / braking, roll in turns */
  private body = new Group();
  private pitch = 0; private roll = 0; private steerShown = 0;
  private lastSpd = 0; private acc = 0; private lastYaw: number | null = null; private yawRate = 0;
  private tool: Group | null = null;
  readonly pipe: Group | null = null;
  private pipeTip = new Object3D();
  private reel: Group | null = null;
  private beacon: Mesh | null = null;
  private pool: Mesh | null = null;
  private lamps: Mesh[] = [];
  private toolY = 0;
  private pipeOpen = 0;
  private last: { x: number; y: number } | null = null;
  readonly t: Template;

  constructor(readonly model: string) {
    const t = this.t = template(model);
    const add = (g: BufferGeometry | null, m: MeshStandardMaterial, parent: Object3D = this.root) => {
      if (!g) return;
      const mesh = new Mesh(g, m); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh);
    };
    this.root.add(this.body);
    this.body.rotation.order = 'YXZ';
    add(t.body, bodyMat, this.body); add(t.glass, glassMat, this.body);
    if (t.tool || t.toolGlass) { this.tool = new Group(); this.root.add(this.tool); add(t.tool, bodyMat, this.tool); add(t.toolGlass, glassMat, this.tool); }
    for (const w of t.wheels) {
      const piv = new Group(); piv.position.copy(w.pos);
      const m = new Mesh(w.geo, tyreMat); m.castShadow = true; piv.add(m);
      this.root.add(piv); this.wheels.push({ o: m, r: w.r });
      if (w.steer) this.steerers.push(piv);
    }
    if (t.pipe) {
      const g = new Group(); g.position.copy(t.pipe.pivot);
      const m = new Mesh(t.pipe.geo, bodyMat); m.castShadow = true; g.add(m);
      this.pipeTip.position.set(Math.abs((t.pipe.geo.boundingBox ?? (t.pipe.geo.computeBoundingBox(), t.pipe.geo.boundingBox!)).max.x), 0, 0);
      g.add(this.pipeTip);
      this.body.add(g);
      (this as { pipe: Group | null }).pipe = g;
    }
    // soft contact shadow so machines sit on the ground even far from the sun's shadow box
    const blob = new Mesh(new PlaneGeometry(t.length * 1.15, t.width * 1.5 + 0.8), blobMat);
    blob.rotation.x = -Math.PI / 2; blob.position.y = 0.05; blob.renderOrder = 1;
    this.root.add(blob);
    if (t.reel) {
      const g = new Group(); g.position.copy(t.reel.pivot);
      const m = new Mesh(t.reel.geo, bodyMat); m.castShadow = true; g.add(m);
      (this.tool ?? this.root).add(g); this.reel = g;
    }
    if (t.beacons) { this.beacon = new Mesh(t.beacons, beaconMat.clone()); this.body.add(this.beacon); }
    if (t.lamps) {
      const l = new Mesh(t.lamps, lampMat.clone());
      this.body.add(l); this.lamps.push(l);
    }
    if (t.motor) {
      const front = t.length / 2 - 0.2;
      const ly = model.startsWith('h_') ? 3.4 : model === 'npc_truck' ? 1.2 : 1.15, lz = model.startsWith('h_') ? 0.7 : 0.45;
      if (!t.lamps) {
        const lg = mergeGeometries([-1, 1].map(s => new BoxGeometry(0.12, 0.22, 0.32).translate(front, ly, s * lz)));
        const l = new Mesh(lg, lampMat.clone());
        this.body.add(l); this.lamps.push(l);
      }
      const pool = new Mesh(new PlaneGeometry(11, 8), poolMat);
      pool.rotation.x = -Math.PI / 2; pool.position.set(front + 5.2, 0.12, 0); pool.renderOrder = 2;
      this.root.add(pool); this.pool = pool;
    }
  }

  /** Place for this frame. */
  update(v: Vehicle, pos: { x: number; y: number }, dir: { x: number; y: number }, dt: number, night: number, silo: { x: number; y: number }) {
    this.root.position.set(pos.x, 0, pos.y);
    this.root.rotation.y = Math.atan2(-dir.y, dir.x);
    // wheels roll with distance travelled
    if (this.last) {
      const d = Math.hypot(pos.x - this.last.x, pos.y - this.last.y);
      const sgn = (pos.x - this.last.x) * dir.x + (pos.y - this.last.y) * dir.y >= 0 ? 1 : -1;
      if (d < 20) for (const w of this.wheels) w.o.rotation.z -= sgn * d / Math.max(0.2, w.r);
    }
    // body rock + steering wheels from how the machine actually moves
    if (this.last && dt > 0.001) {
      const dx = pos.x - this.last.x, dy = pos.y - this.last.y;
      const spd = (dx * dir.x + dy * dir.y) / dt;
      if (Math.abs(spd) < 40) {
        this.acc += ((spd - this.lastSpd) / dt - this.acc) * Math.min(1, dt * 6);
        this.lastSpd = spd;
      }
      const yaw = Math.atan2(-dir.y, dir.x);
      if (this.lastYaw !== null) {
        let dy2 = yaw - this.lastYaw;
        if (dy2 > Math.PI) dy2 -= Math.PI * 2; else if (dy2 < -Math.PI) dy2 += Math.PI * 2;
        this.yawRate += (dy2 / dt - this.yawRate) * Math.min(1, dt * 8);
      }
      this.lastYaw = yaw;
    }
    this.last = { x: pos.x, y: pos.y };
    const cl = (x: number, m: number) => Math.max(-m, Math.min(m, x));
    const k = Math.min(1, dt * 7);
    this.pitch += (cl(this.acc * 0.014, 0.05) - this.pitch) * k;
    this.roll += (cl(this.lastSpd * this.yawRate * 0.012, 0.045) - this.roll) * k;
    const rough = v.mode === 'working' ? Math.sin(performance.now() * 0.023 + this.root.id) * 0.006 * Math.min(1, Math.abs(this.lastSpd) / 3) : 0;
    this.body.rotation.z = this.pitch + rough;
    this.body.rotation.x = this.roll;
    // steering: the driver's wheel when hand driving, otherwise from the turn rate
    const wb = this.t.length * 0.55;
    const est = Math.abs(this.lastSpd) > 0.4 ? Math.atan(wb * this.yawRate / this.lastSpd) : this.steerShown;
    const want = v.drive ? (v.steerA ?? 0) * -0.6 : cl(est, 0.6);
    this.steerShown += (want - this.steerShown) * Math.min(1, dt * 10);
    for (const p of this.steerers) p.rotation.y = this.model.startsWith('h_') ? -this.steerShown : this.steerShown;
    // tools sink into the soil when lowered
    const target = v.lowered ? -0.32 : 0;
    this.toolY += (target - this.toolY) * Math.min(1, dt * 5);
    if (this.tool) this.tool.position.y = this.toolY;
    // harvester pipe swings out toward the silo while unloading
    if (this.pipe) {
      const open = v.mode === 'unloading' ? 1 : 0;
      this.pipeOpen += (open - this.pipeOpen) * Math.min(1, dt * 2.5);
      const lx = -dir.y, ly = dir.x;
      const side = (silo.x - pos.x) * lx + (silo.y - pos.y) * ly >= 0 ? 1 : -1;
      this.pipe.rotation.y = -side * this.pipeOpen * Math.PI * 0.45;
      this.pipe.position.z = this.t.pipe!.pivot.z * (side > 0 || this.pipeOpen < 0.05 ? 1 : -1);
    }
    // header reel turns while the header is down and working
    if (this.reel && (v.lowered || v.mode === 'working')) this.reel.rotation.z -= dt * 3.2;
    // amber beacon flashes while the machine works or is hand-driven
    if (this.beacon) {
      const live = v.mode === 'working' || !!v.drive;
      const m = this.beacon.material as MeshStandardMaterial;
      m.emissiveIntensity = live ? (Math.sin(performance.now() * 0.012) > 0.2 ? 2.4 : 0.25) : 0.15;
    }
    // lamps and headlight pool
    const on = v.mode !== 'parked' ? night : night * 0.0;
    for (const l of this.lamps) (l.material as MeshStandardMaterial).emissiveIntensity = 0.2 + on * 3;
    if (this.pool) { this.pool.visible = on > 0.05; poolMat.opacity = 0.5; }
  }

  /** World position of the harvester pipe tip. */
  pipeTipWorld(out: Vector3): Vector3 | null {
    if (!this.pipe) return null;
    this.root.updateMatrixWorld();
    return this.pipeTip.getWorldPosition(out);
  }
}

/** Dashed ring under the selected vehicle. */
export function selectionRing(): Mesh {
  const m = new Mesh(new RingGeometry(3.3, 3.8, 40), new MeshBasicMaterial({ color: new Color('#FFF7E6'), transparent: true, opacity: 0.9, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.15; m.renderOrder = 3;
  return m;
}
