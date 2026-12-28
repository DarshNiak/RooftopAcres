// 3D world renderer (three.js / WebGL). Same interface as the old 2D renderer, so the
// sim, HUD, input and juice code do not change. A 2D overlay canvas on top draws the
// crisp screen-space bits: field labels, place names, name tags, gauges, floaters.
import { viewHeight } from '../viewport';
import { isParcel, TEAM_NAME } from '../sim/team';
import {
  BoxGeometry, Color, CustomBlending, DstColorFactor, Group, Mesh, MeshBasicMaterial, PlaneGeometry, ShaderMaterial, ZeroFactor, NeutralToneMapping, PCFShadowMap, PMREMGenerator,
  Raycaster, Scene, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';
import { QualityLadder, LADDER, targetMs, type GraphicsMode } from './quality';
import { settings } from '../audio/core';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { POIS, type Rect } from '../data/map';
import { CROPS } from '../data/crops';
import type { Field, GameState, Vehicle } from '../sim/state';
import { Keepsakes3D } from './keepsakes3d';
import { House3D } from './house3d';
import { Decor3D } from './decor3d';
import { Animals3D } from './animals3d';
import { Plants3D } from './plants3d';
import { Mud3D } from './mud3d';
import { Fx } from './fx';
import { MACHINES, PICKUP_BED } from '../data/machines';
import { GOODS, type GoodId } from '../data/goods';
import { SILO_TOP } from '../sim/jobs';
import { colourFor } from '../account/profiles';
import { cellState, fertOf, groundOf, PLANTED, plantOf } from '../sim/cells';
import { Camera, CHASE_FAR } from './camera';
import { PAL, shade } from './palette';
import { Sky } from './sky';
import { GROUND_U, Terrain } from './terrain';
import { Fields3D, LOOKS } from './fields3d';
import { Props3D } from './props3d';
import { Weather3D } from './weather3d';
import { Clouds3D } from './clouds3d';
import { applyLook, lookOf } from './seasonlook';
import { applyAtmos, atmosOf } from './atmos';
import { Post, anyFx, type PostFx } from './post';
import { wetStep } from './raindrops';
import { Particles3D, type ExtraPoint } from './particles3d';
import { HALOS, ROUGH, VehicleObj, selectionRing } from './vehicles3d';
import { crewOf, farmerCrew } from './crew';
import { surfaceAt } from '../sim/physics';
import { setMaxAniso } from './textures';
import { XRMode } from './xr';
import { Tracks } from './tracks3d';
import { SEASON_U } from './seasonlook';
import { HALF } from './xrtable';
import { TEST_MODE, TICK_MS } from '../config';

/** one sim tick in seconds */
const TICK_S = TICK_MS / 1000;

/** One look a field shows (its state, and the crop's colours). */
export interface FieldLook {
  num: number; rect: Rect; owned: boolean; state: Field['state'];
  farmColour: string; cropGreen: string; cropRipe: string; cropRipeDark: string;
}
export interface FieldView {
  num: number; rect: Rect; owned: boolean;
  /** up to four looks (worked patch by patch, v0.44: e.g. stubble, ploughed, sown, growing) */
  looks: FieldLook[];
  /** which look each 1 m cell shows (none: all look 0) */
  cellLook?: Uint8Array;
  /** per cell: 1 where fertiliser is spread (the soil darkens, the crop grows lusher) */
  fert?: Uint8Array;
  /** changes whenever the cells do */
  rev: number;
  /** colour of the farmer who last worked it: the soil carries a faint trace of them (§17.2) */
  tint?: string;
}

function look(f: Field, s: GameState, state: Field['state'], cropId: Field['crop']): FieldLook {
  const crop = cropId ? CROPS[cropId] : null;
  return {
    num: f.num, rect: f.rect, owned: f.owned, state, farmColour: s.flag.colour,
    cropGreen: crop?.green ?? '#7DB84A', cropRipe: crop?.colour ?? '#E8C35A', cropRipeDark: shade(crop?.colour ?? '#E8C35A', -0.15),
  };
}
/** Looks per field, worked out again only when its cells change. */
/** a field without cells that is fertilised all over */
const FERT_ALL = new Uint8Array(1).fill(1);
const viewCache = new Map<number, { rev: number; f: Field; looks: FieldLook[]; cellLook?: Uint8Array; fert?: Uint8Array }>();
export function fieldView(s: GameState, f: Field): FieldView {
  const tint = f.owned && f.lastWorkedBy ? colourFor(f.lastWorkedBy) : undefined;
  if (!f.cells) return { num: f.num, rect: f.rect, owned: f.owned, looks: [look(f, s, f.state, f.crop)], rev: f.fertilised ? -3 : -2, tint, fert: f.fertilised ? FERT_ALL : undefined };
  const rev = f.rev ?? 0;
  const c = viewCache.get(f.num);
  if (c && c.rev === rev && c.f === f) return { num: f.num, rect: f.rect, owned: f.owned, looks: c.looks, cellLook: c.cellLook, fert: c.fert, rev, tint };
  // every cell's look (state + crop), the four most common become the field's looks
  const keyOf = new Map<number, string>(); // packed cell → look key (cells repeat a lot)
  const count = new Map<string, { n: number; state: Field['state']; crop: Field['crop'] }>();
  const keys: string[] = new Array(f.cells.length);
  for (let i = 0; i < f.cells.length; i++) {
    const cv = f.cells[i];
    let k = keyOf.get(cv);
    if (k === undefined) {
      const st = cellState(f, cv);
      const p = groundOf(cv) === PLANTED ? f.plants?.[plantOf(cv)] : undefined;
      k = st + '|' + (p?.crop ?? '');
      keyOf.set(cv, k);
      if (!count.has(k)) count.set(k, { n: 0, state: st, crop: p?.crop ?? null });
    }
    keys[i] = k;
    count.get(k)!.n++;
  }
  const top = [...count.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, LOOKS);
  const idx = new Map<string, number>(top.map(([k], i) => [k, i]));
  // a rare fifth look shows as one with the same state, else the most common
  for (const [k, e] of count) if (!idx.has(k)) idx.set(k, Math.max(0, top.findIndex(([, t]) => t.state === e.state)));
  const cellLook = new Uint8Array(f.cells.length);
  for (let i = 0; i < keys.length; i++) cellLook[i] = idx.get(keys[i])!;
  let fert: Uint8Array | undefined;
  for (let i = 0; i < f.cells.length; i++) if (fertOf(f.cells[i])) (fert ??= new Uint8Array(f.cells.length))[i] = 1;
  const looks = top.map(([, e]) => look(f, s, e.state, e.crop));
  viewCache.set(f.num, { rev, f, looks, cellLook, fert });
  return { num: f.num, rect: f.rect, owned: f.owned, looks, cellLook, fert, rev, tint };
}

const mobile = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

export class WorldRenderer {
  readonly cam = new Camera();
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly overlay: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;
  dpr = 1;
  dirty = true;
  selectedField: number | null = null;
  /** who is playing on this screen: fill gauges float only over the rig they drive */
  me = '';
  selectedVehicle: number | null = null;
  readonly fx = new Fx();
  follow: number | null = null;
  /** walk mode: where the farmer on foot is, for the camera to follow (null = not following) */
  followPoint: (() => { x: number; y: number } | null) | null = null;
  /** Is this machine, or the one it is hitched to, driven by the player on this screen? */
  private mine(s: GameState, v: Vehicle): boolean {
    let r: Vehicle | undefined = v;
    for (let k = 0; k < 4 && r && r.attachedTo !== undefined; k++) r = s.vehicles.find(x => x.id === r!.attachedTo);
    return !!this.me && !!r?.drive && r.drive.by === this.me;
  }

  /** farmers on foot (src/walk): a name tag (not for yourself) and their emotes above the head */
  walkTags: { user: string; x: number; y: number; z: number; self: boolean }[] = [];
  /** A speech bubble over someone's head (the porch uncle, walk/uncle.ts). */
  bubble: { text: string; x: number; y: number; z: number; shout?: boolean } | null = null;
  /** 🧭 the machine the farmer is being guided to (ui/fleet.ts): a marker bobs over it */
  nav: { x: number; y: number } | null = null;
  /** the row the straight-line assist holds (ui/autosteer.ts): a faint line along it on the field */
  guide: { a: { x: number; y: number }; b: { x: number; y: number } } | null = null;
  private guideMesh: Mesh | null = null;
  /** vehicle being hand-driven: chase camera behind it (§1a.2) */
  chase: number | null = null;
  prevPose = new Map<number, { x: number; y: number; dx: number; dy: number; sp: number }>();
  alpha = 1;
  private sky: Sky;
  /** How dark it is now: 0 day … 1 night (from the sky). */
  get night() { return this.sky.state.night; }
  private terrain: Terrain;
  private fields: Fields3D;
  private props: Props3D;
  private weather: Weather3D;
  private clouds: Clouds3D;
  private particles: Particles3D;
  private keep: Keepsakes3D;
  private house: House3D;
  private decor: Decor3D;
  private animals: Animals3D;
  private plants: Plants3D;
  private mud: Mud3D;
  /** tyre marks where machines have driven (tracks3d.ts) */
  private tracks: Tracks;
  private vobjs = new Map<number, VehicleObj>();
  /** per machine: where its ground roughness was last looked up (refreshed every couple of metres) */
  private rough = new Map<number, { x: number; y: number; r: number }>();
  private roughAt(s: GameState, id: number, x: number, y: number): number {
    const c = this.rough.get(id);
    if (c && (c.x - x) * (c.x - x) + (c.y - y) * (c.y - y) < 4) return c.r;
    const r = ROUGH[surfaceAt(s, x, y).kind];
    this.rough.set(id, { x, y, r });
    return r;
  }
  /** A machine hit something (bump event): jolt its body on the springs. */
  /** A crash this phone drove into: show the machine falling apart now (net/predict.ts). */
  predictWreck(id: number, fling: { nx: number; ny: number }) {
    const v = this.state().vehicles.find(x => x.id === id), o = this.vobjs.get(id);
    if (v && o) { o.predictWreck(v, this.pose(v).dir, fling); this.dirty = true; }
  }
  /** Where a machine's blown engine lies (sim/engine.ts), if it is out. */
  engineSpot(v: { id: number }) { return this.vobjs.get(v.id)?.engineSpot() ?? null; }
  kick(id: number, strength: number) { this.vobjs.get(id)?.kick(strength); this.dirty = true; }
  /** a bit of a crashed machine hits the ground (for the clonk) */
  onVehicleClonk: ((id: number, x: number, y: number, strength: number) => void) | null = null;
  private ring = selectionRing();
  /** full-screen multiply quad for the time-of-day grade */
  private grade = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform vec3 uCol; void main() { gl_FragColor = vec4(uCol, 1.0); }',
    uniforms: { uCol: { value: new Color('#ffffff') } },
    depthTest: false, depthWrite: false, toneMapped: false, transparent: true,
    blending: CustomBlending, blendSrc: DstColorFactor, blendDst: ZeroFactor,
  }));
  private fieldFrame = new Group();
  private t0 = performance.now();
  private lastFrame = performance.now();
  // graphics quality ladder (quality.ts; §2: hold 60 fps on phones): grass, shadows, then resolution
  private maxPr: number;
  pr: number;
  readonly quality: QualityLadder;
  /** the last rAF drew nothing (idle), so the next frame time says nothing about speed */
  private gap = true;
  /** premium screen effects (post.ts), made the first time one is on */
  private post: Post | null = null;
  private gradeSrgb = new Color();
  /** how wet the screen's glass looks (raindrops.ts): follows the rain, dries slowly */
  private rainShown = 0;
  /** the effects in use this frame: the player's switches, limited by the quality step (auto: glow, grade,
   *  miniature and raindrops on the two finest steps, soft shading on the finest only; best: all; battery: none) */
  get fxNow(): PostFx {
    const q = this.quality, mode = q.mode;
    const top = mode === 'best' || q.level >= LADDER.length - 1, high = mode === 'best' || q.level >= LADDER.length - 2;
    const on = !TEST_MODE && mode !== 'battery' && high;
    return { ao: on && top && settings.fxAo, bloom: on && settings.fxBloom, grade: on && settings.fxGrade, tilt: on && settings.fxTilt, look: settings.fxLook,
      drops: on && settings.fxDrops ? this.rainShown : 0, still: settings.reduceMotion };
  }
  /** tests and screenshots: force parts of the season/weather look */
  lookOverride: Partial<import('./seasonlook').Look> = {};
  /** the valley floor's brightness (terrain.ts; debug and screenshots) */
  readonly groundTone = GROUND_U.uTone;
  /** frames per second over the last second */
  fps = 60;
  /** last frame's draw calls and triangles (debug) */
  get stats() { const i = this.renderer.info.render; return { calls: i.calls, tris: i.triangles, pr: this.pr, fps: this.fps, level: this.quality.level, mode: this.quality.mode }; }
  private fpsN = 0; private fpsT = performance.now();
  private testFrame = 0;
  /** headset mode (xr.ts): the farm as a model on your table */
  readonly xr: XRMode;
  /** a tap in the headset (a machine, else the map point) */
  onXrTap: ((vehicle: number | null, x: number, y: number) => void) | null = null;
  /** the headset view began / ended */
  onXr: ((on: boolean) => void) | null = null;
  private eye = new Vector3();
  private rc = new Raycaster();

  constructor(readonly canvas: HTMLCanvasElement, private state: () => GameState) {
    this.renderer = new WebGLRenderer({ canvas, antialias: !TEST_MODE, powerPreference: 'high-performance', stencil: false });
    const r = this.renderer;
    r.outputColorSpace = SRGBColorSpace;
    r.toneMapping = NeutralToneMapping;
    r.shadowMap.enabled = !TEST_MODE;
    r.shadowMap.type = PCFShadowMap;
    setMaxAniso(Math.min(8, r.capabilities.getMaxAnisotropy()));
    this.maxPr = TEST_MODE ? 0.25 : Math.min(window.devicePixelRatio || 1, 2);
    let start = LADDER.length - 1;
    try { const v = Number(localStorage.getItem('ra.gfxLevel')); if (localStorage.getItem('ra.gfxLevel') !== null && Number.isFinite(v)) start = Math.min(LADDER.length - 1, v + 1); } catch { /* private mode */ }
    this.quality = new QualityLadder(settings.graphics, start);
    this.pr = this.prFor();
    if (!TEST_MODE) {
      const pmrem = new PMREMGenerator(r);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      pmrem.dispose();
    }
    this.sky = new Sky(this.scene, mobile);
    this.sky.setShadowSize(this.quality.step.shadow[mobile ? 0 : 1]);
    this.terrain = new Terrain(this.scene);
    this.fields = new Fields3D(this.scene);
    this.props = new Props3D(this.scene, mobile);
    this.weather = new Weather3D(this.scene, mobile);
    this.clouds = new Clouds3D(this.scene);
    this.particles = new Particles3D(this.scene);
    this.keep = new Keepsakes3D(this.scene);
    this.house = new House3D(this.scene);
    this.decor = new Decor3D(this.scene);
    this.animals = new Animals3D(this.scene);
    this.plants = new Plants3D(this.scene);
    this.mud = new Mud3D(this.scene);
    this.tracks = new Tracks(this.scene);
    this.scene.add(this.ring);
    const fm = new MeshBasicMaterial({ color: '#FFF7E6', transparent: true, opacity: 0.95, depthWrite: false });
    for (let i = 0; i < 4; i++) this.fieldFrame.add(new Mesh(new BoxGeometry(1, 1, 1), fm));
    this.scene.add(this.fieldFrame);
    // the grade quad sits right in front of the camera and draws last
    this.grade.frustumCulled = false; this.grade.renderOrder = 100;
    this.scene.add(this.grade);

    r.xr.enabled = true;
    this.xr = new XRMode(r, this.scene, this.cam.three, {
      vehicleOnRay: (o, d) => this.vehicleOnRay(o, d),
      tap: (v, x, y) => this.onXrTap?.(v, x, y),
      changed: on => {
        if (on) this.sky.setShadowSize(1024);
        else { this.cam.xrDist = null; this.sky.domeShown = true; setTimeout(() => { this.applyQuality(); this.resize(); }, 0); }
        this.dirty = true;
        this.onXr?.(on);
      },
    });

    this.overlay = document.createElement('canvas');
    this.overlay.className = 'world-overlay';
    canvas.after(this.overlay);
    this.octx = this.overlay.getContext('2d')!;
    this.resize();
  }

  resize() {
    if (this.renderer.xr.isPresenting) return; // the headset sets its own size (done again when it ends)
    const W = window.innerWidth, H = viewHeight();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.pr);
    this.renderer.setSize(W, H, true);
    this.overlay.width = Math.floor(W * this.dpr); this.overlay.height = Math.floor(H * this.dpr);
    this.overlay.style.width = W + 'px'; this.overlay.style.height = H + 'px';
    this.cam.setSize(W, H);
    this.dirty = true;
  }
  invalidateFields(_r?: Rect) { this.dirty = true; }
  paintCells(_fieldId: number, _cells: number[]) { this.dirty = true; }
  snapshot() {
    for (const v of this.state().vehicles) this.prevPose.set(v.id, { x: v.pos.x, y: v.pos.y, dx: v.dir.x, dy: v.dir.y, sp: v.speed });
  }
  /** a guest's own machine runs on its own clock (net/predict.ts): its last step and how far into the next */
  local: ((id: number) => { p: { x: number; y: number; dx: number; dy: number; sp: number }; a: number } | null) | null = null;
  pose(v: Vehicle): { pos: { x: number; y: number }; dir: { x: number; y: number } } {
    const L = this.local?.(v.id);
    const p = L ? L.p : this.prevPose.get(v.id), a = L ? L.a : this.alpha;
    if (!p || v.mode === 'parked') return { pos: v.pos, dir: v.dir };
    const dx = p.dx + (v.dir.x - p.dx) * a, dy = p.dy + (v.dir.y - p.dy) * a, l = Math.hypot(dx, dy) || 1;
    const dir = { x: dx / l, y: dy / l };
    const cx = v.pos.x - p.x, cy = v.pos.y - p.y;
    // hand-driven rigs: a curve (Hermite) through the tick's start and end using their speeds, so speed
    // changes smoothly between the sim's 10 Hz ticks instead of stepping — no lurch when pulling away or braking
    const hand = !!v.drive || !!(v.attachedTo !== undefined && this.state().vehicles.find(t => t.id === v.attachedTo)?.drive);
    if (hand && cx * cx + cy * cy < 25) {
      const T = TICK_S, a2 = a * a, a3 = a2 * a;
      const h10 = a3 - 2 * a2 + a, h01 = -2 * a3 + 3 * a2, h11 = a3 - a2;
      const v0x = p.dx * p.sp * T, v0y = p.dy * p.sp * T, v1x = v.dir.x * v.speed * T, v1y = v.dir.y * v.speed * T;
      return { pos: { x: p.x + h10 * v0x + h01 * cx + h11 * v1x, y: p.y + h10 * v0y + h01 * cy + h11 * v1y }, dir };
    }
    return { pos: { x: p.x + cx * a, y: p.y + cy * a }, dir };
  }
  /** The 3D world always has something moving (wind, water): render every frame. */
  get animating(): boolean { return true; }
  /** live emotes per farmer (§17.8) */
  readonly emotes = new Map<string, { e: string; at: number; until: number }>();
  emote(user: string, e: string) { const now = performance.now(); this.emotes.set(user, { e, at: now, until: now + 3000 }); this.dirty = true; }
  get ambientMotion(): boolean { return true; }
  /** chase camera look-ahead (m), eased so starting and stopping don't jerk the view */
  private ahead = -1;
  updateFollow(dt: number) {
    if (this.xr.on) return; // the headset's table follows by itself (xr.ts)
    const cam = this.cam;
    cam.tracking = this.chase !== null || this.follow !== null;
    // frame-rate independent easing: fraction of the gap closed this frame at `rate` per second
    const ease = (rate: number) => 1 - Math.exp(-dt * rate);
    if (this.chase !== null) {
      const v = this.state().vehicles.find(v => v.id === this.chase);
      if (!v) { this.chase = null; cam.chaseAz = null; return; }
      const { pos, dir } = this.pose(v);
      const want = Math.atan2(-dir.y, -dir.x);
      const fresh = cam.chaseAz === null;
      if (fresh) { cam.chaseAz = want; this.ahead = -1; }
      let d = want - cam.chaseAz!;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      cam.chaseAz! += d * ease(2.6);
      cam.chaseLook *= Math.max(0, 1 - dt * 0.8);
      // look a little ahead at speed; ease it over ~1 s so the view doesn't lurch when you pull away or brake
      this.ahead += (-1 + Math.min(3, Math.abs(v.speed) * 0.3) - this.ahead) * ease(1.2);
      const tx = pos.x + dir.x * this.ahead, ty = pos.y + dir.y * this.ahead;
      // glide after the machine (a few cm of lag at speed) instead of being bolted to it
      const k = fresh ? 1 : ease(14);
      cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k;
      cam.sync();
      return;
    }
    if (this.follow === null) {
      // walk mode: the camera trails the farmer
      const p = this.followPoint?.();
      if (!p) return;
      cam.tracking = true;
      // Settings → Reduce motion: the camera keeps up at once instead of gliding
      const far = Math.abs(p.x - cam.x) + Math.abs(p.y - cam.y) > 160, t = far || settings.reduceMotion ? 1 : ease(6);
      cam.x += (p.x - cam.x) * t; cam.y += (p.y - cam.y) * t;
      cam.sync();
      return;
    }
    const v = this.state().vehicles.find(v => v.id === this.follow);
    if (!v) { this.follow = null; cam.tracking = false; return; }
    const p = this.pose(v).pos;
    const far = Math.abs(p.x - cam.x) + Math.abs(p.y - cam.y) > 160;
    const t = far || settings.reduceMotion ? 1 : ease(5);
    cam.x += (p.x - cam.x) * t; cam.y += (p.y - cam.y) * t;
    cam.sync();
  }
  vehicleAt(sx: number, sy: number): number | null {
    let best: number | null = null, bd = Math.max(24, this.cam.k * 3.2);
    for (const v of this.state().vehicles) {
      const { pos } = this.pose(v);
      if (!this.cam.inFront(pos.x, pos.y, 1.5)) continue;
      const [x, y] = this.cam.toScreen(pos.x, pos.y, 1.5);
      const d = Math.hypot(x - sx, y - sy);
      if (d < bd) { bd = d; best = v.id; }
    }
    return best;
  }
  /** The machine a world ray hits first (headset taps). */
  vehicleOnRay(o: Vector3, d: Vector3): { id: number; dist: number } | null {
    this.rc.set(o, d); this.rc.camera = this.cam.three; // (machines carry sprites)
    const s = this.state(), c = new Vector3();
    let best: { id: number; dist: number } | null = null;
    for (const v of s.vehicles) {
      const obj = this.vobjs.get(v.id), p = this.pose(v).pos;
      if (!obj) continue;
      const r = MACHINES[v.model].length * 0.75 + 1;
      if (this.rc.ray.distanceSqToPoint(c.set(p.x, 1.5, p.y)) > r * r) continue;
      const h = this.rc.intersectObject(obj.root, true)[0];
      if (h && (!best || h.distance < best.dist)) best = { id: v.id, dist: h.distance };
    }
    return best;
  }
  fieldAt(x: number, y: number): number | null {
    for (const f of this.state().fields) {
      const r = f.rect;
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return f.num;
    }
    return null;
  }

  /** the pixel ratio for the current step (never below 0.75 of a CSS pixel) */
  private prFor() { return TEST_MODE ? this.maxPr : Math.max(Math.min(this.maxPr, 0.75), this.maxPr * this.quality.step.res); }
  private applyQuality() {
    const pr = this.prFor();
    if (Math.abs(pr - this.pr) > 0.01) { this.pr = pr; this.resize(); }
    this.sky.setShadowSize(this.quality.step.shadow[mobile ? 0 : 1]);
    try { localStorage.setItem('ra.gfxLevel', String(this.quality.level)); } catch { /* private mode */ }
    this.dirty = true;
  }
  private adapt(frameMs: number) {
    if (TEST_MODE) return;
    const mode = settings.graphics as GraphicsMode;
    if (mode !== this.quality.mode) { this.quality.setMode(mode); if (this.quality.changed) this.applyQuality(); }
    if (this.gap) { this.gap = false; return; }
    if (this.quality.frame(frameMs)) this.applyQuality();
  }
  /** Call once per animation frame: draws when something changed (and, in battery saver, at most 30 times a second). */
  frame(now: number) {
    // the headset wants a picture every frame it asks for (a skipped one flickers)
    if (this.xr.on) { this.render(); return; }
    if (!this.dirty) { this.gap = true; return; }
    if (!TEST_MODE && now - this.lastFrame < targetMs(this.quality.mode) - 4) return;
    this.render();
  }

  render() {
    const now = performance.now();
    const frameMs = now - this.lastFrame, dt = Math.min(0.1, frameMs / 1000);
    this.lastFrame = now;
    if (!this.xr.on) this.adapt(frameMs);
    this.fpsN++;
    if (now - this.fpsT > 1000) { this.fps = Math.round(this.fpsN * 1000 / (now - this.fpsT)); this.fpsN = 0; this.fpsT = now; }
    this.dirty = false;
    const t = (now - this.t0) / 1000;
    const s = this.state();
    const cam = this.cam;
    // headset: the table says where the farm is; the headset places the camera itself
    const fv = this.xr.on && this.follow !== null ? s.vehicles.find(v => v.id === this.follow) : undefined;
    const xs = this.xr.on ? this.xr.update(dt, fv ? this.pose(fv).pos : null) : null;
    if (xs) { cam.x = xs.cx; cam.y = xs.cy; cam.xrDist = HALF * 2 * xs.s; }
    else { cam.update(dt); cam.sync(); }
    const eye = xs ? cam.three.getWorldPosition(this.eye) : cam.three.position;
    // test mode: the camera stays live (taps and screen positions work), the picture updates ≤ 2 × a second
    if (TEST_MODE && !xs) {
      if (now - this.testFrame < 500) { this.dirty = true; return; }
      this.testFrame = now;
    }

    // sky, light, fog
    const look = { ...lookOf(s.farmId, s.clock.day, s.clock.minute), ...this.lookOverride };
    applyLook(look);
    this.sky.update(s.clock.minute, cam.x, cam.y, eye, this.chase !== null ? 70 : cam.dist * 0.9, look, 1 - settings.nightDark);
    const day = this.sky.state;
    // passthrough: your room is the sky
    this.sky.domeShown = !(xs && this.xr.mr);
    // cloud shadows, wind, puddles (atmos.ts); the lightest steps drop cloud shadows, the two lightest the lamp halos
    applyAtmos(atmosOf(look, day.night), t, this.sky.fog.color, this.quality.level > 0);
    HALOS.on = !xs && this.quality.level >= 2;
    this.renderer.toneMappingExposure = day.exposure;
    (this.grade.material as ShaderMaterial).uniforms.uCol.value.copy(day.grade).convertLinearToSRGB(); this.grade.visible = !xs && (day.grade.r < 0.995 || day.grade.b < 0.995);
    this.scene.environmentIntensity = 0.7 * (1 - day.night * 0.85);
    if (this.chase !== null) { this.sky.fog.near = 120; this.sky.fog.far = CHASE_FAR - 20; }
    else { this.sky.fog.near = cam.dist * 1.5; this.sky.fog.far = cam.dist * 6 + 700; }
    // weather (M14): fog closes in; rain and snow shorten the view a little
    { const k = 1 - 0.8 * look.fog - 0.25 * Math.max(look.rain, look.snowfall); this.sky.fog.near *= Math.max(0.12, k * k); this.sky.fog.far *= Math.max(0.25, k); }
    // headset: depth is in room metres there, and a model on a table has no haze
    if (xs) { this.sky.fog.near = 1e6; this.sky.fog.far = 2e6; }
    this.rainShown = wetStep(this.rainShown, look.rain, dt);
    this.weather.update(t, look.rain, look.snowfall, cam.x, cam.y, this.chase !== null ? 60 : cam.dist, this.renderer.getPixelRatio());
    // zoomed right out: a thin cloud layer drifts below the camera (keeps drawing while it shows)
    if (this.clouds.update(t, !TEST_MODE && !xs && this.chase === null && this.quality.level > 0, cam.zoom, eye, cam.x, cam.y,
      day.sunDir, day.night, look.overcast, this.sky.fog.color, look.rain)) this.dirty = true;
    this.terrain.update(t, day, look.rain);
    if (this.chase !== null) {
      // grass patch centred ahead of the driver (the half behind the camera is wasted), slightly thinner
      const p = cam.three.position, fx = cam.x - p.x, fy = cam.y - p.z, n = Math.hypot(fx, fy) || 1;
      this.props.update(t, dt, day.night, cam.dist, cam.x + fx / n * 34, cam.y + fy / n * 34, 0.72 * this.quality.step.grass);
    } else this.props.update(t, dt, day.night, TEST_MODE ? 9999 : cam.dist, cam.x, cam.y, xs ? 0.3 : this.quality.step.grass);
    this.fields.setTime(t, Math.min(420, cam.dist * 1.6 + 80));
    // low chase camera looks across the crop: fewer shell layers, far less overdraw
    this.fields.setLayers(TEST_MODE ? 0 : xs ? 8 : this.chase !== null ? 9 : 14);
    for (const f of s.fields) this.fields.sync(fieldView(s, f));
    this.keep.sync(s, Date.now());
    this.house.sync(s);
    this.decor.sync(s);
    this.animals.sync(s); this.animals.update(Date.now());
    this.plants.sync(s); this.plants.update(Date.now());
    this.mud.sync(s);
    // the straight-line assist's row: a thin pale ribbon over the soil, edge to edge
    if (this.guide) {
      if (!this.guideMesh) {
        const g = new PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2);
        this.guideMesh = new Mesh(g, new MeshBasicMaterial({ color: '#FFF7E0', transparent: true, opacity: 0.38, depthWrite: false }));
        this.guideMesh.renderOrder = 2; this.scene.add(this.guideMesh);
      }
      const { a, b } = this.guide, len = Math.hypot(b.x - a.x, b.y - a.y);
      const m = this.guideMesh;
      m.visible = true;
      m.position.set((a.x + b.x) / 2, 0.14, (a.y + b.y) / 2);
      m.rotation.y = Math.atan2(-(b.y - a.y), b.x - a.x);
      m.scale.set(len, 1, 0.16);
    } else if (this.guideMesh) this.guideMesh.visible = false;

    // vehicles
    const seen = new Set<number>();
    // tyre marks: not in battery saver, on the two lightest quality steps or in tests
    const marks = !TEST_MODE && this.quality.mode !== 'battery' && (this.quality.mode === 'best' || this.quality.level >= 2);
    const tNow = performance.now(), snow = SEASON_U.uSnow.value;
    const extra: ExtraPoint[] = [];
    const tip = new Vector3();
    for (const v of s.vehicles) {
      seen.add(v.id);
      let o = this.vobjs.get(v.id);
      if (!o || o.model !== v.model) {
        if (o) { this.scene.remove(o.root); o.dispose(); }
        o = new VehicleObj(v.model); this.vobjs.set(v.id, o); this.scene.add(o.root);
        const vid = v.id; o.onClonk = st => { const p = this.pose(v).pos; this.onVehicleClonk?.(vid, p.x, p.y, st); };
      }
      const p = this.pose(v);
      // the pipe points at what it pours into: a trailer alongside, else the silo
      const into = v.pipe?.to ? s.vehicles.find(x => x.id === v.pipe!.to) : undefined;
      const aim = into ? { ...this.pose(into).pos, z: 1.8 } : SILO_TOP;
      o.crew(crewOf(s, v), v.rider ? farmerCrew(v.rider) : null);
      o.update(v, p.pos, p.dir, dt, day.night, aim, this.roughAt(s, v.id, p.pos.x, p.pos.y));
      if (marks) this.tracks.lay(s, v, o.tyres, p.pos, p.dir, tNow, snow);
      o.near(eye);
      // grain stream from the pipe into the silo (§23 Unload)
      const piping = v.pipe ? v.pipe.to !== undefined : v.mode === 'unloading';
      if (v.kind === 'harvester' && piping && v.tank && v.tank.litres > 0 && o.pipeTipWorld(tip)) {
        const col = new Color(GOODS[v.tank.good as GoodId]?.colour ?? '#E8C35A'), dark = col.clone().multiplyScalar(0.72);
        const ax = tip.x, ay = tip.z, az = tip.y, bx = aim.x, by = aim.y, bz = aim.z;
        const cx = (ax + bx) / 2, cy = (ay + by) / 2, cz = Math.max(az, bz) + 3;
        for (let i = 0; i < 80; i++) {
          const u = ((i / 80) + t * 1.3) % 1;
          const x = (1 - u) ** 2 * ax + 2 * (1 - u) * u * cx + u * u * bx;
          const y = (1 - u) ** 2 * ay + 2 * (1 - u) * u * cy + u * u * by;
          const z = (1 - u) ** 2 * az + 2 * (1 - u) * u * cz + u * u * bz;
          const j = Math.sin(i * 7.3) * 0.18;
          extra.push({ x: x + j, y: y - j, z, size: 0.3 + (i % 3) * 0.07, color: i % 3 ? col : dark, alpha: 1 });
        }
      }
      // stuck in the mud with the gas on: wet clods fly off the back of the wheels
      if (o.spinning) {
        const d = p.dir, back = o.spinning > 0 ? -1 : 1, L = MACHINES[v.model].length;
        const mud = new Color('#4A3322'), wet = new Color('#6B4E33');
        for (let i = 0; i < 46; i++) {
          const u = ((i / 46) + t * 2.2 + (i % 2) * 0.37) % 1;
          const side = (i % 2 ? 1 : -1) * (0.9 + (i % 5) * 0.12);
          const ox = p.pos.x + d.x * back * L * 0.3 - d.y * side, oy = p.pos.y + d.y * back * L * 0.3 + d.x * side;
          const reach = u * (3.5 + (i % 4) * 0.6) * Math.abs(o.spinning);
          extra.push({ x: ox + d.x * back * reach, y: oy + d.y * back * reach, z: 0.3 + Math.sin(u * Math.PI) * (1.3 + (i % 3) * 0.3), size: 0.18 + (i % 3) * 0.06, color: i % 3 ? mud : wet, alpha: 1 - u * 0.6 });
        }
      }
      // a tow rope: sagging while slack, a straight line when it's pulling
      if (v.tow) {
        const tg = s.vehicles.find(x => x.id === v.tow!.to);
        if (tg) {
          const q = this.pose(tg).pos, a = p.pos;
          const dist = Math.hypot(q.x - a.x, q.y - a.y), sag = Math.min(0.85, Math.max(0.03, (v.tow.len - dist) * 0.35 + 0.03));
          const rope = new Color('#3B2A1A');
          for (let i = 0; i <= 30; i++) {
            const u = i / 30;
            extra.push({ x: a.x + (q.x - a.x) * u, y: a.y + (q.y - a.y) * u, z: 0.95 - Math.sin(u * Math.PI) * sag, size: 0.11, color: rope, alpha: 1 });
          }
        }
      }
      // grain pouring from the silo into a trailer that is being loaded — or tipped from the trailer into the silo
      if ((v.kind === 'trailer' || v.kind === 'pickup') && (v.loading || v.tipping)) {
        const g = (v.loading ?? v.tipping)!.good;
        const col = new Color(GOODS[g]?.colour ?? '#E8C35A'), dark = col.clone().multiplyScalar(0.72);
        const up = !!v.tipping;
        // a pickup's tub sits behind its cab, and lower than a trailer's
        const pk = v.kind === 'pickup', tx = pk ? p.pos.x + p.dir.x * PICKUP_BED.at : p.pos.x, ty = pk ? p.pos.y + p.dir.y * PICKUP_BED.at : p.pos.y;
        const ax = up ? tx : SILO_TOP.x, ay = up ? ty : SILO_TOP.y, az = up ? (pk ? 1.1 : 1.6) : SILO_TOP.z;
        const bx = up ? SILO_TOP.x : tx, by = up ? SILO_TOP.y : ty, bz = up ? SILO_TOP.z : pk ? 1.0 : 1.4;
        const cx = (ax + bx) / 2, cy = (ay + by) / 2, cz = Math.max(az, bz) + 1.5;
        for (let i = 0; i < 70; i++) {
          const u = ((i / 70) + t * 1.5) % 1;
          const x = (1 - u) ** 2 * ax + 2 * (1 - u) * u * cx + u * u * bx;
          const y = (1 - u) ** 2 * ay + 2 * (1 - u) * u * cy + u * u * by;
          const z = (1 - u) ** 2 * az + 2 * (1 - u) * u * cz + u * u * bz;
          const j = Math.sin(i * 7.3) * 0.16;
          extra.push({ x: x + j, y: y - j, z, size: 0.28 + (i % 3) * 0.06, color: i % 3 ? col : dark, alpha: 1 });
        }
      }
    }
    for (const [id, o] of this.vobjs) if (!seen.has(id)) { this.scene.remove(o.root); o.dispose(); this.vobjs.delete(id); }
    this.tracks.frame(tNow, marks);

    // selection
    const sel = this.selectedVehicle != null ? s.vehicles.find(v => v.id === this.selectedVehicle) : null;
    this.ring.visible = !!sel;
    if (sel) { const p = this.pose(sel).pos; this.ring.position.set(p.x, 0.15, p.y); this.ring.scale.setScalar(1 + Math.sin(t * 4) * 0.05); }
    const sf = this.selectedField != null ? s.fields.find(f => f.num === this.selectedField) : null;
    this.fieldFrame.visible = !!sf;
    if (sf) {
      const r = sf.rect, pad = 1.6, th = 0.5, hgt = 0.35 + Math.sin(t * 3) * 0.08;
      const parts: [number, number, number, number][] = [
        [r.x + r.w / 2, r.y - pad, r.w + pad * 2 + th, th], [r.x + r.w / 2, r.y + r.h + pad, r.w + pad * 2 + th, th],
        [r.x - pad, r.y + r.h / 2, th, r.h + pad * 2], [r.x + r.w + pad, r.y + r.h / 2, th, r.h + pad * 2],
      ];
      this.fieldFrame.children.forEach((m, i) => { const [x, y, w, h] = parts[i]; m.position.set(x, hgt / 2, y); m.scale.set(w, hgt, h); });
    }

    // particles
    // (headset: one eye's picture, and depth in room metres)
    const eyeH = xs ? this.renderer.xr.getCamera().cameras[0]?.viewport.w || 1800 : this.renderer.domElement.height;
    const pxScale = eyeH / (2 * Math.tan((cam.three.fov / 2) * Math.PI / 180)) / (xs ? xs.s : 1);
    this.particles.update(this.fx, extra, pxScale, 0.35 + 0.65 * (1 - day.night * 0.8), { color: this.sky.fog.color, near: this.sky.fog.near, far: this.sky.fog.far });

    const fx = this.fxNow;
    if (xs) { this.renderer.render(this.scene, cam.three); return; }
    if (anyFx(fx)) {
      this.post ??= new Post(this.renderer, mobile ? 2 : 4);
      this.gradeSrgb.copy(day.grade).convertLinearToSRGB();
      const gv = this.grade.visible; this.grade.visible = false;
      this.post.render(this.scene, cam.three, fx, this.gradeSrgb, day.night);
      this.grade.visible = gv;
    } else this.renderer.render(this.scene, cam.three);
    this.drawOverlay(s);
  }

  /** A polaroid of what the camera sees now: 480×360 JPEG with a white frame and the caption. */
  photo(caption: string): string {
    this.renderer.render(this.scene, this.cam.three);        // the drawing buffer is only valid right after a render
    const src = this.renderer.domElement;
    const W = 480, H = 360, M = 18, B = 58;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d')!;
    x.fillStyle = '#FFFDF6'; x.fillRect(0, 0, W, H);
    const iw = W - M * 2, ih = H - M - B, sr = src.width / src.height, dr = iw / ih;
    let sw = src.width, sh = src.height, sx = 0, sy = 0;
    if (sr > dr) { sw = src.height * dr; sx = (src.width - sw) / 2; } else { sh = src.width / dr; sy = (src.height - sh) / 2; }
    x.drawImage(src, sx, sy, sw, sh, M, M, iw, ih);
    x.fillStyle = '#4A3A28'; x.textAlign = 'center'; x.font = 'bold 20px sans-serif';
    x.fillText(caption.slice(0, 46), W / 2, H - 24, W - 30);
    return c.toDataURL('image/jpeg', 0.7);
  }

  private drawOverlay(s: GameState) {
    const ctx = this.octx, cam = this.cam, dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cam.W, cam.H);
    // Settings → Text size scales the field and place names too
    const fs = Math.round(Math.max(10, Math.min(15, 9 + cam.zoom * 2.5)) * settings.textScale);
    ctx.font = `700 ${fs}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // field labels
    for (const f of s.fields) {
      const cx = f.rect.x + f.rect.w / 2, cy = f.rect.y + f.rect.h / 2;
      if (!cam.inFront(cx, cy, 1)) continue;
      const d = Math.hypot(cx - cam.three.position.x, cy - cam.three.position.z);
      if (d > cam.dist * 3.2) continue;
      const [sx, sy] = cam.toScreen(cx, cy, 1);
      if (sx < -60 || sy < -30 || sx > cam.W + 60 || sy > cam.H + 30) continue;
      // field sign (§17.2): who sowed it and when, and how far it has grown
      const ready = f.state === 'READY' || f.state === 'GRASS_READY';
      const growing = f.owned && !!f.crop && !ready && f.growth < 1 && f.state.startsWith('GROW');
      const near = cam.zoom >= 0.8;
      const team = isParcel(s, f);
      const text = team ? `🤝 F${f.num} · ${near ? TEAM_NAME[s.team!.kind].name : 'Team'}`
        : !f.owned ? (near ? `F${f.num} · ${fmt(f.price)}` : `F${f.num}`)
        : ready ? `F${f.num} · ✨ ready`
        : near && f.sownBy && growing ? `F${f.num} · 🌱 ${f.sownBy} · D${f.sownDay}`
        : `F${f.num} · Ours`;
      const noted = f.owned && s.presence?.notes.some(n => !n.done && n.field === f.num);
      pill(ctx, sx, sy, noted ? `📌 ${text}` : text, team ? '#D4A72C' : f.owned ? (f.sownBy && growing ? colourFor(f.sownBy) : s.flag.colour) : PAL.outline, fs);
      if (growing && near) {
        const w = Math.max(36, ctx.measureText(text).width * 0.6), y = sy + fs * 1.15;
        ctx.fillStyle = 'rgba(255,247,230,0.94)'; ctx.beginPath(); ctx.roundRect(sx - w / 2, y - 3, w, 6, 3); ctx.fill();
        ctx.fillStyle = '#5BAA45'; ctx.beginPath(); ctx.roundRect(sx - w / 2, y - 3, w * Math.max(0.05, f.growth), 6, 3); ctx.fill();
      }
    }
    if (cam.zoom < 1.6) {
      ctx.font = `800 ${fs + 1}px -apple-system, "Segoe UI", Roboto, sans-serif`;
      for (const p of POIS) {
        const cx = p.rect.x + p.rect.w / 2, cy = p.rect.y + p.rect.h / 2;
        if (!cam.inFront(cx, cy, 18)) continue;
        const [sx, sy] = cam.toScreen(cx, cy, 18);
        if (sx < -80 || sy < -30 || sx > cam.W + 80 || sy > cam.H + 30) continue;
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(62,47,34,0.85)'; ctx.lineJoin = 'round'; ctx.strokeText(p.name, sx, sy);
        ctx.fillStyle = '#FFF7E6'; ctx.fillText(p.name, sx, sy);
      }
    }
    // whose keepsake is whose, close up on the porch (§17.2)
    if (cam.zoom >= 2) for (const k of this.keep.spots) {
      if (!cam.inFront(k.x, k.y, 1.6)) continue;
      const [x, y] = cam.toScreen(k.x, k.y, 1.8);
      if (x < -40 || y < -20 || x > cam.W + 40 || y > cam.H + 20) continue;
      ctx.font = `700 11px -apple-system, "Segoe UI", Roboto, sans-serif`;
      const label = k.recent ? `${k.who} ✨` : k.who;
      const w = ctx.measureText(label).width + 10;
      ctx.fillStyle = colourFor(k.who); ctx.beginPath(); ctx.roundRect(x - w / 2, y - 8, w, 16, 8); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(label, x, y + 0.5);
    }
    // name tags and tank gauges
    ctx.font = `700 ${Math.round(Math.max(10, Math.min(13, 8 + cam.zoom * 2)))}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    for (const v of s.vehicles) {
      const { pos } = this.pose(v);
      const def = MACHINES[v.model];
      const top = v.kind === 'harvester' ? 5.6 : 4;
      if (!cam.inFront(pos.x, pos.y, top)) continue;
      const [x, y] = cam.toScreen(pos.x, pos.y, top);
      if (x < -50 || y < -30 || x > cam.W + 50 || y > cam.H + 30) continue;
      let yy = y - 10;
      // fill gauges: only over the machine you drive and what it tows (the rest show them on their card)
      const cap = def.tank ?? def.capacity ?? def.hopper ?? 0;
      const lit = v.tank?.litres ?? 0;
      if (cap > 0 && cap < 1e8 && v.tank && (def.hopper ? lit < cap * 0.999 : lit > 0) && this.mine(s, v)) {
        const w = 34, f = Math.min(1, lit / cap);
        ctx.fillStyle = '#FFF7E6'; ctx.strokeStyle = '#8A6A45'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.roundRect(x - w / 2, yy - 4, w, 8, 4); ctx.fill(); ctx.stroke();
        ctx.fillStyle = def.hopper ? (f <= 0.1 ? '#F06B5A' : def.tool === 'spreader' ? '#4FA3D9' : '#6CC24A') : f >= 1 ? '#F06B5A' : '#E8C35A';
        ctx.beginPath(); ctx.roundRect(x - w / 2 + 1.5, yy - 2.5, (w - 3) * f, 5, 2.5); ctx.fill();
        yy -= 16;
      }
      // stuck in a mud hole: a red tag says so, from far away
      if (v.mud?.stuck) {
        const txt = '🪢 Stuck!', w = ctx.measureText(txt).width + 14;
        ctx.fillStyle = '#C0392B';
        ctx.beginPath(); ctx.roundRect(x - w / 2, yy - 9, w, 18, 9); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.fillText(txt, x, yy + 0.5);
        yy -= 20;
      }
      // a name only on a machine someone is using right now: driving it, or a hired job / fetch run they started
      const who = v.drive?.by ?? (v.user && (v.errand || s.jobs.some(j => (j.tractor === v.id || j.implement === v.id) && j.phase !== 'manual')) ? v.user : undefined);
      if (who && v.id !== this.chase) {
        const w = ctx.measureText(who).width + 12;
        ctx.fillStyle = colourFor(who);
        ctx.beginPath(); ctx.roundRect(x - w / 2, yy - 9, w, 18, 9); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.fillText(who, x, yy + 0.5);
        yy -= 20;
      }
      // emotes (§17.8) pop above the machine the farmer is driving for 3 s
      const em = v.drive ? this.emotes.get(v.drive.by) : undefined;
      if (em && em.until > performance.now()) {
        const k = Math.min(1, (em.until - performance.now()) / 400), size = 26 * (0.6 + 0.4 * Math.min(1, (performance.now() - em.at) / 200));
        ctx.save(); ctx.globalAlpha = k; ctx.font = `${Math.round(size)}px sans-serif`; ctx.fillText(em.e, x, yy - 6 - (performance.now() - em.at) / 120); ctx.restore();
      }
    }
    for (const f of this.walkTags) {
      if (!cam.inFront(f.x, f.y, f.z + 2)) continue;
      const [x, y] = cam.toScreen(f.x, f.y, f.z + 2);
      if (x < -50 || y < -30 || x > cam.W + 50 || y > cam.H + 30) continue;
      let yy = y - 6;
      if (!f.self) {
        const w = ctx.measureText(f.user).width + 12;
        ctx.fillStyle = colourFor(f.user);
        ctx.beginPath(); ctx.roundRect(x - w / 2, yy - 9, w, 18, 9); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.fillText(f.user, x, yy + 0.5);
        yy -= 20;
      }
      const em = this.emotes.get(f.user);
      if (em && em.until > performance.now()) {
        const k = Math.min(1, (em.until - performance.now()) / 400), size = 26 * (0.6 + 0.4 * Math.min(1, (performance.now() - em.at) / 200));
        ctx.save(); ctx.globalAlpha = k; ctx.font = `${Math.round(size)}px sans-serif`; ctx.fillText(em.e, x, yy - 6 - (performance.now() - em.at) / 120); ctx.restore();
      }
    }
    if (this.bubble) this.drawBubble(ctx, this.bubble);
    if (this.nav) this.drawNav(ctx, this.nav);
    this.fx.drawText(ctx, cam);
  }

  /** 🧭 Screen direction (radians: 0 = right, clockwise) of the way from (x, y) to (tx, ty) on the ground —
   *  what the HUD compass (ui/navhud.ts) points along; null when they're on the same spot. */
  screenAngle(x: number, y: number, tx: number, ty: number): number | null {
    const cam = this.cam, dx = tx - x, dy = ty - y, l = Math.hypot(dx, dy);
    if (l < 0.01) return null;
    const [ax, ay] = cam.toScreen(x, y, 0), [bx, by] = cam.toScreen(x + dx / l * 3, y + dy / l * 3, 0);
    return Math.hypot(bx - ax, by - ay) < 1e-6 ? null : Math.atan2(by - ay, bx - ax);
  }
  /** 🧭 A marker bobbing over the machine the farmer is being guided to (the compass is on the HUD). */
  private drawNav(ctx: CanvasRenderingContext2D, n: NonNullable<WorldRenderer['nav']>) {
    const cam = this.cam;
    if (!cam.inFront(n.x, n.y, 3)) return;
    const [mx, my] = cam.toScreen(n.x, n.y, 3);
    if (mx < 0 || my < 0 || mx > cam.W || my > cam.H) return;
    const bob = Math.sin(performance.now() / 1000 * 4) * 5, y = my - 22 + bob, size = 13;
    ctx.save(); ctx.translate(mx, y);
    ctx.beginPath(); ctx.moveTo(0, size); ctx.lineTo(-size * 0.75, -size * 0.7); ctx.lineTo(0, -size * 0.35); ctx.lineTo(size * 0.75, -size * 0.7); ctx.closePath();
    ctx.fillStyle = '#FF7A1A'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.stroke(); ctx.fill();
    ctx.restore();
  }

  /** A white speech bubble with a tail, over the speaker; long lines wrap. */
  private drawBubble(ctx: CanvasRenderingContext2D, b: { text: string; x: number; y: number; z: number; shout?: boolean }) {
    const cam = this.cam;
    if (!cam.inFront(b.x, b.y, b.z)) return;
    let [x, y] = cam.toScreen(b.x, b.y, b.z);
    // a shout shakes a little
    if (b.shout) { const t = performance.now(); x += Math.sin(t * 0.09) * 1.6; y += Math.cos(t * 0.07) * 1.2; }
    if (x < -200 || y < -100 || x > cam.W + 200 || y > cam.H + 100) return;
    ctx.save();
    ctx.font = `${b.shout ? '800 18px' : '600 15px'} "Noto Sans Gujarati", "Gujarati Sangam MN", "Shruti", "Nirmala UI", -apple-system, "Segoe UI", Roboto, sans-serif`;
    const maxW = Math.min(240, cam.W * 0.6), lines: string[] = [];
    let cur = '';
    for (const w of b.text.split(' ')) {
      const t = cur ? cur + ' ' + w : w;
      if (cur && ctx.measureText(t).width > maxW) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    const lh = b.shout ? 25 : 21, w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 24, h = lines.length * lh + 14;
    const bx = Math.max(6, Math.min(cam.W - w - 6, x - w / 2)), by = y - h - 16;
    ctx.fillStyle = b.shout ? '#FFF3E8' : '#FFFFFF'; ctx.strokeStyle = b.shout ? '#D2452F' : 'rgba(62,47,34,0.5)'; ctx.lineWidth = b.shout ? 3 : 1.5;
    ctx.beginPath(); ctx.roundRect(bx, by, w, h, 14);
    ctx.moveTo(x - 8, by + h - 0.5); ctx.lineTo(x, by + h + 12); ctx.lineTo(x + 8, by + h - 0.5);
    ctx.fill(); ctx.stroke();
    // cover the line where the tail joins the bubble
    ctx.fillStyle = b.shout ? '#FFF3E8' : '#FFFFFF';
    ctx.fillRect(x - 6, by + h - 3, 12, 4.5);
    // shouting: little burst lines either side
    if (b.shout) {
      ctx.strokeStyle = '#D2452F'; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
      for (const [sx, dir] of [[bx - 4, -1], [bx + w + 4, 1]] as const) for (const k of [-1, 0, 1]) {
        ctx.beginPath(); ctx.moveTo(sx, by + h / 2 + k * 9); ctx.lineTo(sx + dir * 9, by + h / 2 + k * 14); ctx.stroke();
      }
    }
    ctx.fillStyle = b.shout ? '#A42A17' : '#3E2F22'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    lines.forEach((l, i) => ctx.fillText(l, bx + w / 2, by + 7 + lh * (i + 0.5)));
    ctx.restore();
  }
}

export function fmt(n: number): string {
  return Math.round(n).toLocaleString('en-US').replace(/,/g, ' ');
}

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, edge: string, fs: number) {
  const w = ctx.measureText(text).width + fs * 1.1, h = fs * 1.7;
  ctx.fillStyle = 'rgba(255,247,230,0.94)';
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2); ctx.fill();
  ctx.strokeStyle = edge; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = PAL.text; ctx.fillText(text, x, y + 0.5);
}
