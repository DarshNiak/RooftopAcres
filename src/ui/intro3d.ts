// The opening shot (every start, about 8 s): a sunrise fly-in over a small low-poly farm, a tractor on the
// lane, chimney smoke, drifting clouds, then the title. Its own renderer and scene, thrown away when done.
// Tap anywhere to skip. Nothing here touches the game, so a failure just means no intro.
import { viewHeight } from '../viewport';
import {
  AmbientLight, BoxGeometry, Color, ConeGeometry, CylinderGeometry, DirectionalLight, Fog, Group, HemisphereLight, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, NeutralToneMapping, PerspectiveCamera, PlaneGeometry, Scene, SphereGeometry, SRGBColorSpace, Vector3, WebGLRenderer,
  type BufferGeometry,
} from 'three';
import { VehicleObj } from '../render/vehicles3d';
import { GAME_NAME } from '../config';
import type { Vehicle } from '../sim/state';

const DURATION = 8.2;           // seconds until the fade-out starts
const FADE = 0.7;

const std = (c: string, rough = 0.9) => new MeshStandardMaterial({ color: c, roughness: rough });
const mesh = (g: BufferGeometry, c: string, x: number, y: number, z: number) => { const m = new Mesh(g, std(c)); m.position.set(x, y, z); return m; };
const ease = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }

/** quadratic bezier through three keyframes: smooth, with no stop in the middle */
const bez = (a: Vector3, b: Vector3, c: Vector3, t: number) =>
  new Vector3().copy(a).multiplyScalar((1 - t) * (1 - t)).addScaledVector(b, 2 * (1 - t) * t).addScaledVector(c, t * t);

function tree(x: number, z: number, s: number): Group {
  const g = new Group();
  g.add(mesh(new CylinderGeometry(0.25 * s, 0.35 * s, 1.6 * s, 6), '#6B4329', 0, 0.8 * s, 0));
  g.add(mesh(new ConeGeometry(1.5 * s, 3.2 * s, 7), '#4E9A45', 0, 3.0 * s, 0));
  g.add(mesh(new ConeGeometry(1.1 * s, 2.4 * s, 7), '#5BAA45', 0, 4.4 * s, 0));
  g.position.set(x, 0, z);
  return g;
}

