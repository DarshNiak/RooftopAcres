// The farmer in 3D: a chunky, round little character in your colour, animated by hand (no skeleton):
// a bouncy hop on every step that squashes on landing and stretches going up, loose floppy arms that
// swing wide and overshoot, legs that blur when running, a forward lean when sprinting and a lean into
// turns, a wobble when you stop dead, and when left alone a breathing bob, a look round and a stretch.
// About 2.5k triangles in nine small meshes.
import { BoxGeometry, CapsuleGeometry, Color, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { colored } from '../render/props3d';
import { RUN_SPEED } from './walker';

const skinMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
/** Merge a group's own meshes into one vertex-coloured mesh: one draw call per moving part. */
function bake(g: Group) {
  const own = g.children.filter((c): c is Mesh => (c as Mesh).isMesh);
  if (!own.length) return;
  const geos = own.map(m => {
    m.updateMatrix();
    const geo = m.geometry.clone().applyMatrix4(m.matrix);
    return colored(geo, '#' + (m.material as MeshStandardMaterial).color.getHexString());
  });
  for (const m of own) g.remove(m);
  const merged = new Mesh(mergeGeometries(geos), skinMat);
  merged.castShadow = true;
  g.add(merged);
}

const mats = new Map<string, MeshStandardMaterial>();
const mat = (c: string, rough = 0.6) => { const k = c + rough; let m = mats.get(k); if (!m) { m = new MeshStandardMaterial({ color: c, roughness: rough }); mats.set(k, m); } return m; };
const part = (g: BufferGeometry, c: string, x = 0, y = 0, z = 0, rough = 0.6) => {
  const m = new Mesh(g, mat(c, rough)); m.position.set(x, y, z); m.castShadow = true; return m;
};
/** A damped spring (for floppy follow-through). */
class Spring {
  v = 0;
  constructor(public x = 0, private k = 120, private c = 9) {}
  to(target: number, dt: number) { this.v += (this.k * (target - this.x) - this.c * this.v) * dt; this.x += this.v * dt; return this.x; }
}

const SKIN = '#F2C9A0', DENIM = '#3F6EA8', BOOT = '#5A3B26', EYE = '#2A2320';

export class Farmer3D {
  readonly root = new Group();
  private bob = new Group();      // hop height + squash and stretch
  private torso = new Group();    // lean
  private head = new Group();
  private armL = new Group(); private armR = new Group();
  private legL = new Group(); private legR = new Group();
  private phase = 0; private t = 0;
  private lean = new Spring(0, 90, 7);        // low damping: a little wobble when you stop
  private roll = new Spring(0, 90, 10);
  private aL = new Spring(0, 160, 7); private aR = new Spring(0, 160, 7);   // floppy arms
  private squash = new Spring(1, 260, 12);
  private headYaw = new Spring(0, 40, 9);
  private lookAt = 0; private nextLook = 3; private stretchT = -1; private nextStretch = 12; private idleFor = 0;
  /** called on every footfall (for dust and step sounds): strength 0..1 */
  onStep: ((strength: number) => void) | null = null;

  constructor(colour: string) {
    const col = new Color(colour), hsl = { h: 0, s: 0, l: 0 }; col.getHSL(hsl);
    // dungarees: denim, unless your colour is blue too — then brown cord
    const pantsCol = hsl.h > 0.5 && hsl.h < 0.72 && hsl.s > 0.25 ? '#7A5A3C' : DENIM;
    const shirt = '#' + col.clone().lerp(new Color('#ffffff'), 0.25).getHexString(), cap = '#' + col.getHexString();
    this.root.add(this.bob); this.bob.add(this.torso);
    // body: a bean — shirt on top, dungarees below
    const body = part(new SphereGeometry(0.34, 18, 14), shirt, 0, 0.78, 0); body.scale.set(1, 1.18, 0.92);
    const pants = part(new SphereGeometry(0.35, 18, 10, 0, Math.PI * 2, Math.PI * 0.52, Math.PI * 0.48), pantsCol, 0, 0.78, 0); pants.scale.set(1, 1.18, 0.94);
    const bib = part(new BoxGeometry(0.05, 0.2, 0.26), pantsCol, 0.305, 0.93, 0);
    const straps = [-1, 1].map(k => { const m = part(new BoxGeometry(0.04, 0.22, 0.05), pantsCol, 0.27, 1.08, k * 0.11); m.rotation.z = 0.42; return m; });
    const buttons = [-1, 1].map(k => part(new SphereGeometry(0.022, 6, 4), '#E8C35A', 0.335, 1.0, k * 0.1, 0.3));
    this.torso.add(body, pants, bib, ...straps, ...buttons);
    // head: round face, button eyes, a nose, a cap with the peak forward
    this.head.position.set(0, 1.3, 0);
    const face = part(new SphereGeometry(0.27, 18, 14), SKIN);
    const eyes = [-1, 1].map(s => part(new SphereGeometry(0.038, 8, 6), EYE, 0.235, 0.04, s * 0.09, 0.3));
    const nose = part(new SphereGeometry(0.05, 8, 6), '#E9AE86', 0.27, -0.03, 0);
    const crown = part(new SphereGeometry(0.28, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), cap, 0, 0.06, 0);
    const peak = part(new CylinderGeometry(0.2, 0.2, 0.03, 16), cap, 0.2, 0.08, 0); peak.scale.set(1.1, 1, 1.15);
    const button = part(new SphereGeometry(0.035, 8, 6), cap, 0, 0.33, 0);
    this.head.add(face, ...eyes, nose, crown, peak, button);
    this.torso.add(this.head);
    // arms hang from the shoulders, legs from the hips (rotating the group swings the limb)
    for (const [g, s] of [[this.armL, 1], [this.armR, -1]] as const) {
      g.position.set(0, 1.0, s * 0.33);
      const arm = part(new CapsuleGeometry(0.075, 0.26, 4, 10), shirt, 0, -0.2, 0);
      const hand = part(new SphereGeometry(0.085, 10, 8), SKIN, 0, -0.42, 0);
      g.add(arm, hand); this.torso.add(g);
    }
    for (const [g, s] of [[this.legL, 1], [this.legR, -1]] as const) {
      g.position.set(0, 0.42, s * 0.15);
      const leg = part(new CapsuleGeometry(0.1, 0.14, 4, 10), pantsCol, 0, -0.15, 0);
      const boot = part(new SphereGeometry(0.12, 12, 8), BOOT, 0.05, -0.33, 0); boot.scale.set(1.35, 0.7, 0.95);
      g.add(leg, boot); this.bob.add(g);
    }
    for (const g of [this.torso, this.head, this.armL, this.armR, this.legL, this.legR]) bake(g);
  }

  /** Place and animate: x/y on the ground, z height (jumping), facing, speed, turn rate. */
  update(dt: number, x: number, y: number, ground: number, z: number, face: number, speed: number, turn: number, airborne: boolean, landed: number) {
    dt = Math.min(dt, 0.05);
    this.t += dt;
    const s = Math.min(1, speed / RUN_SPEED), moving = speed > 0.25;
    this.root.position.set(x, ground + z, y);
    this.root.rotation.y = -face;
    // step cycle: two footfalls per turn of the phase; faster and longer strides when running
    const prev = this.phase;
    if (moving && !airborne) this.phase += dt * Math.PI * (1.7 + 2.9 * s);
    const sw = Math.sin(this.phase);
    if (moving && !airborne && Math.floor(prev / Math.PI) !== Math.floor(this.phase / Math.PI)) this.onStep?.(0.3 + 0.7 * s);
    // hop: the body bounces up off each step (|sin| gives a bouncy, ball-like rhythm)
    const hop = moving && !airborne ? (0.035 + 0.17 * s) * Math.abs(sw) : 0;
    // squash at each footfall, stretch at the top of the hop; a big squash on landing from a jump
    let sq = moving && !airborne ? 1 - (0.1 * s) * (1 - Math.abs(sw)) + 0.07 * s * Math.abs(sw) : 1;
    if (landed > 0) this.squash.v -= 6 * landed;
    if (airborne) sq = 1.08;
    const k = this.squash.to(sq, dt);
    this.bob.position.y = hop;
    this.bob.scale.set(1 / Math.sqrt(k), k, 1 / Math.sqrt(k));
    // lean forward into speed, into turns; a spring, so stopping dead gives a little wobble
    this.torso.rotation.z = -this.lean.to(moving ? 0.06 + 0.26 * s : 0, dt);
    this.torso.rotation.x = this.roll.to(Math.max(-0.35, Math.min(0.35, turn * s * 0.09)), dt);
    // legs swing opposite; tucked up in the air
    const leg = airborne ? 0.7 : moving ? sw * (0.4 + 0.65 * s) : 0;
    this.legL.rotation.z = airborne ? 0.6 : leg; this.legR.rotation.z = airborne ? -0.2 : -leg;
    // arms: wide, loose swing against the legs, flung out sideways when running, up in the air when jumping
    this.idleFor = moving || airborne ? 0 : this.idleFor + dt;
    const amp = (k2: number) => Math.max(-1.25, Math.min(1.25, k2 * (0.9 + 0.35 * s)));
    let al = amp(-leg), ar = amp(leg), out = 0.12 + 0.45 * s;
    if (airborne) { al = ar = 2.5; out = 0.5; }
    // idle: breathe, look round now and then, and every so often a big stretch
    let breathe = 0;
    if (!moving && !airborne) {
      breathe = Math.sin(this.t * 2.2) * 0.012;
      if (this.idleFor > this.nextLook) { this.lookAt = (Math.random() - 0.5) * 1.6; this.nextLook = this.idleFor + 2 + Math.random() * 3; }
      if (this.idleFor > this.nextStretch && this.stretchT < 0) { this.stretchT = 0; this.nextStretch = this.idleFor + 14 + Math.random() * 10; }
    } else { this.lookAt = 0; this.nextLook = 2.5; this.nextStretch = 10; this.stretchT = -1; }
    if (this.stretchT >= 0) {
      this.stretchT += dt;
      const u = Math.sin(Math.min(1, this.stretchT / 1.6) * Math.PI);
      al = ar = 2.9 * u; out = 0.35 * u; breathe += 0.05 * u;
      if (this.stretchT > 1.6) this.stretchT = -1;
    }
    this.armL.rotation.z = this.aL.to(al, dt); this.armR.rotation.z = this.aR.to(ar, dt);
    this.armL.rotation.x = -out; this.armR.rotation.x = out;
    this.bob.position.y += breathe;
    this.head.rotation.y = this.headYaw.to(this.lookAt, dt);
    this.head.rotation.z = moving ? -0.08 * s + Math.sin(this.phase * 2) * 0.04 * s : 0;   // nods with the steps
  }

  setVisible(v: boolean) { this.root.visible = v; }
}
