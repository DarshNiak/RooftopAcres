// Machines in 3D (§22.4): every model from models.ts becomes rounded meshes with
// spinning wheels, a tool that lowers into the soil, a harvester pipe that swings
// out to unload, working lamps and headlight pools at night.
import {
  Sprite, SpriteMaterial,
  AdditiveBlending, BufferGeometry, Color, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Object3D, PlaneGeometry, RingGeometry, Vector3, BoxGeometry, ExtrudeGeometry, LatheGeometry, Shape, Vector2,
} from 'three';
import type { Tyre } from './tracks3d';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { modelOf, partsOf, seatOf, trailerBed, type Box, type Cyl, type Ext, type Seat } from './models';
import { Farmer3D } from '../walk/farmer3d';
import type { Crew } from './crew';
import { GOODS } from '../data/goods';
import { MACHINES } from '../data/machines';
import { colored } from './props3d';
import { glowTexture } from './textures';
import { relief } from './relief';
import type { Vehicle } from '../sim/state';

const GLASS = '#A9D3E6';
// glossy factory paint, satin black plastics and frames, tinted glass that reflects the sky, matte rubber
const bodyMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.18 });
const matteMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.08 });
const glassMat = new MeshStandardMaterial({ color: '#3C4B4E', roughness: 0.04, metalness: 0.55, transparent: true, opacity: 0.42 });
const tyreMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.0 });
const lampMat = new MeshStandardMaterial({ color: '#FFF4D6', emissive: '#FFE3A0', emissiveIntensity: 0.2, roughness: 0.3 });
const beaconMat = new MeshStandardMaterial({ color: '#F29A2E', emissive: '#FF8A1E', emissiveIntensity: 0.15, roughness: 0.35 });
const poolMat = new MeshBasicMaterial({ map: glowTexture(), color: '#FFE2A0', transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false });
/** lamp halos at night (the soft glow round a lit lamp); off on the lightest quality steps */
const haloMat = new SpriteMaterial({ map: glowTexture(), color: '#FFDFA0', transparent: true, opacity: 0.85, blending: AdditiveBlending, depthWrite: false, fog: false });
export const HALOS = { on: true };
const blobMat = new MeshBasicMaterial({ map: glowTexture(), color: '#000000', transparent: true, opacity: 0.32, depthWrite: false });

/** Tyre spring (ω ≈ 13 rad/s, about 2 Hz) with light damping (ζ ≈ 0.18): big air-filled tyres give a quick,
 *  soft, slightly springy bounce that dies out in under a second. */
const K = 170, C = 4.7;
/** The pickup's springs (rad²/s², 1/s): the body on coil springs in front and leaf springs at the back bobs at about
 *  1.35 Hz with a damping ratio near 0.3 — a car's float — and a little stiffer in pitch and roll (the anti-roll bar).
 *  Its road tyres drop into ruts a tractor's big tyres bridge: the ground feels this much rougher to it. */
const SPRING = { heave: 72, pitch: 80, roll: 95, damp: 6.2 }, PK_ROUGH = 2.4;
/** Rear (two leaf packs) and front (two coils) spring rates (N/m): a load in the tub sinks the back, lifts the nose a hair. */
const LEAF = 110000, COIL = 90000;
/** Roughness (m of relief) by what the tyres are on. */
export const ROUGH = { road: 0.002, grass: 0.014, soil: 0.02, loose: 0.035 } as const;