function build(scene: Scene) {
  const r = rng(7);
  const ground = new Mesh(new PlaneGeometry(600, 600), std('#7DB85A'));
  ground.rotation.x = -Math.PI / 2; scene.add(ground);
  // the patchwork of fields
  const fields: [number, number, number, number, string][] = [
    [30, -30, 46, 30, '#E3BE4F'], [30, 8, 46, 26, '#8A5A33'], [-4, -52, 52, 26, '#6FB04A'], [-62, -26, 40, 34, '#D9A441'],
    [-62, 18, 40, 28, '#7A4F2D'], [70, -64, 36, 26, '#9BCB5A'], [76, 30, 36, 40, '#E3BE4F'],
  ];
  for (const [x, z, w, d, c] of fields) {
    const f = mesh(new BoxGeometry(w, 0.15, d), c, x, 0.08, z); scene.add(f);
    for (let i = -w / 2 + 2; i < w / 2; i += 3) { const row = mesh(new BoxGeometry(0.45, 0.2, d - 1), shade(c, -0.12), x + i, 0.12, z); scene.add(row); }
  }
  // the farmyard + lane
  scene.add(mesh(new BoxGeometry(60, 0.12, 30), '#C9B488', -4, 0.06, 4));
  scene.add(mesh(new BoxGeometry(400, 0.14, 7), '#B8A88A', 0, 0.07, 24));
  scene.add(mesh(new BoxGeometry(7, 0.14, 300), '#B8A88A', -70, 0.07, 0));
  // house
  const house = new Group();
  house.add(mesh(new BoxGeometry(11, 4, 7), '#EFDDB6', 0, 2, 0));
  const roof = mesh(new ConeGeometry(8.4, 3.6, 4), '#B55A3C', 0, 5.8, 0); roof.rotation.y = Math.PI / 4; roof.scale.set(1, 1, 0.68); house.add(roof);
  house.add(mesh(new BoxGeometry(1.1, 2.2, 0.2), '#6B4329', 0, 1.1, 3.55));
  for (const x of [-3.6, -1.8, 1.8, 3.6]) house.add(mesh(new BoxGeometry(1.1, 1.1, 0.12), '#A9D3E6', x, 2.3, 3.55));
  house.add(mesh(new BoxGeometry(0.9, 2.6, 0.9), '#8E5B45', 3, 6.6, -0.6));
  house.add(mesh(new BoxGeometry(12, 0.3, 2.2), '#B08355', 0, 0.15, 4.6));       // porch
  scene.add(house);
  // barn, silo, shed
  const barn = new Group();
  barn.add(mesh(new BoxGeometry(13, 6.5, 9), '#C8463A', 0, 3.25, 0));
  const br = mesh(new ConeGeometry(10.4, 4, 4), '#7A8691', 0, 8.5, 0); br.rotation.y = Math.PI / 4; br.scale.set(1, 1, 0.74); barn.add(br);
  barn.add(mesh(new BoxGeometry(4.6, 4.6, 0.2), '#F3E6C8', 0, 2.3, 4.55));
  barn.position.set(-19, 0, -7); scene.add(barn);
  const silo = new Group();
  silo.add(mesh(new CylinderGeometry(2.4, 2.4, 13, 14), '#DADDE0', 0, 6.5, 0));
  silo.add(mesh(new ConeGeometry(2.7, 2.6, 14), '#AEB5BA', 0, 14.2, 0));
  silo.position.set(-30, 0, -5); scene.add(silo);
  scene.add(mesh(new BoxGeometry(8, 3.4, 6), '#9C6C47', 16, 1.7, -8));
  // fence along the yard
  for (let x = -34; x <= 22; x += 3) scene.add(mesh(new BoxGeometry(0.2, 1.2, 0.2), '#8A6A45', x, 0.6, 17));
  scene.add(mesh(new BoxGeometry(58, 0.15, 0.12), '#A07F55', -6, 0.95, 17));
  // hay bales
  for (let i = 0; i < 5; i++) { const b = mesh(new CylinderGeometry(0.9, 0.9, 1.4, 12), '#E0C35A', 20 + i * 3.1, 0.9, -19 + (i % 2) * 2); b.rotation.z = Math.PI / 2; scene.add(b); }
  // trees, kept off the yard
  for (let i = 0; i < 70; i++) {
    const x = -140 + r() * 280, z = -120 + r() * 200;
    if (Math.abs(x + 4) < 36 && z > -16 && z < 26) continue;
    if (fields.some(([fx, fz, w, d]) => Math.abs(x - fx) < w / 2 + 2 && Math.abs(z - fz) < d / 2 + 2)) continue;
    scene.add(tree(x, z, 0.8 + r() * 0.8));
  }
  // clouds
  const clouds: Group[] = [];
  for (let i = 0; i < 7; i++) {
    const c = new Group();
    for (let k = 0; k < 4; k++) { const p = new Mesh(new SphereGeometry(3 + r() * 2.5, 10, 8), new MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.92, fog: false })); p.position.set(k * 3.6 - 5, r() * 1.2, r() * 2); p.scale.y = 0.55; c.add(p); }
    c.position.set(-120 + r() * 240, 38 + r() * 14, -90 + r() * 120);
    scene.add(c); clouds.push(c);
  }
  // chimney smoke
  const smoke: Mesh[] = [];
  for (let i = 0; i < 8; i++) { const m = new Mesh(new SphereGeometry(0.5, 8, 6), new MeshStandardMaterial({ color: '#F4F1EA', roughness: 1, transparent: true, opacity: 0.6 })); scene.add(m); smoke.push(m); }
  // the tractor on the lane
  const tractor = new VehicleObj('t_mid');
  const flat: Mesh[] = [];
  tractor.root.traverse(o => { if ((o as Mesh).isMesh && (o as Mesh).geometry.type === 'PlaneGeometry') flat.push(o as Mesh); });
  for (const m of flat) m.removeFromParent();
  tractor.root.scale.setScalar(1.25);
  scene.add(tractor.root);
  return { clouds, smoke, tractor };
}

const fakeTractor = { mode: 'driving', lowered: false } as unknown as Vehicle;

function shade(hex: string, amt: number): string {
  const c = new Color(hex); c.offsetHSL(0, 0, amt); return `#${c.getHexString()}`;
}

