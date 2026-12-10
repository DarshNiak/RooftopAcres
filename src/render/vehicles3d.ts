// Machines in 3D (§22.4): every model from models.ts becomes rounded meshes with
// spinning wheels, a tool that lowers into the soil, a harvester pipe that swings
// out to unload, working lamps and headlight pools at night.
import {
  AdditiveBlending, BufferGeometry, Color, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Object3D, PlaneGeometry, RingGeometry, Vector3, BoxGeometry,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MODELS, type Prim } from './models';
import { colored } from './props3d';
import { glowTexture } from './textures';
import type { Vehicle } from '../sim/state';

const GLASS = '#A9D3E6';
const bodyMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.08 });
const glassMat = new MeshStandardMaterial({ color: '#8EC3DD', roughness: 0.06, metalness: 0.3, transparent: true, opacity: 0.82 });
const tyreMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.02 });
const lampMat = new MeshStandardMaterial({ color: '#FFF4D6', emissive: '#FFE3A0', emissiveIntensity: 0.2, roughness: 0.3 });
const poolMat = new MeshBasicMaterial({ map: glowTexture(), color: '#FFE2A0', transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false });
const blobMat = new MeshBasicMaterial({ map: glowTexture(), color: '#000000', transparent: true, opacity: 0.32, depthWrite: false });

interface Template {
  body: BufferGeometry | null; glass: BufferGeometry | null; tool: BufferGeometry | null; toolGlass: BufferGeometry | null;
  pipe: { geo: BufferGeometry; pivot: Vector3 } | null;
  wheels: { geo: BufferGeometry; pos: Vector3; r: number; steer: boolean }[];
  length: number; width: number; motor: boolean;
}
const templates = new Map<string, Template>();

function boxGeo(p: Extract<Prim, { t: 'box' }>, ox = 0, oy = 0, oz = 0) {
  const r = Math.min(0.14, Math.min(p.l, p.w, p.h) * 0.3);
  const g = r > 0.02 ? new RoundedBoxGeometry(p.l, p.h, p.w, 2, r) : new BoxGeometry(p.l, p.h, p.w);
  g.translate(p.x - ox, p.z + p.h / 2 - oy, p.y - oz);
  return g;
}

function template(model: string): Template {
  const hit = templates.get(model);
  if (hit) return hit;
  const prims = MODELS[model] ?? MODELS.tr_small;
  const body: BufferGeometry[] = [], glass: BufferGeometry[] = [], tool: BufferGeometry[] = [], toolGlass: BufferGeometry[] = [];
  let pipe: Template['pipe'] = null;
  // wheels: tyres and rims sharing a centre become one spinning wheel
  const wheelMap = new Map<string, { parts: BufferGeometry[]; pos: Vector3; r: number; z: number }>();
  let minX = Infinity, maxX = -Infinity, maxW = 0;
  for (const p of prims) {
    if (p.t === 'cyl') {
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
        // tread blocks
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          const tb = new BoxGeometry(p.r * 0.22, p.r * 0.12, p.w * 0.96);
          tb.translate(0, p.r, 0); tb.rotateZ(a); tb.translate(0, 0, p.y);
          w.parts.push(colored(tb, '#26221F'));
        }
      }
      minX = Math.min(minX, p.x - p.r); maxX = Math.max(maxX, p.x + p.r);
      continue;
    }
    minX = Math.min(minX, p.x - p.l / 2); maxX = Math.max(maxX, p.x + p.l / 2); maxW = Math.max(maxW, p.w);
    if (p.pipe) {
      const pivot = new Vector3(p.x - p.l / 2, p.z + p.h / 2, p.y);
      pipe = { geo: colored(boxGeo(p, pivot.x, pivot.y, pivot.z), p.c), pivot };
      continue;
    }
    const isGlass = p.c === GLASS;
    const list = p.tool ? (isGlass ? toolGlass : tool) : (isGlass ? glass : body);
    list.push(isGlass ? boxGeo(p) : colored(boxGeo(p), p.c));
  }
  const merge = (l: BufferGeometry[], col: boolean) => l.length ? mergeGeometries(col ? l : l.map(g => { const n = g.index ? g.toNonIndexed() : g; if (n.attributes.uv) n.deleteAttribute('uv'); return n; })) : null;
  const t: Template = {
    body: merge(body, true), glass: merge(glass, false), tool: merge(tool, true), toolGlass: merge(toolGlass, false), pipe,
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
    if (t.motor) {
      const front = t.length / 2 - 0.2;
      const ly = model.startsWith('h_') ? 3.4 : model === 'npc_truck' ? 1.2 : 1.15, lz = model.startsWith('h_') ? 0.7 : 0.45;
      const lg = mergeGeometries([-1, 1].map(s => new BoxGeometry(0.12, 0.22, 0.32).translate(front, ly, s * lz)));
      const l = new Mesh(lg, lampMat.clone());
      this.body.add(l); this.lamps.push(l);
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