interface Template {
  body: BufferGeometry | null; matte: BufferGeometry | null; fine: BufferGeometry | null; glass: BufferGeometry | null; tool: BufferGeometry | null; toolGlass: BufferGeometry | null;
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
/** Extruded side profile → three space (the profile's x/z become three x/y, extruded along the lateral axis). */
function extGeo(p: Ext, ox = 0, oy = 0, oz = 0) {
  const sh = new Shape(p.pts.map(([x, z]) => new Vector2(x, z)));
  const b = Math.min(p.bevel ?? 0.03, p.w * 0.3), depth = Math.max(0.001, p.w - 2 * b);
  const g = new ExtrudeGeometry(sh, { depth, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: 1 });
  g.clearGroups();
  g.translate(-ox, -oy, p.y - depth / 2 - oz);
  return g;
}
/** A tyre with rounded shoulders (lathe profile), the centre left open for the rim. */
function tyreGeo(r: number, w: number) {
  const h = w / 2, ri = r * 0.6;
  const prof = [[ri, h], [r * 0.86, h], [r * 0.96, h * 0.8], [r, h * 0.45], [r, -h * 0.45], [r * 0.96, -h * 0.8], [r * 0.86, -h], [ri, -h], [ri, h]].reverse()
    .map(([x, y]) => new Vector2(x, y));
  const g = new LatheGeometry(prof, r > 0.6 ? 28 : 22);
  g.rotateX(Math.PI / 2);
  return g;
}
const lum = (hex: string) => { const n = parseInt(hex.slice(1), 16); return (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255; };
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
  const body: BufferGeometry[] = [], matte: BufferGeometry[] = [], glass: BufferGeometry[] = [], tool: BufferGeometry[] = [], toolGlass: BufferGeometry[] = [], fineParts: BufferGeometry[] = [];
  const lamps: BufferGeometry[] = [], beacons: BufferGeometry[] = [], reel: BufferGeometry[] = [];
  let pipe: Template['pipe'] = null, reelPivot: Vector3 | null = null;
  // the reel spins around its axle (the first reel part)
  const axle = prims.find(p => p.reel && p.t === 'cyl') as Cyl | undefined;
  if (axle) reelPivot = new Vector3(axle.x, axle.z, axle.y);
  // wheels: tyres and rims sharing a centre become one spinning wheel
  const wheelMap = new Map<string, { parts: BufferGeometry[]; pos: Vector3; r: number; z: number }>();
  let minX = Infinity, maxX = -Infinity, maxW = 0, top = 0;
  for (const p of prims) top = Math.max(top, p.t === 'box' ? p.z + p.h : p.t === 'ext' ? Math.max(...p.pts.map(q => q[1])) : p.z + p.r);
  for (const p of prims) {
    if (p.t === 'cyl' && !p.fixed) {
      const key = `${p.x.toFixed(2)}|${p.z.toFixed(2)}|${Math.sign(p.y)}`;
      let w = wheelMap.get(key);
      if (!w) { w = { parts: [], pos: new Vector3(p.x, p.z, Math.sign(p.y) * 0.0001), r: 0, z: p.y }; wheelMap.set(key, w); }
      const isTyre = p.r >= w.r;
      const g = isTyre ? tyreGeo(p.r, p.w) : new CylinderGeometry(p.r, p.r, p.w, 18);
      if (!isTyre) g.rotateX(Math.PI / 2);
      g.translate(0, 0, p.y);
      w.parts.push(colored(g, p.c));
      if (isTyre) {
        w.r = p.r; w.z = p.y;
        // deep chevron tread lugs, staggered left and right like a real traction tyre
        const n = p.r > 0.6 ? 22 : 16;
        for (let i = 0; i < n; i++) {
          for (const side of [-1, 1]) {
            const a = ((i + (side > 0 ? 0.5 : 0)) / n) * Math.PI * 2;
            const tb = new BoxGeometry(p.r * 0.1, p.r * 0.06, p.w * 0.44);
            tb.rotateY(side * 0.5);
            tb.translate(0, p.r + p.r * 0.012, side * p.w * 0.2);
            tb.rotateZ(a); tb.translate(0, 0, p.y);
            w.parts.push(colored(tb, '#24211E'));
          }
        }
        // wheel nuts round the hub, on the outer face
        const s2 = Math.sign(p.y) || 1, face = p.y + s2 * (p.w * 0.34 + 0.04);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2, nr = p.r * 0.18;
          const nut = new CylinderGeometry(p.r * 0.022, p.r * 0.022, 0.03, 6);
          nut.rotateX(Math.PI / 2); nut.translate(Math.cos(a) * nr, Math.sin(a) * nr, face);
          w.parts.push(colored(nut, '#C9CDD0'));
        }
      }
      minX = Math.min(minX, p.x - p.r); maxX = Math.max(maxX, p.x + p.r);
      continue;
    }
    if (p.t === 'box') { minX = Math.min(minX, p.x - p.l / 2); maxX = Math.max(maxX, p.x + p.l / 2); maxW = Math.max(maxW, p.w); }
    if (p.t === 'ext') for (const q of p.pts) { minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]); }
    if (p.t === 'box' && p.pipe) {
      const pivot = new Vector3(p.x - p.l / 2, p.z + p.h / 2, p.y);
      pipe = { geo: paint(boxGeo(p, pivot.x, pivot.y, pivot.z), p.c, -pivot.y, top - pivot.y), pivot };
      continue;
    }
    if (p.reel && reelPivot && p.t !== 'ext') {
      const g = p.t === 'box' ? boxGeo(p, reelPivot.x, reelPivot.y, reelPivot.z) : cylGeo(p, reelPivot.x, reelPivot.y, reelPivot.z);
      reel.push(colored(g, p.c));
      continue;
    }
    const g = p.t === 'box' ? boxGeo(p) : p.t === 'ext' ? extGeo(p) : cylGeo(p);
    if (p.lamp) { lamps.push(stripUv(g)); continue; }
    if (p.beacon) { beacons.push(stripUv(g)); continue; }
    const isGlass = p.c === GLASS;
    if (p.fine && !p.tool && !isGlass) { fineParts.push(paint(g, p.c, 0, top)); continue; }
    const list = p.tool ? (isGlass ? toolGlass : tool) : (isGlass ? glass : lum(p.c) < 0.2 ? matte : body);
    list.push(isGlass ? stripUv(g) : paint(g, p.c, 0, top));
  }
  const merge = (l: BufferGeometry[]) => l.length ? mergeGeometries(l) : null;
  const t: Template = {
    body: merge(body), matte: merge(matte), fine: merge(fineParts), glass: merge(glass), tool: merge(tool), toolGlass: merge(toolGlass), lamps: merge(lamps), beacons: merge(beacons),
    reel: reel.length && reelPivot ? { geo: mergeGeometries(reel), pivot: reelPivot } : null,
    pipe,
    wheels: [...wheelMap.values()].map(w => {
      // centre each wheel on its own hub so it can spin and (front wheels) steer
      const g = mergeGeometries(w.parts);
      g.translate(0, 0, -w.z);
      const xs = [...wheelMap.values()].map(o => o.pos.x);
      const axles = new Set(xs.map(x => x.toFixed(2))).size;
      // tractors / trucks steer at the front, combines at the back
      const steer = axles > 1 && /^(t_|h_|npc_truck|ut_)/.test(model) && (model.startsWith('h_') ? w.pos.x === Math.min(...xs) : w.pos.x === Math.max(...xs));
      return { geo: g, pos: new Vector3(w.pos.x, w.pos.y, w.z), r: w.r, steer };
    }),
    length: maxX - minX, width: maxW, motor: /^(t_|h_|npc_truck|ut_)/.test(model),
  };
  templates.set(model, t);
  return t;
}
/** A machine's crash parts (models.ts partsOf): one solid + one glass geometry per part, centred on the part. */
interface PartTemplate { name: string; solid: BufferGeometry | null; glass: BufferGeometry | null; centre: Vector3; size: Vector3 }
const partTemplates = new Map<string, PartTemplate[]>();
function partTemplate(model: string): PartTemplate[] {
  const hit = partTemplates.get(model);
  if (hit) return hit;
  const prims = modelOf(model), names = partsOf(model);
  let top = 0;
  for (const p of prims) top = Math.max(top, p.t === 'box' ? p.z + p.h : p.t === 'ext' ? Math.max(...p.pts.map(q => q[1])) : p.z + p.r);
  const lists = new Map<string, { solid: BufferGeometry[]; glass: BufferGeometry[] }>();
  prims.forEach((p, i) => {
    const name = names[i];
    if (!name) return;
    const g = p.t === 'box' ? boxGeo(p) : p.t === 'ext' ? extGeo(p) : cylGeo(p);
    let l = lists.get(name);
    if (!l) { l = { solid: [], glass: [] }; lists.set(name, l); }
    if (p.c === GLASS) l.glass.push(stripUv(g)); else l.solid.push(paint(g, p.lamp ? LAMP_C : p.beacon ? '#F29A2E' : p.c, 0, top));
  });
  const out: PartTemplate[] = [];
  for (const [name, l] of lists) {
    const solid = l.solid.length ? mergeGeometries(l.solid) : null, glass = l.glass.length ? mergeGeometries(l.glass) : null;
    const bb = (solid ?? glass)!; bb.computeBoundingBox();
    const box3 = bb.boundingBox!.clone();
    if (solid && glass) { glass.computeBoundingBox(); box3.union(glass.boundingBox!); }
    const centre = box3.getCenter(new Vector3()), size = box3.getSize(new Vector3());
    solid?.translate(-centre.x, -centre.y, -centre.z); glass?.translate(-centre.x, -centre.y, -centre.z);
    out.push({ name, solid, glass, centre, size });
  }
  partTemplates.set(model, out);
  return out;
}
const LAMP_C = '#FFF4D6';

