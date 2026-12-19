// Headset mode (Quest MR / VR, step 1): the farm as a model on your table.
//
// The farm stays in metres and the player is scaled up instead (xrtable.ts): the headset camera and the
// controllers hang under a "dolly" scaled by s. Mixed reality (passthrough) when the headset offers it,
// else VR with a plain floor. Grip (or pinch) and drag moves the farm, two hands zoom and turn it,
// a quick trigger press taps what the ray points at, A/X puts the table in front of you again, B/Y leaves.
// Everything drawn here uses its own small shaders, so the table's edge clipping never cuts it.
import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Group, Line, Matrix4, Mesh, Plane,
  PlaneGeometry, Quaternion, Raycaster, ShaderMaterial, SphereGeometry, SRGBColorSpace, Vector3, type PerspectiveCamera, type Scene,
  type Texture, type WebGLRenderer, CircleGeometry,
} from 'three';
import {
  clampState, edgePlanes, grab, HALF, headsetKind, pinch, placeFor, S_START, sticks, yawOf, realToWorld, type TableState, type V3,
} from './xrtable';

export type XRKind = 'immersive-ar' | 'immersive-vr';

/** what the farm needs from the headset: where things are, and what a tap does */
export interface XRHooks {
  /** the machine a world ray hits first, if any */
  vehicleOnRay(origin: Vector3, dir: Vector3): { id: number; dist: number } | null;
  /** a tap on the farm: a machine, else the ground point (map x, y) */
  tap(vehicle: number | null, x: number, y: number): void;
  /** the session began / ended (the page puts its own view back) */
  changed(on: boolean): void;
}

