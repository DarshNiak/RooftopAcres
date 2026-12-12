// Shop preview (M-shop): a small separate 3D view that shows a machine on a turntable, like a farming
// game's vehicle store, plus still thumbnails of every machine for the list. It uses the same models and
// materials as the farm (VehicleObj), but its own renderer, scene and lights, and is thrown away on close.
import {
  AmbientLight, Box3, CircleGeometry, DirectionalLight, Group, HemisphereLight, Mesh, MeshStandardMaterial, NeutralToneMapping,
  PerspectiveCamera, PMREMGenerator, Scene, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { VehicleObj } from './vehicles3d';

const thumbs = new Map<string, string>();

export class ShopPreview {
  readonly canvas = document.createElement('canvas');
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private cam = new PerspectiveCamera(32, 1, 0.1, 200);
  private turn = new Group();
  private obj: VehicleObj | null = null;
  private model = '';
  private raf = 0;
  private last = 0;
  private w = 320; private h = 200;
  private dead = false;

  constructor() {
    this.canvas.className = 'pv-canvas';
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    const r = this.renderer;
    r.outputColorSpace = SRGBColorSpace; r.toneMapping = NeutralToneMapping; r.toneMappingExposure = 1.05;
    r.setClearColor(0x000000, 0);
    // soft studio reflections so paint, glass and chrome read as they do on the farm
    const pm = new PMREMGenerator(r); this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose();
    this.scene.add(new HemisphereLight('#FFF6DD', '#7E8A5A', 1.35), new AmbientLight('#ffffff', 0.35));
    const sun = new DirectionalLight('#FFF1D0', 2.1); sun.position.set(6, 10, 7); this.scene.add(sun);
    const fill = new DirectionalLight('#BFD8FF', 0.6); fill.position.set(-7, 4, -6); this.scene.add(fill);
    const base = new Mesh(new CircleGeometry(1, 48), new MeshStandardMaterial({ color: '#D9CBA6', roughness: 0.95 }));
    base.rotation.x = -Math.PI / 2; base.position.y = -0.02; base.name = 'base';
    this.scene.add(base, this.turn);
  }

  private fit(size: { w: number; h: number }) {
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(size.w, size.h, false);
    this.cam.aspect = size.w / size.h; this.cam.updateProjectionMatrix();
  }

  private load(model: string) {
    if (this.model === model && this.obj) return;
    if (this.obj) this.turn.remove(this.obj.root);
    this.obj = new VehicleObj(model);
    this.model = model;
    this.turn.add(this.obj.root);
    this.turn.rotation.y = 0;
    // the farm's contact shadow and headlight pool are flat planes: not wanted on the turntable
    const flat: Mesh[] = [];
    this.obj.root.traverse(o => { if ((o as Mesh).isMesh && (o as Mesh).geometry.type === 'PlaneGeometry') flat.push(o as Mesh); });
    for (const m of flat) m.removeFromParent();
    const box = new Box3().setFromObject(this.obj.root);
    const size = box.getSize(new Vector3()), c = box.getCenter(new Vector3());
    this.obj.root.position.set(-c.x, 0, -c.z);
    const r = Math.hypot(size.x, size.y, size.z) / 2;
    const base = this.scene.getObjectByName('base') as Mesh;
    base.scale.setScalar(Math.max(size.x, size.z) * 0.62 + 0.4);
    // back off until the bounding sphere fits both ways, then look slightly down from the front-right
    const v = (this.cam.fov * Math.PI) / 360, hh = Math.atan(Math.tan(v) * this.cam.aspect);
    const dist = (r * 1.08) / Math.sin(Math.min(v, hh));
    const dir = new Vector3(0.78, 0.42, 0.62).normalize();
    this.cam.position.copy(dir.multiplyScalar(dist)).add(new Vector3(0, size.y * 0.4, 0));
    this.cam.lookAt(0, size.y * 0.4, 0);
  }

  /** Show a machine on the turntable (the canvas goes live). */
  show(model: string, size = { w: this.w, h: this.h }) {
    this.w = size.w; this.h = size.h;
    this.fit(size);
    this.load(model);
    this.renderer.render(this.scene, this.cam);
    if (!this.raf && !this.dead) this.loop(performance.now());
  }

  private loop = (now: number) => {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000); this.last = now;
    if (!this.canvas.isConnected) return;              // the sheet is redrawing: wait
    this.turn.rotation.y += dt * 0.55;
    this.renderer.render(this.scene, this.cam);
  };

  /** A still picture of a machine, cached for the session. */
  thumb(model: string): string {
    const hit = thumbs.get(model);
    if (hit) return hit;
    const keepModel = this.model, keepRot = this.turn.rotation.y;
    const t = { w: 240, h: 150 };
    this.fit(t);
    this.load(model);
    this.turn.rotation.y = 0.35;
    this.renderer.render(this.scene, this.cam);
    const url = this.canvas.toDataURL('image/png');
    thumbs.set(model, url);
    // put the live view back
    this.fit({ w: this.w, h: this.h });
    if (keepModel) { this.load(keepModel); this.turn.rotation.y = keepRot; }
    return url;
  }

  dispose() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