// ---- the engine (sim/engine.ts): one small block shared by every machine. It blows out of the bonnet
// when lugged too hard and lies smoking in the grass until a farmer fixes it.
const engineMat = new MeshStandardMaterial({ color: '#4B4F55', roughness: 0.45, metalness: 0.6 });
const engineHeadMat = new MeshStandardMaterial({ color: '#B23A2E', roughness: 0.4, metalness: 0.35 });
const engineDarkMat = new MeshStandardMaterial({ color: '#1F2124', roughness: 0.7, metalness: 0.3 });
const engineBrassMat = new MeshStandardMaterial({ color: '#C9A24A', roughness: 0.35, metalness: 0.7 });
let engineGeo: { block: BufferGeometry; head: BufferGeometry; dark: BufferGeometry; brass: BufferGeometry } | null = null;
function engineModel(): Group {
  if (!engineGeo) {
    const at = (g: BufferGeometry, x: number, y: number, z: number) => { g.translate(x, y, z); return stripUv(g); };
    const cyl = (r: number, h: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'y', seg = 12) => {
      const g = new CylinderGeometry(r, r, h, seg);
      if (axis === 'x') g.rotateZ(Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
      return at(g, x, y, z);
    };
    // the block with its sump, a red cylinder head with four plug caps, the flywheel at the back, a fan at the front, an exhaust stub
    engineGeo = {
      block: mergeGeometries([at(new RoundedBoxGeometry(0.9, 0.46, 0.5, 2, 0.06), 0, 0, 0), at(new RoundedBoxGeometry(0.8, 0.14, 0.42, 2, 0.04), 0, -0.29, 0)]),
      head: at(new RoundedBoxGeometry(0.84, 0.16, 0.38, 2, 0.05), 0, 0.31, 0),
      dark: mergeGeometries([cyl(0.27, 0.07, -0.49, -0.02, 0, 'x', 18), cyl(0.06, 0.18, 0.52, 0.02, 0, 'x'), at(new BoxGeometry(0.03, 0.42, 0.08), 0.62, 0.02, 0), at(new BoxGeometry(0.03, 0.08, 0.42), 0.62, 0.02, 0),
        cyl(0.05, 0.36, 0.12, 0.14, 0.31, 'z'), cyl(0.05, 0.22, 0.12, 0.26, 0.47)]),
      brass: mergeGeometries([-0.3, -0.1, 0.1, 0.3].map(x => cyl(0.035, 0.07, x, 0.42, 0))),
    };
  }
  const g = new Group();
  for (const [geo, m] of [[engineGeo.block, engineMat], [engineGeo.head, engineHeadMat], [engineGeo.dark, engineDarkMat], [engineGeo.brass, engineBrassMat]] as const) {
    const mesh = new Mesh(geo, m); mesh.castShadow = true; g.add(mesh);
  }
  return g;
}
/** How long the engine flies after it blows, and how long it takes to drop back in on a repair. */
const ENGINE_FLY = 2.2, ENGINE_BACK = 0.8;

/** Seeded random numbers (the same bits land in the same places on every phone). */
function seeded(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** A flying bit of a crashed machine: where it rests when whole, where it is now, how it moves. */
interface Bit { o: Object3D; rest: Vector3; restRot: [number, number, number]; v: Vector3; w: Vector3; rr: number; from?: { p: Vector3; r: [number, number, number] } }
/** How long the bits fly before they lie still, and how long they take to click back on a repair. */
export const WRECK_FLY = 2.6, WRECK_REJOIN = 0.9;
/** wreckKey of a crash shown ahead of the farm's confirmation */
const PREDICTED = 'predicted';

/** Plain geometry for single-colour materials: same attributes everywhere so they merge. */
function stripUv(g: BufferGeometry) {
  const n = g.index ? g.toNonIndexed() : g;
  if (n.attributes.uv) n.deleteAttribute('uv');
  return n;
}

/** A figure in a seat: climbing in (dir 1) or out (dir -1) over `hop` 0..1, or sitting (hop 1, dir 1). */
interface Seated { key: string; f: Farmer3D; worker: boolean; hop: number; t0: number; dir: 1 | -1; at: Vector3; from: Vector3; pose: 'drive' | 'ride' | 'stand' }
/** how long climbing in or out takes (s) */
const HOP_S = 0.45;

export class VehicleObj {
  readonly root = new Group();
  /** each tyre's place on the machine and its width (tracks3d.ts lays its marks) */
  readonly tyres: Tyre[] = [];
  private wheels: { o: Object3D; piv: Object3D; r: number; x: number; z: number; h: number }[] = [];
  private steerers: Object3D[] = [];
  /** body (cab, bonnet, mudguards…): fixed to the chassis */
  private body = new Group();
  /** the whole rigid machine — body, wheels, tool. Farm machines have no car-like suspension:
   *  everything tilts and bobs together, sprung only by the air in the tyres (M5.9) */
  private chassis = new Group();
  private pitch = 0; private roll = 0; private heave = 0; private pitchV = 0; private rollV = 0; private heaveV = 0; private steerShown = 0;
  /** a road vehicle on springs (the pickup): its wheels follow the ground, its body rides on springs above them
   *  (pitch/roll/heave above are then the body's, roll + lifting the +z side) */
  private readonly sprung: boolean;
  /** sprung: each wheel's hub lift over flat ground (m), eased by the tyre */
  private hubs: number[] = [];
  private lastSpd = 0; private acc = 0; private lastYaw: number | null = null; private yawRate = 0;
  private tool: Group | null = null;
  readonly pipe: Group | null = null;
  private pipeTip = new Object3D();
  private reel: Group | null = null;
  private beacon: Mesh | null = null;
  private fine: Mesh | null = null;
  private pool: Mesh | null = null;
  private halos: Sprite[] = [];
  private lamps: Mesh[] = [];
  private toolY = 0;
  private pipeOpen = 0;
  /** sunk into a mud hole (m, eased) */
  private sinkShown = 0;
  /** wheels spinning on the spot (stuck in mud, or straining on a tow rope) — world.ts sprays mud */
  spinning = 0;
  private load: Mesh | null = null;
  private bed: { x: number; l: number; w: number; floor: number; h: number } | null = null;
  private loadKey = '';
  private last: { x: number; y: number } | null = null;
  readonly t: Template;
  /** crashed: the parts flying / lying about, and the merged meshes they stand in for */
  private wreckG: Group | null = null; private bits: Bit[] = []; private whole: Object3D[] = [];
  private predictedAt = 0;
  private wreckT = 0; private rejoinT = -1; private baseBit: Bit | null = null; private drop = 0; private seen = false; private wreckKey = '';
  /** a bit hits the ground (strength 0..1) / all back together: for sounds */
  onClonk: ((strength: number) => void) | null = null;
  /** the engine out on the grass (sim/engine.ts): where it sits whole (under the bonnet), how it moves */
  private engine: { o: Group; rest: Vector3; v: Vector3; w: Vector3; t: number; back: number; from?: Vector3; fromR?: [number, number, number] } | null = null;
  private engineKey = '';
  /** the driver's seat (null: nobody drives this) and who is in it / alongside / climbing out */
  private seat: Seat | null;
  private seated: [Seated | null, Seated | null] = [null, null];
  private leaving: Seated[] = [];

  constructor(readonly model: string) {
    this.seat = seatOf(model);
    this.sprung = MACHINES[model]?.kind === 'pickup';
    const t = this.t = template(model);
    const add = (g: BufferGeometry | null, m: MeshStandardMaterial, parent: Object3D = this.root) => {
      if (!g) return;
      const mesh = new Mesh(g, m); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh);
    };
    this.root.add(this.chassis);
    this.chassis.add(this.body);
    this.chassis.rotation.order = 'YXZ';
    add(t.body, bodyMat, this.body); add(t.matte, matteMat, this.body); add(t.glass, glassMat, this.body);
    // close-up detail: no shadow, hidden far from the camera (see near())
    if (t.fine) { this.fine = new Mesh(t.fine, bodyMat); this.fine.receiveShadow = true; this.body.add(this.fine); }
    if (t.tool || t.toolGlass) { this.tool = new Group(); this.chassis.add(this.tool); add(t.tool, bodyMat, this.tool); add(t.toolGlass, glassMat, this.tool); }
    for (const w of t.wheels) {
      const piv = new Group(); piv.position.copy(w.pos);
      const m = new Mesh(w.geo, tyreMat); m.castShadow = true; piv.add(m);
      this.chassis.add(piv); this.wheels.push({ o: m, piv, r: w.r, x: w.pos.x, z: w.pos.z, h: w.pos.y });
      if (!w.geo.boundingBox) w.geo.computeBoundingBox();
      const bb = w.geo.boundingBox!;
      this.tyres.push({ x: w.pos.x, z: w.pos.z, w: Math.max(0.12, bb.max.z - bb.min.z) });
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
    // a trailer shows its grain: a heap in the bed that grows as it fills
    const bed = trailerBed(model);
    if (bed) {
      const g = new CylinderGeometry(0.62, 1, 1, 4, 1);
      g.rotateY(Math.PI / 4);
      this.load = new Mesh(g, new MeshStandardMaterial({ color: '#E8C35A', roughness: 0.95 }));
      this.load.castShadow = true; this.load.visible = false;
      this.body.add(this.load);
      this.bed = bed;
    }
    // soft contact shadow so machines sit on the ground even far from the sun's shadow box
    const blob = new Mesh(new PlaneGeometry(t.length * 1.15, t.width * 1.5 + 0.8), blobMat);
    blob.rotation.x = -Math.PI / 2; blob.position.y = 0.05; blob.renderOrder = 1;
    this.root.add(blob);
    if (t.reel) {
      const g = new Group(); g.position.copy(t.reel.pivot);
      const m = new Mesh(t.reel.geo, bodyMat); m.castShadow = true; g.add(m);
      (this.tool ?? this.chassis).add(g); this.reel = g;
    }
    if (t.beacons) { this.beacon = new Mesh(t.beacons, beaconMat.clone()); this.body.add(this.beacon); }
    if (t.lamps) {
      const l = new Mesh(t.lamps, lampMat.clone());
      this.body.add(l); this.lamps.push(l);
    }
    if (t.motor) {
      const front = t.length / 2 - 0.2;
      const ly = model.startsWith('h_') ? 3.4 : model === 'npc_truck' ? 1.2 : model.startsWith('ut_') ? 0.9 : 1.15, lz = model.startsWith('h_') ? 0.7 : model.startsWith('ut_') ? 0.6 : 0.45;
      if (!t.lamps) {
        const lg = mergeGeometries([-1, 1].map(s => new BoxGeometry(0.12, 0.22, 0.32).translate(front, ly, s * lz)));
        const l = new Mesh(lg, lampMat.clone());
        this.body.add(l); this.lamps.push(l);
      }
      for (const s of [-1, 1]) {
        const h = new Sprite(haloMat.clone());
        h.position.set(front + 0.25, ly, s * lz); h.scale.set(2.4, 2.4, 1); h.renderOrder = 3; h.visible = false;
        this.body.add(h); this.halos.push(h);
      }
      const pool = new Mesh(new PlaneGeometry(11, 8), poolMat);
      pool.rotation.x = -Math.PI / 2; pool.position.set(front + 5.2, 0.12, 0); pool.renderOrder = 2;
      this.root.add(pool); this.pool = pool;
    }
  }

  /** Who is in the machine: the driver (you or a friend at the wheel, or a hired hand on a job) and a farmer
   *  riding along. A new face climbs in from the door side; a hired hand climbs out when the job is done
   *  (a farmer getting out walks off as themselves, so their seated figure simply goes). */
  crew(driver: Crew | null, rider: Crew | null) {
    if (!this.seat) return;
    const want = [driver, rider];
    for (let i = 0; i < 2; i++) {
      const cur = this.seated[i], c = want[i];
      if ((cur?.key ?? '') === (c?.key ?? '')) continue;
      if (cur) {
        if (cur.worker && this.seen) { cur.dir = -1; cur.hop = 0; cur.t0 = -1; this.leaving.push(cur); }
        else cur.f.dispose();
      }
      this.seated[i] = c ? this.sitDown(c, i === 1) : null;
    }
  }

  private sitDown(c: Crew, ride: boolean): Seated {
    const st = this.seat!, f = new Farmer3D(c.colour, c.worker ? 'worker' : 'farmer');
    const stand = ride && this.model === 't_rusty';
    const sc = (ride ? 0.8 : 0.85) * Math.min(1.2, st.s);
    f.root.scale.setScalar(sc);
    f.shadows(false);
    // model frame (x forward, y sideways, z up) → three (x, y up, z sideways); the hips go on the cushion
    const p = ride ? st.ride : st;
    const at = new Vector3(p.x, p.z - (stand ? 0 : 0.42 * sc), p.y);
    // climb in from the door: the left (+y) side, the ladder side (right) on a combine
    const side = this.model.startsWith('h_') ? -1 : 1;
    const from = new Vector3(p.x + 0.3, 0.05, side * (this.t.width / 2 + 0.5));
    f.root.position.copy(this.seen ? from : at);
    this.body.add(f.root);
    return { key: c.key, f, worker: c.worker, hop: this.seen ? 0 : 1, t0: -1, dir: 1, at, from, pose: ride ? (stand ? 'stand' : 'ride') : 'drive' };
  }

  /** Animate the people in the seats for this frame. */
  private crewStep(dt: number) {
    const show = !this.wreckG && !this.crewFar;
    const one = (m: Seated) => {
      m.f.root.visible = show;
      if (m.hop < 1 || m.dir < 0) {
        // by the clock, not the frame time: a slow phone still sees a quick hop, not a slow-motion climb
        if (m.t0 < 0) m.t0 = performance.now();
        m.hop = Math.min(1, (performance.now() - m.t0) / (HOP_S * 1000));
        const u = m.dir > 0 ? m.hop : 1 - m.hop, k = u * u * (3 - 2 * u);
        m.f.root.position.lerpVectors(m.from, m.at, k);
        m.f.root.position.y += Math.sin(u * Math.PI) * 0.7;
        if (m.dir < 0 && m.hop >= 1) { m.f.dispose(); return false; }
        m.f.sit(dt, this.steerShown / 0.6, this.yawRate, m.hop < 1 ? 'hop' : m.pose);
        return true;
      }
      m.f.root.position.copy(m.at);
      m.f.sit(dt, this.steerShown / 0.6, this.yawRate, m.pose);
      return true;
    };
    for (const m of this.seated) if (m) one(m);
    this.leaving = this.leaving.filter(one);
  }

  /** Place for this frame. */
  /** Draw the fine detail only within `far` metres of the camera. */
  near(cam: Vector3, far = 150) {
    const d2 = this.root.position.distanceToSquared(cam);
    if (this.fine && !this.wreckG) this.fine.visible = d2 < far * far;
    // the people inside: shown at every normal zoom (the default view is ~210 m away), hidden only zoomed right out
    this.crewFar = d2 > 450 * 450;
  }
  private crewFar = false;

  /** Leaving the scene: free the seated figures. */
  dispose() {
    for (const m of [...this.seated, ...this.leaving]) m?.f.dispose();
    this.seated = [null, null]; this.leaving = [];
  }

  update(v: Vehicle, pos: { x: number; y: number }, dir: { x: number; y: number }, dt: number, night: number, silo: { x: number; y: number }, rough = 0) {
    this.root.position.set(pos.x, 0, pos.y);
    this.root.rotation.y = Math.atan2(-dir.y, dir.x);
    // wheels roll with distance travelled
    if (this.last) {
      const d = Math.hypot(pos.x - this.last.x, pos.y - this.last.y);
      const sgn = (pos.x - this.last.x) * dir.x + (pos.y - this.last.y) * dir.y >= 0 ? 1 : -1;
      if (d < 20) for (const w of this.wheels) w.o.rotation.z -= sgn * d / Math.max(0.2, w.r);
    }
    // stuck in the mud (or straining on a tow rope): the wheels spin where they stand, the machine sinks in
    const thr = v.drive ? v.drive.throttle / 100 : 0;
    this.spinning = (v.mud?.stuck || v.tow) && Math.abs(thr) > 0.1 && Math.abs(v.speed) < 0.3 ? thr : 0;
    if (this.spinning) for (const w of this.wheels) w.o.rotation.z -= this.spinning * dt * 10 / Math.max(0.3, w.r);
    this.sinkShown += ((v.mud ? v.mud.depth * 0.38 : 0) - this.sinkShown) * Math.min(1, dt * 2.5);
    // how the machine actually moves: speed, acceleration, yaw rate
    if (this.last && dt > 0.001) {
      const dx = pos.x - this.last.x, dy = pos.y - this.last.y;
      const spd = (dx * dir.x + dy * dir.y) / dt;
      if (Math.abs(spd) < 40) {
        this.acc += ((spd - this.lastSpd) / dt - this.acc) * Math.min(1, dt * 10);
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
    // ride (M5.9): no suspension — the whole machine sits on its four air-filled tyres. It follows
    // the ground under the front/rear and left/right wheels, squats back when pulling away, dips
    // on braking and leans in turns, with the soft, slightly springy bounce of big tyres.
    // (the pickup is the exception: it has real springs — rideSprung)
    const wb = this.t.length * 0.55, tr = Math.max(1.2, this.t.width * 0.8);
    if (this.sprung) this.rideSprung(v, pos, dir, dt, rough);
    else {
      const fx = pos.x + dir.x * wb / 2, fy = pos.y + dir.y * wb / 2, bx = pos.x - dir.x * wb / 2, by = pos.y - dir.y * wb / 2;
      const sx = -dir.y * tr / 2, sy = dir.x * tr / 2;
      const gPitch = (relief(fx, fy) - relief(bx, by)) * rough / wb;
      const gRoll = (relief(pos.x + sx, pos.y + sy) - relief(pos.x - sx, pos.y - sy)) * rough / tr;
      const gHeave = (relief(fx, fy) + relief(bx, by)) * 0.5 * rough;
      // tyres are stiffer than car springs: smaller lean, quicker bounce
      const tPitch = gPitch + cl(this.acc * 0.006, 0.03);
      const tRoll = gRoll + cl(this.lastSpd * this.yawRate * 0.006, 0.03);
      for (let left = Math.min(dt, 0.1); left > 1e-4; left -= 1 / 60) {
        const h = Math.min(left, 1 / 60);
        this.pitchV += (K * (tPitch - this.pitch) - C * this.pitchV) * h; this.pitch += this.pitchV * h;
        this.rollV += (K * (tRoll - this.roll) - C * this.rollV) * h; this.roll += this.rollV * h;
        this.heaveV += (K * (gHeave - this.heave) - C * this.heaveV) * h; this.heave += this.heaveV * h;
      }
      this.root.position.y = gHeave - this.sinkShown; // the ground under the machine (less what it sank into the mud)…
      this.chassis.position.y = this.heave - gHeave; // …and the machine bobbing on its tyres
      this.chassis.rotation.z = this.pitch;
      this.chassis.rotation.x = this.roll;
      // tyres squash where the weight leans onto them (and round out again where it lifts)
      const dyc = this.heave - gHeave;
      for (const w of this.wheels) {
        // how far this hub sits below its resting height over the ground under it (weight shifting onto it)
        const dy = dyc + (this.pitch - gPitch) * w.x - (this.roll - gRoll) * w.z;
        const sq = dy < 0 ? Math.max(0.86, (w.h + dy) / Math.max(0.2, w.r)) : 1;
        w.piv.scale.y = sq;
      }
    }
    // steering: the driver's wheel when hand driving, otherwise from the turn rate
    const est = Math.abs(this.lastSpd) > 0.4 ? Math.atan(wb * this.yawRate / this.lastSpd) : this.steerShown;
    const want = v.drive ? (v.steerA ?? 0) * -0.6 : cl(est, 0.6);
    this.steerShown += (want - this.steerShown) * Math.min(1, dt * 10);
    for (const p of this.steerers) p.rotation.y = this.model.startsWith('h_') ? -this.steerShown : this.steerShown;
    this.crewStep(dt);
    // tools sink into the soil when lowered
    const target = v.lowered ? -0.32 : 0;
    this.toolY += (target - this.toolY) * Math.min(1, dt * 5);
    if (this.tool) this.tool.position.y = this.toolY;
    // grain in a trailer: heap height follows the fill, colour follows the crop
    if (this.load && this.bed) {
      const cap = MACHINES[this.model].capacity ?? 1, f = Math.min(1, (v.tank?.litres ?? 0) / cap);
      this.load.visible = f > 0.004;
      if (this.load.visible) {
        const b = this.bed, h = Math.max(0.06, f * (b.h + 0.2));
        const key = `${f.toFixed(3)}${v.tank?.good}`;
        if (key !== this.loadKey) {
          this.loadKey = key;
          const half = Math.SQRT1_2 * 1;                      // a 4-sided cylinder of radius 1 is a square of side √2
          this.load.scale.set(b.l * 0.96 / (2 * half) , h, b.w * 0.92 / (2 * half));
          this.load.position.set(b.x, b.floor + h / 2 - 0.02, 0);
          (this.load.material as MeshStandardMaterial).color.set(GOODS[v.tank?.good as 'wheat']?.colour ?? '#E8C35A');
        }
      }
    }
    // harvester pipe swings out toward the silo (or the trailer alongside) while unloading
    if (this.pipe) {
      const open = v.mode === 'unloading' || v.pipe ? 1 : 0;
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
    for (const h of this.halos) { h.visible = HALOS.on && on > 0.15; h.material.opacity = 0.85 * on; }
    // the engine lugging (sim/engine.ts): the whole machine shudders, harder as it nears its end
    const lug = Math.min(1, (v.strain ?? 0) / 5);
    if (lug > 0 && !this.wreckG) {
      const j = 0.4 + lug;
      this.chassis.rotation.x += (Math.random() - 0.5) * 0.03 * j;
      this.chassis.rotation.z += (Math.random() - 0.5) * 0.02 * j;
      this.chassis.position.y += Math.random() * 0.035 * j;
    }
    this.wreckStep(v, dir, dt);
    this.engineStep(v, dir, dt);
    this.seen = true;
  }

  /**
   * The pickup's ride. Unlike the farm machines it has real suspension: each wheel follows the ground under it (the
   * axles articulate over the bumps, up to their bump stops), and the body floats above on its springs — it squats
   * as you pull away, dives when you brake, rolls out of a bend, bobs over a bump and settles, and sits down at the
   * back under a load in the tub (the leaf springs give, the nose lifts a little).
   */
  private rideSprung(v: Vehicle, pos: { x: number; y: number }, dir: { x: number; y: number }, dt: number, rough: number) {
    const r = rough * PK_ROUGH, lx = -dir.y, ly = dir.x; // model +z, on the ground
    let xf = -Infinity, xb = Infinity, zp = 0, zn = 0;
    for (const w of this.wheels) { xf = Math.max(xf, w.x); xb = Math.min(xb, w.x); zp = Math.max(zp, w.z); zn = Math.min(zn, w.z); }
    const xc = (xf + xb) / 2, wbx = Math.max(1, xf - xb), trk = Math.max(0.8, zp - zn);
    // the ground under each tyre (the tyre swallows the sharpest edges)
    let f = 0, nf = 0, b = 0, nb = 0, pl = 0, np = 0, mi = 0, nm = 0;
    this.wheels.forEach((w, i) => {
      const g = relief(pos.x + dir.x * w.x + lx * w.z, pos.y + dir.y * w.x + ly * w.z) * r;
      const h = this.hubs[i] ?? g;
      this.hubs[i] = h + (g - h) * Math.min(1, dt / 0.035);
      if (w.x > xc) { f += this.hubs[i]; nf++; } else { b += this.hubs[i]; nb++; }
      if (w.z > 0) { pl += this.hubs[i]; np++; } else { mi += this.hubs[i]; nm++; }
    });
    f /= nf || 1; b /= nb || 1; pl /= np || 1; mi /= nm || 1;
    // what's in the tub: the back sinks on its leaf springs, the nose lifts a hair (the tub sits behind the rear axle)
    const kg = (v.tank?.litres ?? 0) * 0.75, wN = kg * 9.81;
    const rearSag = wN * 1.1 / LEAF, frontLift = wN * 0.1 / COIL;
    const cl = (x: number, m: number) => Math.max(-m, Math.min(m, x));
    // squat pulling away (nose up), dive braking (2.5°/g); roll out of a bend (5°/g), the +z side rising in a turn towards it
    const tPitch = (f - b) / wbx + (frontLift + rearSag) / wbx + cl(this.acc * 0.004, 0.04);
    const tRoll = (pl - mi) / trk + cl(-this.lastSpd * this.yawRate * 0.009, 0.09);
    const tHeave = (f + b) / 2 + (frontLift - rearSag) / 2 - tPitch * xc;
    // heavier, it bobs slower and settles less quickly (same dampers, more mass)
    const mr = 2100 / (2100 + kg), kM = 0.6 + 0.4 * mr, cM = SPRING.damp * mr;
    for (let left = Math.min(dt, 0.1); left > 1e-4; left -= 1 / 60) {
      const h = Math.min(left, 1 / 60);
      this.heaveV += (SPRING.heave * kM * (tHeave - this.heave) - cM * this.heaveV) * h; this.heave += this.heaveV * h;
      this.pitchV += (SPRING.pitch * kM * (tPitch - this.pitch) - cM * this.pitchV) * h; this.pitch += this.pitchV * h;
      this.rollV += (SPRING.roll * kM * (tRoll - this.roll) - cM * this.rollV) * h; this.roll += this.rollV * h;
    }
    this.root.position.y = -this.sinkShown;
    this.chassis.position.y = 0; this.chassis.rotation.x = 0; this.chassis.rotation.z = 0;
    if (this.wreckG) return;
    this.body.position.y = this.heave;
    this.body.rotation.z = this.pitch;
    this.body.rotation.x = -this.roll;
    // the wheels on the ground, as far as the springs let them go (12 cm up to the bump stop, 10 cm of droop)
    this.wheels.forEach((w, i) => {
      const at = this.heave + this.pitch * w.x + this.roll * w.z;
      w.piv.position.y = w.h + cl(this.hubs[i] - at, at > this.hubs[i] ? 0.1 : 0.12) + at;
    });
  }

  /** In bits right now (or clicking back together)? */
  get broken() { return !!this.wreckG; }
  /** Still moving (flying apart or clicking back): keep drawing frames. */
  get wrecking() { return !!this.wreckG && (this.rejoinT >= 0 || this.wreckT < WRECK_FLY); }

  /** Crashed (sim/wreck.ts): fall to bits — wheels roll off, roof, cab, bonnet, mudguards fly — and lie
   *  there; repaired: everything flies back into place. Seen for the first time already wrecked (joining,
   *  reopening the farm), the bits are simply lying where they fell. */
  private wreckStep(v: Vehicle, dir: { x: number; y: number }, dt: number) {
    const key = v.wreck ? `${v.wreck.tick}` : '';
    // the farm confirms a crash this phone already showed (predictWreck): carry on with those bits, don't start again
    if (key && this.wreckKey === PREDICTED) this.wreckKey = key;
    else if (key && key !== this.wreckKey) { this.breakUp(v, dir, this.seen, v.wreck!); this.wreckKey = key; }
    if (!this.wreckG) return;
    // a shown crash the farm hasn't confirmed yet: wait for it a little before putting the machine back
    const waiting = this.wreckKey === PREDICTED && performance.now() - this.predictedAt < 2500;
    if (!key && this.rejoinT < 0 && !waiting) { this.rejoinT = 0; this.wreckKey = ''; for (const b of this.bits) b.from = { p: b.o.position.clone(), r: [b.o.rotation.x, b.o.rotation.y, b.o.rotation.z] }; }
    // the machine sits still on the ground while it's in bits
    this.chassis.rotation.set(0, 0, 0); this.chassis.position.y = 0; this.pitch = this.roll = this.heave = 0; this.pitchV = this.rollV = this.heaveV = 0;
    if (this.sprung) this.body.rotation.set(0, 0, 0);
    for (const w of this.wheels) w.piv.scale.y = 1;
    if (this.rejoinT >= 0) {
      this.rejoinT += dt;
      const u = Math.min(1, this.rejoinT / WRECK_REJOIN), c = 1.7, k = 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2);
      for (const b of this.bits) {
        b.o.position.lerpVectors(b.from!.p, b.rest, k);
        b.o.position.y += Math.sin(u * Math.PI) * 1.4;
        const m = Math.min(1, u * 1.2);
        b.o.rotation.set(b.from!.r[0] + (b.restRot[0] - b.from!.r[0]) * m, b.from!.r[1] + (b.restRot[1] - b.from!.r[1]) * m, b.from!.r[2] + (b.restRot[2] - b.from!.r[2]) * m);
      }
      const y = -this.drop * (1 - k);
      this.body.position.y = y; if (this.tool) this.tool.position.y = this.toolY + y;
      if (u >= 1) this.mend();
      return;
    }
    if (this.wreckT < WRECK_FLY) { this.fly(Math.min(dt, 0.05)); }
    const base = this.baseBit;
    this.body.position.y = base ? base.o.position.y - base.rest.y : -this.drop;
    if (this.tool) this.tool.position.y = this.toolY + this.body.position.y;
  }

  /** A crash this phone drove into (net/predict.ts): fall apart now; the farm's confirmation follows a round trip later. */
  predictWreck(v: Vehicle, dir: { x: number; y: number }, fling: { nx: number; ny: number }) {
    if (this.wreckG || v.wreck) return;
    this.breakUp(v, dir, true, fling);
    this.wreckKey = PREDICTED; this.predictedAt = performance.now();
  }

  private breakUp(v: Vehicle, dir: { x: number; y: number }, live: boolean, fling: { nx: number; ny: number }) {
    if (this.wreckG) this.mend();
    // seeded by the machine and the way it was hit (not the tick), so the phone that saw it first lays out the same bits
    const rnd = seeded(v.id * 7919 + Math.round(fling.nx * 100) * 131 + Math.round(fling.ny * 100));
    const g = this.wreckG = new Group();
    this.chassis.add(g);
    // hide the merged meshes (keep the pipe, the grain heap and the tool)
    this.whole = this.body.children.filter(o => o !== this.pipe && o !== this.load && (o as Mesh).isMesh);
    for (const o of this.whole) o.visible = false;
    // flung along (nx, ny) in the world → the machine's own frame (x forward, z sideways)
    const nx = fling.nx, ny = fling.ny, lx = nx * dir.x + ny * dir.y, lz = -nx * dir.y + ny * dir.x;
    const parts = partTemplate(this.model);
    const base = parts.find(p => p.name === 'body');
    // the chassis falls flat onto the ground once its wheels are gone
    this.drop = base ? Math.max(0, base.centre.y - base.size.y / 2 - 0.05) : 0.4;
    this.bits = [];
    const add = (o: Object3D, rest: Vector3, rr: number, kick: number, up: number, isBase = false) => {
      o.position.copy(rest);
      const out = new Vector3(rest.x, 0, rest.z).normalize();
      const b: Bit = { o, rest: rest.clone(), restRot: [o.rotation.x, o.rotation.y, o.rotation.z], rr,
        v: isBase ? new Vector3(lx * 1.2, 1.5, lz * 1.2)
          : new Vector3((out.x * (1.5 + rnd() * 2.5) + lx * (1.5 + rnd() * 3)) * kick, up * (0.7 + rnd() * 0.6), (out.z * (1.5 + rnd() * 2.5) + lz * (1.5 + rnd() * 3)) * kick),
        w: isBase ? new Vector3((rnd() - 0.5) * 0.8, (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 0.8) : new Vector3((rnd() - 0.5) * 10, (rnd() - 0.5) * 8, (rnd() - 0.5) * 10) };
      this.bits.push(b);
    };
    if (base) add(this.partMesh(base), base.centre, base.size.y / 2, 0, 0, true);
    this.baseBit = base ? this.bits[0] : null;
    for (const p of parts) {
      if (p === base) continue;
      const up = p.name === 'roof' ? 7.5 : p.name === 'cab' ? 5.5 : p.name === 'bonnet' ? 6 : 4.5;
      add(this.partMesh(p), p.centre, Math.min(p.size.x, p.size.y, p.size.z) / 2, 1, up);
    }
    // the wheels roll off sideways
    for (const w of this.wheels) {
      const b: Bit = { o: w.piv, rest: w.piv.position.clone(), restRot: [0, 0, 0], rr: Math.min(w.r * 0.45, 0.35),
        v: new Vector3(lx * (1 + rnd() * 2), 2 + rnd() * 2.5, Math.sign(w.piv.position.z || 1) * (2.5 + rnd() * 2.5) + lz * 1.5),
        w: new Vector3((rnd() - 0.5) * 6, (rnd() - 0.5) * 3, (rnd() - 0.5) * 6) };
      w.piv.rotation.set(0, 0, 0);
      this.bits.push(b);
    }
    this.wreckT = 0; this.rejoinT = -1;
    if (!live) { const c = this.onClonk; this.onClonk = null; while (this.wreckT < WRECK_FLY) this.fly(1 / 60); this.onClonk = c; }
  }

  private partMesh(p: PartTemplate): Object3D {
    const o = new Group();
    if (p.solid) { const m = new Mesh(p.solid, bodyMat); m.castShadow = true; m.receiveShadow = true; o.add(m); }
    if (p.glass) o.add(new Mesh(p.glass, glassMat));
    this.wreckG!.add(o);
    return o;
  }

  /** One step of the bits flying, bouncing and sliding to a stop. */
  private fly(h: number) {
    this.wreckT += h;
    for (const b of this.bits) {
      b.v.y -= 14 * h;
      b.o.position.addScaledVector(b.v, h);
      b.o.rotation.x += b.w.x * h; b.o.rotation.y += b.w.y * h; b.o.rotation.z += b.w.z * h;
      if (b.o.position.y < b.rr) {
        b.o.position.y = b.rr;
        if (b.v.y < -1.5) this.onClonk?.(Math.min(1, -b.v.y / 8));
        b.v.y = b.v.y < -0.8 ? -b.v.y * 0.32 : 0;
        b.v.x *= 0.6; b.v.z *= 0.6; b.w.multiplyScalar(0.5);
      }
      if (b.o.position.y <= b.rr + 0.01) { const f = Math.max(0, 1 - 3.5 * h); b.v.x *= f; b.v.z *= f; b.w.multiplyScalar(Math.max(0, 1 - 5 * h)); }
    }
  }

  /** All back together: the merged meshes again. */
  private mend() {
    for (const b of this.bits) { b.o.position.copy(b.rest); b.o.rotation.set(...b.restRot); }
    if (this.wreckG) { this.chassis.remove(this.wreckG); this.wreckG = null; }
    for (const o of this.whole) o.visible = true;
    if (this.fine) this.fine.visible = true;
    this.body.position.y = 0;
    this.bits = []; this.whole = []; this.rejoinT = -1; this.wreckT = 0;
  }

  /** Blown out (sim/engine.ts): the engine bursts up out of the bonnet, tumbles, and lies on the grass to one side;
   *  fixed: it hops back in. Already out when first seen: it is simply lying there. */
  private engineStep(v: Vehicle, dir: { x: number; y: number }, dt: number) {
    const key = v.engineOut ? `${v.engineOut.tick}` : '';
    if (key && key !== this.engineKey) {
      this.engineKey = key;
      if (!this.engine) {
        // under the bonnet: the part named 'bonnet' (models.ts partsOf), or the front of the machine
        const bon = partTemplate(this.model).find(p => p.name === 'bonnet');
        const rest = bon ? new Vector3(bon.centre.x, bon.centre.y - 0.1, 0) : new Vector3(this.t.length * 0.25, 1, 0);
        const o = engineModel(); o.scale.setScalar(Math.max(0.8, Math.min(1.4, this.t.length / 4.4)));
        this.root.add(o);
        this.engine = { o, rest, v: new Vector3(), w: new Vector3(), t: 0, back: -1 };
      }
      const e = this.engine, rnd = seeded(v.id * 104729 + v.engineOut!.tick);
      // thrown to (nx, ny) in the world → the machine's frame (x forward, z sideways)
      const nx = v.engineOut!.nx, ny = v.engineOut!.ny, lx = nx * dir.x + ny * dir.y, lz = -nx * dir.y + ny * dir.x;
      e.o.visible = true; e.back = -1; e.t = 0;
      e.o.position.copy(e.rest).add(new Vector3(0, 0.3, 0)); e.o.rotation.set(0, 0, 0);
      e.v.set(lx * (2.2 + rnd()) + 0.6, 6.5 + rnd() * 1.5, lz * (2.2 + rnd()));
      e.w.set((rnd() - 0.5) * 9, (rnd() - 0.5) * 6, (rnd() - 0.5) * 9);
      if (!this.seen) { const c = this.onClonk; this.onClonk = null; while (e.t < ENGINE_FLY) this.engineFly(1 / 60); this.onClonk = c; }
    }
    const e = this.engine;
    if (!e || !e.o.visible) return;
    if (!key && e.back < 0) { this.engineKey = ''; e.back = 0; e.from = e.o.position.clone(); e.fromR = [e.o.rotation.x, e.o.rotation.y, e.o.rotation.z]; }
    if (e.back >= 0) {
      e.back += dt;
      const u = Math.min(1, e.back / ENGINE_BACK), k = u * u * (3 - 2 * u);
      e.o.position.lerpVectors(e.from!, e.rest, k); e.o.position.y += Math.sin(u * Math.PI) * 1.6;
      e.o.rotation.set(e.fromR![0] * (1 - k), e.fromR![1] * (1 - k), e.fromR![2] * (1 - k));
      if (u >= 1) { e.o.visible = false; e.back = -1; }
      return;
    }
    if (e.t < ENGINE_FLY) this.engineFly(Math.min(dt, 0.05));
  }
  private engineFly(h: number) {
    const e = this.engine!, rr = 0.36 * e.o.scale.x;
    e.t += h;
    e.v.y -= 14 * h;
    e.o.position.addScaledVector(e.v, h);
    e.o.rotation.x += e.w.x * h; e.o.rotation.y += e.w.y * h; e.o.rotation.z += e.w.z * h;
    if (e.o.position.y < rr) {
      e.o.position.y = rr;
      if (e.v.y < -1.5) this.onClonk?.(Math.min(1, -e.v.y / 7));
      e.v.y = e.v.y < -0.8 ? -e.v.y * 0.3 : 0;
      e.v.x *= 0.55; e.v.z *= 0.55; e.w.multiplyScalar(0.45);
      // settle upright-ish once it stops bouncing
      if (e.v.y === 0) { e.o.rotation.x *= 0.5; e.o.rotation.z *= 0.5; }
    }
  }
  /** Where the blown engine lies (world x, y), or null. */
  engineSpot(): { x: number; y: number } | null {
    const e = this.engine;
    if (!e || !e.o.visible || e.back >= 0) return null;
    this.root.updateMatrixWorld();
    const p = e.o.getWorldPosition(new Vector3());
    return { x: p.x, y: p.z };
  }
  /** Still moving (flying out or dropping back in): keep drawing frames. */
  get engineMoving() { return !!this.engine?.o.visible && (this.engine.back >= 0 || this.engine.t < ENGINE_FLY); }

  /** A knock (collision): the body jolts and bounces back on its springs. */
  kick(strength: number) {
    const k = Math.min(1, strength / 8);
    this.pitchV += (this.lastSpd >= 0 ? 1 : -1) * k * 0.9;
    this.rollV += (this.root.id % 2 ? 1 : -1) * k * 0.35;
    this.heaveV += k * 0.6;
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