const uiVert = `varying vec2 vUv; varying vec3 vN;
void main() { vUv = uv; vN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const uiFrag = `uniform vec3 uCol; uniform float uOp; uniform float uLit; uniform sampler2D uMap; uniform float uTex; varying vec2 vUv; varying vec3 vN;
void main() {
  vec4 t = uTex > 0.5 ? texture2D(uMap, vUv) : vec4(1.0);
  float l = 1.0;
  if (uLit > 0.5) { vec3 n = normalize(vN); l = 0.55 + 0.45 * max(n.y, 0.0) + 0.12 * abs(n.z); }
  gl_FragColor = linearToOutputTexel(vec4(uCol * t.rgb * l, t.a * uOp));
}`;
/** a plain unclipped material (sRGB colours, no lights) for the table, the rays and the buttons */
function uiMat(col: string, o: { op?: number; lit?: boolean; map?: Texture; depthTest?: boolean } = {}) {
  const m = new ShaderMaterial({
    vertexShader: uiVert, fragmentShader: uiFrag, transparent: (o.op ?? 1) < 1 || !!o.map, side: DoubleSide,
    depthTest: o.depthTest ?? true, toneMapped: false,
    uniforms: { uCol: { value: new Color(col) }, uOp: { value: o.op ?? 1 }, uLit: { value: o.lit ? 1 : 0 }, uMap: { value: o.map ?? null }, uTex: { value: o.map ? 1 : 0 } },
  });
  return m;
}
/** a little sign: text on a rounded card */
function sign(lines: string[], w: number, h: number, bg = 'rgba(255,250,238,0.94)', fg = '#3A2A18'): Mesh {
  const c = document.createElement('canvas'), px = 512, py = Math.round(px * h / w);
  c.width = px; c.height = py;
  const x = c.getContext('2d')!;
  x.fillStyle = bg; x.beginPath(); x.roundRect(4, 4, px - 8, py - 8, py * 0.22); x.fill();
  x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  let fs = Math.min(py * 0.62 / lines.length, px * 0.09);
  x.font = `600 ${fs}px system-ui, sans-serif`;
  // shrink to fit the widest line
  const wide = Math.max(...lines.map(l => x.measureText(l).width));
  if (wide > px * 0.9) { fs *= px * 0.9 / wide; x.font = `600 ${fs}px system-ui, sans-serif`; }
  lines.forEach((l, i) => x.fillText(l, px / 2, py * (i + 0.5) / lines.length));
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace;
  return new Mesh(new PlaneGeometry(w, h), uiMat('#ffffff', { map: t }));
}

interface Hand {
  c: Group;
  src: XRInputSource | null;
  sel: boolean; sqz: boolean;
  /** where the press started, how long ago, whether it has turned into a drag */
  start: Vector3; t0: number; moved: boolean;
  prev: Vector3;
  ray: Line; dot: Mesh;
  /** buttons last frame (A/X, B/Y) */
  a: boolean; b: boolean;
}

export class XRMode {
  readonly dolly = new Group();
  /** the table's frame (real metres) placed on the farm: the base, rim and buttons hang here */
  private tableRoot = new Group();
  private st: TableState | null = null;
  private kind: XRKind | null = null;
  private hands: Hand[] = [];
  private planes = [0, 1, 2, 3].map(() => new Plane());
  private floor: Mesh;
  private stand: Mesh;
  private exitBtn: Mesh;
  private label: Mesh | null = null;
  private labelKey = '';
  private ray = new Raycaster();
  private head = new Vector3();
  private headYaw = 0;
  private placeNext = true;
  private session: XRSession | null = null;

  constructor(private renderer: WebGLRenderer, private scene: Scene, private camera: PerspectiveCamera, private hooks: XRHooks) {
    this.dolly.visible = false;
    this.tableRoot.matrixAutoUpdate = false; this.tableRoot.visible = false;
    scene.add(this.dolly, this.tableRoot);
    // the table: a block of soil under the farm and a wooden rim around it
    const t = HALF * 2;
    const base = new Mesh(new BoxGeometry(t - 0.002, 0.05, t - 0.002), uiMat('#5B4030', { lit: true }));
    base.position.y = -0.026;
    const rimM = uiMat('#8A5A34', { lit: true });
    for (const [x, z, w, d] of [[0, HALF + 0.008, t + 0.032, 0.016], [0, -HALF - 0.008, t + 0.032, 0.016], [HALF + 0.008, 0, 0.016, t], [-HALF - 0.008, 0, 0.016, t]]) {
      const r = new Mesh(new BoxGeometry(w, 0.06, d), rimM); r.position.set(x, -0.022, z); this.tableRoot.add(r);
    }
    this.tableRoot.add(base);
    // VR only: a floor and a stand under the table (MR has your real room)
    this.floor = new Mesh(new CircleGeometry(4, 48), uiMat('#9AA38C', { lit: true }));
    this.floor.rotation.x = -Math.PI / 2;
    this.dolly.add(this.floor);
    this.stand = new Mesh(new BoxGeometry(t * 0.8, 1, t * 0.8), uiMat('#6E4A2E', { lit: true }));
    this.tableRoot.add(this.stand);
    // leave: a button on the front edge, and a help card beside it
    this.exitBtn = sign(['✕  Leave'], 0.16, 0.055, 'rgba(60,40,24,0.92)', '#FFF6E6');
    this.exitBtn.position.set(0.25, 0.03, HALF + 0.06); this.exitBtn.rotation.x = -0.9;
    const help = sign(['Grip + drag: move  ·  both grips: zoom & turn', 'Trigger: tap  ·  A/X: table here  ·  B/Y: leave'], 0.42, 0.07);
    help.position.set(-0.11, 0.03, HALF + 0.06); help.rotation.x = -0.9;
    this.tableRoot.add(this.exitBtn, help);

    for (let i = 0; i < 2; i++) {
      const c = renderer.xr.getController(i);
      const g = new BufferGeometry(); g.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 0, -1], 3));
      const ray = new Line(g, uiMat('#FFF3D6', { op: 0.7 })); ray.visible = false;
      const dot = new Mesh(new SphereGeometry(0.006, 10, 8), uiMat('#FFFFFF'));
      dot.visible = false;
      c.add(ray); this.dolly.add(c); this.scene.add(dot);
      const h: Hand = { c, src: null, sel: false, sqz: false, start: new Vector3(), t0: 0, moved: false, prev: new Vector3(), ray, dot, a: false, b: false };
      c.addEventListener('connected', e => { h.src = (e as unknown as { data: XRInputSource }).data; ray.visible = true; });
      c.addEventListener('disconnected', () => { h.src = null; h.sel = h.sqz = false; ray.visible = false; dot.visible = false; });
      const down = () => { if (!h.sel && !h.sqz) { h.start.copy(c.position); h.prev.copy(c.position); h.t0 = performance.now(); h.moved = false; } };
      c.addEventListener('selectstart', () => { down(); h.sel = true; });
      c.addEventListener('squeezestart', () => { down(); h.sqz = true; });
      c.addEventListener('selectend', () => { h.sel = false; if (!h.sqz) this.release(h, true); });
      c.addEventListener('squeezeend', () => { h.sqz = false; if (!h.sel) this.release(h, false); });
      this.hands.push(h);
    }
  }

  get on() { return this.session !== null; }
  get mr() { return this.kind === 'immersive-ar'; }
  /** the table now (null outside the headset) */
  get table() { return this.on ? this.st : null; }

  /** What this browser can do: passthrough MR, else VR, else nothing. */
  static async supported(): Promise<XRKind | null> {
    const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
    if (!xr) return null;
    const ok = async (m: XRSessionMode) => { try { return await xr.isSessionSupported(m); } catch { return false; } };
    return headsetKind(navigator.userAgent, await ok('immersive-ar'), await ok('immersive-vr'));
  }

  /** Enter the headset. Call straight from the button's click (the browser wants the tap). */
  start(kind: XRKind, at: { x: number; y: number }): Promise<void> {
    const xr = (navigator as Navigator & { xr?: XRSystem }).xr!;
    const req = xr.requestSession(kind, { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking'] });
    return req.then(async s => {
      const r = this.renderer;
      r.xr.setReferenceSpaceType('local-floor');
      r.xr.setFramebufferScaleFactor(0.85);
      await r.xr.setSession(s);
      r.xr.setFoveation(1);
      this.session = s; this.kind = kind;
      this.st = { cx: at.x, cy: at.y, s: S_START, rot: 0, place: { x: 0, y: 0.8, z: -0.6, yaw: 0 } };
      this.placeNext = true;
      this.dolly.add(this.camera);
      this.dolly.visible = true; this.tableRoot.visible = true;
      this.floor.visible = this.stand.visible = kind === 'immersive-vr';
      if (kind === 'immersive-ar') r.setClearColor(0x000000, 0);
      s.addEventListener('end', () => this.ended());
      this.hooks.changed(true);
    });
  }
  /** Leave the headset (the page view comes back). */
  stop() { void this.session?.end(); }

  private ended() {
    this.session = null;
    this.dolly.remove(this.camera);
    this.camera.position.set(0, 0, 0); this.camera.quaternion.identity(); this.camera.scale.set(1, 1, 1);
    this.camera.updateMatrix();
    this.dolly.visible = false; this.tableRoot.visible = false;
    for (const h of this.hands) { h.sel = h.sqz = false; h.dot.visible = false; }
    if (this.label) this.label.visible = false;
    this.renderer.clippingPlanes = [];
    this.renderer.setClearColor(0x000000, 1);
    this.hooks.changed(false);
  }

  /** A grip or trigger let go: a quick press that didn't move is a tap. */
  private release(h: Hand, trigger: boolean) {
    if (!this.st || h.moved || !trigger || performance.now() - h.t0 > 700) return;
    const hit = this.pick(h);
    if (hit?.exit) { this.stop(); return; }
    if (hit) this.hooks.tap(hit.vehicle, hit.x, hit.y);
  }

  /** The controller's ray in the world. */
  private worldRay(h: Hand) {
    h.c.updateMatrixWorld(true);
    const o = new Vector3().setFromMatrixPosition(h.c.matrixWorld);
    const d = new Vector3(0, 0, -1).transformDirection(h.c.matrixWorld);
    return { o, d };
  }
  /** What the ray points at: the leave button, a machine on the table, or the ground on the table. */
  private pick(h: Hand): { exit?: boolean; vehicle: number | null; x: number; y: number; at: Vector3 } | null {
    if (!this.st) return null;
    const { o, d } = this.worldRay(h);
    this.ray.set(o, d);
    const b = this.ray.intersectObject(this.exitBtn, false)[0];
    if (b) return { exit: true, vehicle: null, x: 0, y: 0, at: b.point };
    let g: Vector3 | null = null;
    if (d.y < -1e-4) { const k = -o.y / d.y; g = o.clone().addScaledVector(d, k); }
    const v = this.hooks.vehicleOnRay(o, d);
    const onTable = (p: Vector3) => this.planes.every(pl => pl.distanceToPoint(p) >= -0.5);
    if (v) { const at = o.clone().addScaledVector(d, v.dist); if (onTable(at)) return { vehicle: v.id, x: at.x, y: at.z, at }; }
    if (g && onTable(g)) return { vehicle: null, x: g.x, y: g.z, at: g };
    return null;
  }

  /** A name card floating over what was tapped (world point), or none. */
  setLabel(text: string | null, at?: { x: number; y: number; z: number }) {
    if (!text || !at) { if (this.label) this.label.visible = false; this.labelKey = ''; return; }
    if (text !== this.labelKey) {
      if (this.label) { this.scene.remove(this.label); this.label.geometry.dispose(); }
      this.label = sign([text], 0.16, 0.04); this.label.renderOrder = 20;
      this.scene.add(this.label); this.labelKey = text;
    }
    this.label!.visible = this.on;
    this.label!.userData.at = at;
  }

  /** Once a frame while in the headset, before drawing: read the hands, move the farm, place everything. */
  update(dt: number): TableState | null {
    const st0 = this.st;
    if (!this.on || !st0) return null;
    const r = this.renderer, frame = r.xr.getFrame(), ref = r.xr.getReferenceSpace();
    const pose = frame && ref ? frame.getViewerPose(ref) : null;
    if (pose) {
      const p = pose.transform.position, q = pose.transform.orientation;
      this.head.set(p.x, p.y, p.z);
      const f = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(q.x, q.y, q.z, q.w));
      this.headYaw = yawOf(f.x, f.z);
      if (this.placeNext) { this.st = { ...st0, place: placeFor(this.head, this.headYaw) }; this.placeNext = false; }
    }
    let st = this.st!;
    // buttons and sticks
    let left: [number, number] = [0, 0], right: [number, number] = [0, 0];
    for (const h of this.hands) {
      const gp = h.src?.gamepad;
      if (!gp) continue;
      const ax: [number, number] = [gp.axes[2] ?? 0, gp.axes[3] ?? 0];
      if (h.src!.handedness === 'left') left = ax; else right = ax;
      const a = !!gp.buttons[4]?.pressed, b = !!gp.buttons[5]?.pressed;
      if (a && !h.a) this.placeNext = true;
      if (b && !h.b) { this.stop(); }
      h.a = a; h.b = b;
    }
    // B/Y may have ended the session right here (some browsers fire 'end' at once): nothing more to place
    if (!this.on) return null;
    st = sticks(st, left, right, this.headYaw, dt);
    // hands holding the farm
    const held = this.hands.filter(h => (h.sel || h.sqz) && h.src);
    for (const h of held) if (!h.moved && h.c.position.distanceTo(h.start) > 0.015) h.moved = true;
    const P = (v: Vector3): V3 => ({ x: v.x, y: v.y, z: v.z });
    if (held.length === 2) st = pinch(st, P(held[0].prev), P(held[1].prev), P(held[0].c.position), P(held[1].c.position));
    else if (held.length === 1 && held[0].moved) st = grab(st, P(held[0].prev), P(held[0].c.position));
    for (const h of held) h.prev.copy(h.c.position);
    this.st = st = clampState(st);
    this.place(st);
    // rays: as long as what they point at
    for (const h of this.hands) {
      if (!h.src) continue;
      const hit = this.pick(h);
      const len = hit ? h.c.getWorldPosition(new Vector3()).distanceTo(hit.at) / st.s : 0.6;
      h.ray.scale.set(1, 1, len);
      h.dot.visible = !!hit;
      if (hit) { h.dot.position.copy(hit.at); h.dot.scale.setScalar(st.s); }
    }
    if (this.label?.visible && this.label.userData.at) {
      const a = this.label.userData.at as { x: number; y: number; z: number };
      this.label.position.set(a.x, a.z + 0.05 * st.s, a.y);
      this.label.scale.setScalar(st.s);
      this.label.lookAt(realToWorld(st, this.head).x, realToWorld(st, this.head).y, realToWorld(st, this.head).z);
    }
    // the headset camera's depth range is in room metres
    this.camera.near = 0.02; this.camera.far = 80;
    return st;
  }

  /** Put the dolly, the table and the edge clipping where the state says. */
  private place(st: TableState) {
    const d = this.dolly, k = st.s;
    const rr = st.rot - st.place.yaw, c = Math.cos(rr), s = Math.sin(rr);
    d.position.set(st.cx - (st.place.x * c + st.place.z * s) * k, -st.place.y * k, st.cy - (-st.place.x * s + st.place.z * c) * k);
    d.rotation.set(0, rr, 0); d.scale.setScalar(k);
    d.updateMatrixWorld(true);
    // table frame → farm: the table stays put in the room while the farm turns under it
    const m = new Matrix4().compose(new Vector3(st.cx, 0, st.cy), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), st.rot), new Vector3(k, k, k));
    this.tableRoot.matrix.copy(m);
    // the stand reaches from the floor to under the table
    this.stand.scale.y = Math.max(0.05, st.place.y - 0.05); this.stand.position.y = -0.05 - this.stand.scale.y / 2;
    this.tableRoot.matrixWorldNeedsUpdate = true;
    this.tableRoot.updateMatrixWorld(true);
    edgePlanes(st).forEach(([nx, nz, cst], i) => this.planes[i].set(new Vector3(nx, 0, nz), cst));
    this.renderer.clippingPlanes = this.planes;
  }
}