/** Plays the intro over the page; resolves when it has finished or been skipped. */
export function playIntro(parent: HTMLElement): Promise<void> {
  return new Promise(done => {
    let renderer: WebGLRenderer;
    const canvas = document.createElement('canvas');
    try { renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); } catch { return done(); }
    renderer.outputColorSpace = SRGBColorSpace; renderer.toneMapping = NeutralToneMapping;
    const pr = Math.min(window.devicePixelRatio || 1, 1.75);
    renderer.setPixelRatio(pr);

    const root = document.createElement('div');
    root.className = 'intro';
    root.innerHTML = `<div class="intro-title"><h1>${GAME_NAME}</h1><p>A Game by RTE</p></div><button class="intro-skip" type="button">Tap to skip</button>`;
    canvas.className = 'intro-canvas';
    root.prepend(canvas);
    parent.append(root);

    const scene = new Scene();
    const sky = new Color('#F6C9A0');
    scene.background = sky; scene.fog = new Fog(sky, 90, 420);
    const hemi = new HemisphereLight('#FFE3C0', '#7E8A5A', 1.0);
    const amb = new AmbientLight('#ffffff', 0.25);
    const sun = new DirectionalLight('#FFC58A', 2.2); sun.position.set(-60, 14, 40);
    scene.add(hemi, amb, sun);
    const w = build(scene);
    const cam = new PerspectiveCamera(48, 1, 0.5, 800);
    const resize = () => { const W = window.innerWidth, H = viewHeight(); renderer.setSize(W, H, false); cam.aspect = W / H; cam.fov = W / H < 0.8 ? 62 : 48; cam.updateProjectionMatrix(); };
    resize(); window.addEventListener('resize', resize);

    // camera path: high and far → low and close to the porch
    const P: [Vector3, Vector3, Vector3] = [new Vector3(-95, 62, 105), new Vector3(-40, 14, 72), new Vector3(-9, 6.2, 36)];
    const L: [Vector3, Vector3, Vector3] = [new Vector3(0, 0, 0), new Vector3(-6, 4, 0), new Vector3(0, 5.2, 0)];
    const dawn = new Color('#F6C9A0'), day = new Color('#A9DBF5');
    const sunLow = new Color('#FFB36B'), sunHigh = new Color('#FFF1D0');

    let raf = 0, t0 = 0, lastNow = 0, ended = false;
    const finish = () => {
      if (ended) return; ended = true;
      cancelAnimationFrame(raf);
      root.classList.add('out');
      setTimeout(() => {
        window.removeEventListener('resize', resize);
        scene.traverse(o => { const m = o as Mesh; if (m.isMesh) { m.geometry.dispose(); (Array.isArray(m.material) ? m.material : [m.material]).forEach(x => x.dispose()); } });
        renderer.dispose(); root.remove(); done();
      }, 450);
    };
    root.addEventListener('pointerdown', e => { e.stopPropagation(); finish(); });
    root.addEventListener('click', e => e.stopPropagation());

    const frame = (now: number) => {
      if (ended) return;
      if (!t0) { t0 = now; lastNow = now - 16; }
      const t = (now - t0) / 1000, dt = Math.min(0.1, Math.max(0.001, (now - lastNow) / 1000)); lastNow = now;
      const u = ease(Math.min(1, t / DURATION));
      const sunUp = ease(Math.min(1, t / 6));
      cam.position.copy(bez(P[0], P[1], P[2], u));
      const look = bez(L[0], L[1], L[2], u);
      cam.position.y += Math.sin(t * 0.9) * 0.15;
      cam.lookAt(look);
      sky.copy(dawn).lerp(day, sunUp); (scene.fog as Fog).color.copy(sky);
      sun.color.copy(sunLow).lerp(sunHigh, sunUp);
      sun.position.set(-60, 14 + 42 * sunUp, 40);
      hemi.intensity = 0.9 + 0.5 * sunUp;
      for (const c of w.clouds) { c.position.x += 0.6 * 0.016; if (c.position.x > 130) c.position.x = -130; }
      w.smoke.forEach((m, i) => {
        const k = ((t * 0.35 + i / w.smoke.length) % 1);
        m.position.set(3 + k * 5, 8 + k * 9, -0.6 - k * 2); m.scale.setScalar(0.6 + k * 2.2);
        (m.material as MeshStandardMaterial).opacity = 0.55 * (1 - k);
      });
      // the tractor drives left→right along the lane, a little rocking on its tyres
      const tx = lerp(-55, 14, Math.min(1, t / (DURATION + 1)));
      // VehicleObj.update places it and rolls the wheels with the distance travelled
      w.tractor.update(fakeTractor, { x: tx, y: 24 }, { x: 1, y: 0 }, dt, 0, { x: 0, y: 0 });
      renderer.render(scene, cam);
      // title: fades in around 4 s, holds; the whole screen fades after DURATION
      root.style.setProperty('--title', String(Math.max(0, Math.min(1, (t - 3.8) / 1.3))));
      if (t > 1.2) root.classList.add('skipshown');
      if (t >= DURATION + FADE) return finish();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  });
}
