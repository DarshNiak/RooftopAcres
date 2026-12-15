// The farmer in 3D: a chunky, round little character in your colour, animated by hand (no skeleton):
// a bouncy hop on every step that squashes on landing and stretches going up, loose floppy arms that
// swing wide and overshoot, legs that blur when running, a forward lean when sprinting and a lean into
// turns, a wobble when you stop dead, and when left alone a breathing bob, a look round and a stretch.
// About 2.5k triangles in nine small meshes.
import { BoxGeometry, CapsuleGeometry, Color, CylinderGeometry, Group, Mesh, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3, type BufferGeometry, type Object3D } from 'three';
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

/** Falling apart like a wooden doll: how long the bits fly and lie there, then how long they take to click back. */
export const SCATTER_S = 1.25, REJOIN_S = 0.55;
const easeBack = (u: number) => { const c = 1.9; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); };
interface Piece { o: Object3D; parent: Object3D; pos: Vector3; quat: Quaternion; scale: Vector3; v: Vector3; w: Vector3; r: number; from?: { pos: Vector3; quat: Quaternion } }

const SKIN = '#F2C9A0', DENIM = '#3F6EA8', BOOT = '#5A3B26', EYE = '#2A2320';
const WORK_OVERALLS = '#66704F', WORK_SHIRT = '#E6DCC4', WORK_CAP = '#B59A62';
/** The uncle on the porch step (Easter egg, walk/uncle.ts): white shirt, grey trousers, black sandals, short grey hair. */
const UNCLE = { skin: '#8A5A3C', nose: '#7A4C30', shirt: '#F4F3EE', pants: '#8592A4', shoe: '#1E1A17', hair: '#A6A49D', watch: '#D9B44A' };
const clampN = (x: number, m: number) => Math.max(-m, Math.min(m, x));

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
  /** a flying bit hits the ground (strength 0..1), and the moment it all clicks back together */
  onClonk: ((strength: number) => void) | null = null;
  onRejoin: (() => void) | null = null;
  /** where (world x, y) the bits are flying back together: the farmer stands there afterwards */
  rejoinAt: ((x: number, y: number) => void) | null = null;
  private pieces: Piece[] = [];
  private brokeT = -1; private face = 0;
  private mouth: Mesh;
  private talkA = new Spring(0.6, 70, 8);

  /** A farmer in their colour, or (look 'worker') a hired hand: plain olive overalls, a cream shirt, a khaki cap. */
  constructor(colour: string, look: 'farmer' | 'worker' | 'uncle' = 'farmer') {
    const col = new Color(colour), hsl = { h: 0, s: 0, l: 0 }; col.getHSL(hsl);
    // dungarees: denim, unless your colour is blue too — then brown cord
    const worker = look === 'worker', uncle = look === 'uncle';
    const pantsCol = uncle ? UNCLE.pants : worker ? WORK_OVERALLS : hsl.h > 0.5 && hsl.h < 0.72 && hsl.s > 0.25 ? '#7A5A3C' : DENIM;
    const shirt = uncle ? UNCLE.shirt : worker ? WORK_SHIRT : '#' + col.clone().lerp(new Color('#ffffff'), 0.25).getHexString(), cap = uncle ? UNCLE.hair : worker ? WORK_CAP : '#' + col.getHexString();
    const skin = uncle ? UNCLE.skin : SKIN, boots = uncle ? UNCLE.shoe : BOOT;
    this.root.add(this.bob); this.bob.add(this.torso);
    // body: a bean — shirt on top, dungarees below
    const body = part(new SphereGeometry(0.34, 18, 14), shirt, 0, 0.78, 0); body.scale.set(1, 1.18, 0.92);
    const pants = part(new SphereGeometry(0.35, 18, 10, 0, Math.PI * 2, Math.PI * 0.52, Math.PI * 0.48), pantsCol, 0, 0.78, 0); pants.scale.set(1, 1.18, 0.94);
    const bib = part(new BoxGeometry(0.05, 0.2, 0.26), pantsCol, 0.305, 0.93, 0);
    const straps = [-1, 1].map(k => { const m = part(new BoxGeometry(0.04, 0.22, 0.05), pantsCol, 0.27, 1.08, k * 0.11); m.rotation.z = 0.42; return m; });
    const buttons = [-1, 1].map(k => part(new SphereGeometry(0.022, 6, 4), '#E8C35A', 0.335, 1.0, k * 0.1, 0.3));
    // plain shirt and trousers for the uncle; dungarees (bib, straps, buttons) for everyone else
    this.torso.add(body, pants, ...(uncle ? [] : [bib, ...straps, ...buttons]));
    // head: round face, button eyes, a nose, a cap with the peak forward
    this.head.position.set(0, 1.3, 0);
    const face = part(new SphereGeometry(0.27, 18, 14), skin);
    const eyes = [-1, 1].map(s => part(new SphereGeometry(0.038, 8, 6), EYE, 0.235, 0.04, s * 0.09, 0.3));
    const nose = part(new SphereGeometry(0.05, 8, 6), uncle ? UNCLE.nose : '#E9AE86', 0.27, -0.03, 0);
    if (uncle) {
      // short grey hair: a close crop over the top and back of the head, no cap
      const hair = part(new SphereGeometry(0.283, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.4), cap, -0.04, 0.0, 0); hair.rotation.z = 0.55;
      this.head.add(face, ...eyes, nose, hair);
    } else {
      const crown = part(new SphereGeometry(0.28, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), cap, 0, 0.06, 0);
      const peak = part(new CylinderGeometry(0.2, 0.2, 0.03, 16), cap, 0.2, 0.08, 0); peak.scale.set(1.1, 1, 1.15);
      const button = part(new SphereGeometry(0.035, 8, 6), cap, 0, 0.33, 0);
      this.head.add(face, ...eyes, nose, crown, peak, button);
    }
    this.torso.add(this.head);
    // arms hang from the shoulders, legs from the hips (rotating the group swings the limb)
    for (const [g, s] of [[this.armL, 1], [this.armR, -1]] as const) {
      g.position.set(0, 1.0, s * 0.33);
      const arm = part(new CapsuleGeometry(0.075, 0.26, 4, 10), shirt, 0, -0.2, 0);
      const hand = part(new SphereGeometry(0.085, 10, 8), skin, 0, -0.42, 0);
      g.add(arm, hand); this.torso.add(g);
      // a gold watch on the left wrist
      if (uncle && s === 1) g.add(part(new CylinderGeometry(0.082, 0.082, 0.05, 12), UNCLE.watch, 0, -0.34, 0, 0.3));
    }
    for (const [g, s] of [[this.legL, 1], [this.legR, -1]] as const) {
      g.position.set(0, 0.42, s * 0.15);
      const leg = part(new CapsuleGeometry(0.1, 0.14, 4, 10), pantsCol, 0, -0.15, 0);
      const boot = part(new SphereGeometry(0.12, 12, 8), boots, 0.05, -0.33, 0); boot.scale.set(1.35, uncle ? 0.5 : 0.7, 0.95);
      g.add(leg, boot); this.bob.add(g);
    }
    for (const g of [this.torso, this.head, this.armL, this.armR, this.legL, this.legR]) bake(g);
    // a mouth that opens and closes when talking (kept apart from the baked head so it can move)
    this.mouth = new Mesh(new SphereGeometry(0.045, 10, 6), mat('#4A2A22'));
    this.mouth.position.set(0.245, -0.12, 0); this.mouth.scale.set(0.5, 0.25, 1.4);
    this.head.add(this.mouth);
    // the six bits a bump knocks apart (head and limbs first, so the torso goes without them)
    for (const [o, r] of [[this.head, 0.27], [this.armL, 0.09], [this.armR, 0.09], [this.legL, 0.12], [this.legR, 0.12], [this.torso, 0.34]] as const)
      this.pieces.push({ o, parent: o.parent!, pos: o.position.clone(), quat: o.quaternion.clone(), scale: o.scale.clone(), v: new Vector3(), w: new Vector3(), r });
  }

  /** In bits right now (flying, lying there or clicking back): the player can't move. */
  get broken() { return this.brokeT >= 0; }

  /** Knocked apart: every bit flies off along (ix, iy) m/s (world x / y), spinning, with a bounce up. */
  breakApart(ix: number, iy: number): boolean {
    if (this.brokeT >= 0) return false;
    this.brokeT = 0;
    // drop the facing, so the root's axes are the world's (x east, z = world y): bits keep where they are
    this.root.updateMatrixWorld(true);
    const keep = this.pieces.map(p => p.o.matrixWorld.clone());
    this.root.rotation.y = 0; this.bob.position.y = 0; this.bob.scale.set(1, 1, 1);
    this.root.updateMatrixWorld(true);
    this.pieces.forEach((p, i) => {
      keep[i].decompose(p.o.position, p.o.quaternion, p.o.scale);
      p.o.removeFromParent(); this.root.updateMatrixWorld(true);
      // back into root space (root has no rotation now, only position)
      p.o.position.sub(this.root.position);
      this.root.add(p.o);
      const sp = 0.6 + Math.random() * 0.7, up = 2.2 + Math.random() * 2.4 + Math.min(4, Math.hypot(ix, iy) * 0.3);   // a harder hit throws higher
      p.v.set(ix * sp + (Math.random() - 0.5) * 2.4, up + (p.o === this.head ? 1.5 : 0), iy * sp + (Math.random() - 0.5) * 2.4);
      p.w.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 18);
      p.from = undefined;
    });
    return true;
  }

  private tumble(dt: number) {
    this.brokeT += dt;
    const t = this.brokeT;
    if (t < SCATTER_S) {
      for (const p of this.pieces) {
        p.v.y -= 14 * dt;
        p.o.position.addScaledVector(p.v, dt);
        p.o.rotation.x += p.w.x * dt; p.o.rotation.y += p.w.y * dt; p.o.rotation.z += p.w.z * dt;
        const floor = p.r * 0.7;
        if (p.o.position.y < floor) {
          p.o.position.y = floor;
          if (p.v.y < -1.2) this.onClonk?.(Math.min(1, -p.v.y / 6));
          p.v.y = -p.v.y * 0.38; p.v.x *= 0.62; p.v.z *= 0.62; p.w.multiplyScalar(0.55);
        }
      }
      return;
    }
    // click back: each bit flies home along a little arc, overshooting into place
    if (!this.pieces[0].from) {
      // turn the root back to the way the farmer faced, keeping every bit where it lies, then hand each back to its parent
      this.root.updateMatrixWorld(true);
      const keep = this.pieces.map(p => p.o.matrixWorld.clone());
      // the doll puts itself back together where its body landed
      const body = this.pieces[this.pieces.length - 1].o.getWorldPosition(new Vector3());
      this.root.position.x = body.x; this.root.position.z = body.z;
      this.rejoinAt?.(body.x, body.z);
      this.root.rotation.y = -this.face;
      this.root.updateMatrixWorld(true);
      const inv = this.root.matrixWorld.clone().invert();
      this.pieces.forEach((p, i) => keep[i].premultiply(inv).decompose(p.o.position, p.o.quaternion, p.o.scale));
      for (const p of this.pieces) {
        this.root.updateMatrixWorld(true);
        p.parent.attach(p.o);
        p.from = { pos: p.o.position.clone(), quat: p.o.quaternion.clone() };
      }
    }
    const u = Math.min(1, (t - SCATTER_S) / REJOIN_S), k = easeBack(u);
    for (const p of this.pieces) {
      p.o.position.lerpVectors(p.from!.pos, p.pos, k);
      p.o.position.y += Math.sin(u * Math.PI) * 0.5;
      p.o.quaternion.slerpQuaternions(p.from!.quat, p.quat, Math.min(1, u * 1.3));
      p.o.scale.copy(p.scale);
    }
    if (u >= 1) {
      for (const p of this.pieces) { p.o.position.copy(p.pos); p.o.quaternion.copy(p.quat); }
      this.brokeT = -1;
      this.squash.x = 0.7; this.squash.v = 4;                            // a happy little boing
      this.onRejoin?.();
    }
  }

  /** Place and animate: x/y on the ground, z height (jumping), facing, speed, turn rate. */
  update(dt: number, x: number, y: number, ground: number, z: number, face: number, speed: number, turn: number, airborne: boolean, landed: number) {
    dt = Math.min(dt, 0.05);
    this.t += dt;
    if (this.brokeT >= 0) { this.tumble(dt); return; }
    this.face = face;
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

  /** Sitting in a machine (the root is placed by the caller, in the machine's frame): knees up, hands on the wheel
   *  turning with it, swaying with the turns and looking into them, now and then a glance round. `pose` 'ride' is a
   *  second farmer along for the ride (hands on the knees), 'stand' one standing on an open platform holding on,
   *  'hop' climbing in or out (legs tucked, arms reaching). steer -1..1 (positive turns left), yaw rate in rad/s. */
  sit(dt: number, steer: number, yawRate: number, pose: 'drive' | 'ride' | 'stand' | 'hop' = 'drive') {
    dt = Math.min(dt, 0.05);
    this.t += dt;
    this.bob.position.set(0, Math.sin(this.t * 2.2) * 0.006, 0);
    this.bob.scale.set(1, 1, 1);
    const stand = pose === 'stand', hop = pose === 'hop';
    // lean in to the wheel; the body sways out of a turn (and back), loose on its spring
    this.torso.rotation.z = -this.lean.to(pose === 'drive' ? 0.14 : hop ? 0.3 : 0.04, dt);
    this.torso.rotation.x = this.roll.to(clampN(yawRate * 0.22, 0.2), dt);
    // legs: forward over the pedals sitting, straight standing, tucked hopping
    const legs = stand ? 0 : hop ? 0.9 : 1.45;
    this.legL.rotation.set(stand ? 0 : 0.07, 0, legs); this.legR.rotation.set(stand ? 0 : -0.07, 0, hop ? 0.4 : legs);
    // arms: on the wheel, left and right moving opposite as it turns
    let al: number, ar: number, inward: number;
    if (pose === 'drive') { al = 1.3 - steer * 0.35; ar = 1.3 + steer * 0.35; inward = 0.24; }
    else if (pose === 'ride') { al = ar = 0.75; inward = 0.12; }
    else if (stand) { al = 2.7; ar = 0.25; inward = -0.05; }                  // one hand up holding on
    else { al = ar = 2.2; inward = -0.2; }
    this.armL.rotation.z = this.aL.to(al, dt); this.armR.rotation.z = this.aR.to(ar, dt);
    this.armL.rotation.x = inward; this.armR.rotation.x = -inward;
    // look where you're going, into the turn; now and then a glance to the side
    this.idleFor += dt;
    if (this.idleFor > this.nextLook) {
      this.lookAt = this.lookAt ? 0 : (Math.random() - 0.5) * 1.4;
      this.nextLook = this.idleFor + (this.lookAt ? 0.8 + Math.random() : 3 + Math.random() * 5);
    }
    this.head.rotation.y = this.headYaw.to(clampN(yawRate * 0.9, 0.6) + this.lookAt, dt);
    this.head.rotation.z = 0;
  }

  /** Sitting on a step (the uncle on the porch, walk/uncle.ts): one leg stretched down the step, the other knee
   *  up, hands resting on the knees. `talk` 0..1: the mouth works, the head nods and one hand waves about as he
   *  speaks; `look` turns the head towards whoever came up (radians, 0 = straight ahead). `stand` 0..1 blends
   *  him up onto his feet (the caller lifts the root); `shout` 0..1 makes it a telling-off: leaning in, one
   *  finger pointing at you, the other fist shaking in the air, mouth wide, a stamp on the boards. */
  perch(dt: number, talk: number, look: number, stand = 0, shout = 0) {
    dt = Math.min(dt, 0.05);
    this.t += dt;
    const t = this.t, lerp = (a: number, b: number, k: number) => a + (b - a) * k;
    const stamp = shout * Math.abs(Math.sin(t * 7)) * 0.035;
    this.bob.position.set(0, Math.sin(t * 1.9) * 0.008 * (1 - stand) + stamp, 0);
    this.bob.scale.set(1, 1, 1);
    // leaning in towards you when he shouts, bobbing with each word
    this.torso.rotation.z = -this.lean.to(lerp(0.12 + talk * 0.05 * Math.sin(t * 3.1), 0.05, stand) + shout * (0.2 + 0.06 * Math.sin(t * 9)), dt);
    this.torso.rotation.x = this.roll.to(-0.06 * (1 - stand), dt);
    // left leg stretched down the step, right knee up; standing, both straight (a wide stance when shouting)
    this.legL.rotation.set(lerp(0.1, 0.08 + shout * 0.06, stand), 0, lerp(0.95, -0.05, stand));
    this.legR.rotation.set(lerp(-0.12, -0.08 - shout * 0.06, stand), 0, lerp(1.45, 0.05, stand));
    // hands on the knees; talking, the right hand comes up and waves about, palm out
    const wave = talk * (0.55 + 0.35 * Math.sin(t * 5.3) + 0.15 * Math.sin(t * 8.7));
    let al = lerp(0.75, 0.2, stand), alx = 0.18, ar = lerp(0.85, 0.3, stand) + wave, arx = -0.18 - talk * 0.25;
    if (shout > 0) {
      // right arm out, finger at you, jabbing; left fist up and shaking
      ar = lerp(ar, 1.55 + 0.18 * Math.sin(t * 10), shout); arx = lerp(arx, 0.05, shout);
      al = lerp(al, 2.55 + 0.25 * Math.sin(t * 15), shout); alx = lerp(alx, 0.35, shout);
    }
    this.armL.rotation.z = this.aL.to(al, dt); this.armL.rotation.x = alx;
    this.armR.rotation.z = this.aR.to(ar, dt); this.armR.rotation.x = arx;
    // the head: turned to you, nodding along with the words (sharper when shouting)
    this.head.rotation.y = this.headYaw.to(look, dt);
    this.head.rotation.z = talk * (0.06 * Math.sin(t * 4.2) + 0.03 * Math.sin(t * 7.1)) * (1 - shout) + shout * (-0.1 + 0.08 * Math.sin(t * 9));
    // the mouth flaps open and shut while talking; wide open shouting
    const open = talk > 0.05 ? 0.25 + 0.75 * Math.abs(Math.sin(t * 11) * Math.sin(t * 4.3 + 1)) : 0.25;
    this.mouth.scale.y = this.talkA.to(lerp(open, 0.9 + 0.35 * Math.abs(Math.sin(t * 9)), shout), dt);
  }

  setVisible(v: boolean) { this.root.visible = v; }

  /** Done with this figure (a seated driver getting out): free its geometry. The materials are shared. */
  dispose() {
    this.root.removeFromParent();
    this.root.traverse(o => { if ((o as Mesh).isMesh) (o as Mesh).geometry.dispose(); });
  }

  /** Cast shadows or not (a figure inside a machine sits in the machine's own shadow). */
  shadows(on: boolean) { this.root.traverse(o => { o.castShadow = on; }); }
}
