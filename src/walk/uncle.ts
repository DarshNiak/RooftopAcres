// Easter egg: an uncle sits on the farmhouse porch step. Walk up to him and he turns to you and
// talks — hands going, head nodding — with what he says in a speech bubble (Gujarati). Purely
// for looks: nothing here is part of the farm's state, so every phone just shows its own uncle.
import { AdditiveBlending, BoxGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, PointLight, SphereGeometry, type Scene } from 'three';
import { glowTexture } from '../render/textures';
import { Farmer3D } from './farmer3d';

/** What he says, one line each time you come by (in turn). The first two he gets up and shouts. */
export const UNCLE_LINES = [
  'ભાઈ તું જા ની અહીંયા થી',
  'હા તો મારની પણ',
  'તું હું કકરવાનો',
  'કાલે હો હું અહીંયા થી જતો હતો ને પેલો આવહે એટલે આપડે એને',
] as const;
/** Lines he stands up and shouts at you (he sits down again once you've gone). */
export const SHOUT_LINES = new Set([0, 1]);

/** On the front edge of the porch plank (render/keepsakes3d.ts), just left of the door and clear of the keepsake slots, facing the yard (south). */
export const UNCLE_SPOT = { x: 567.6, y: 664.25, seat: 0.25 };
/** Closer than this (m) and he starts talking; he stops once you're further than LEAVE. */
const NEAR = 5.5, LEAVE = 8;
/** How long a line stays up, and the pause before the next one while you stay. */
const SAY_S = 4.2, GAP_S = 2.2;

/** The door the porch lamp hangs over (render/keepsakes3d.ts: x 569, house wall at y ≈ 662.7). */
const LAMP = { x: 569, y: 662.95, z: 2.55 };

/** A small bulb on a bracket over the farmhouse door: dark by day; at dusk it comes on, glows warm and
 *  lights the porch (and the uncle on the step) with a soft pool on the boards and the yard in front. */
export class PorchLamp {
  readonly root = new Group();
  private light = new PointLight('#FFD58A', 0, 11, 1.6);
  private bulbMat = new MeshStandardMaterial({ color: '#FFF4D6', emissive: '#FFC861', emissiveIntensity: 0, roughness: 0.3 });
  private poolMat = new MeshBasicMaterial({ map: glowTexture(), color: '#FFC77A', transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false });
  private shown = -1;
  constructor(scene: Scene) {
    const metal = new MeshStandardMaterial({ color: '#3A3530', roughness: 0.6, metalness: 0.3 });
    const plate = new Mesh(new BoxGeometry(0.16, 0.22, 0.04), metal); plate.position.set(0, 0, -0.06);
    const arm = new Mesh(new BoxGeometry(0.04, 0.04, 0.26), metal); arm.position.set(0, 0.02, 0.07);
    const cap = new Mesh(new SphereGeometry(0.11, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), metal); cap.position.set(0, -0.02, 0.2);
    const bulb = new Mesh(new SphereGeometry(0.075, 12, 8), this.bulbMat); bulb.position.set(0, -0.08, 0.2);
    this.root.add(plate, arm, cap, bulb);
    this.root.position.set(LAMP.x, LAMP.z, LAMP.y);
    this.light.position.set(0, -0.2, 0.35);
    this.root.add(this.light);
    // the warm pool on the porch boards and the ground in front of the door
    const pool = new Mesh(new PlaneGeometry(9, 6.5), this.poolMat);
    pool.rotation.x = -Math.PI / 2; pool.position.set(LAMP.x, 0.27, LAMP.y + 2.4); pool.renderOrder = 2;
    scene.add(this.root, pool);
  }
  /** night 0 (day) … 1 (dark): fades on from dusk. Returns true when it changed (draw a frame). */
  update(night: number): boolean {
    const on = Math.max(0, Math.min(1, (night - 0.25) / 0.35));
    if (Math.abs(on - this.shown) < 0.01) return false;
    this.shown = on;
    this.light.intensity = on * 22;
    this.bulbMat.emissiveIntensity = on * 5;
    this.poolMat.opacity = on * 0.5;
    return true;
  }
}

export class Uncle {
  readonly farmer = new Farmer3D('#ffffff', 'uncle');
  private line = -1;
  private sayT = -1;
  private gapT = 0;
  private near = false;
  private talk = 0;
  private stand = 0;
  private standing = false;
  private shout = 0;
  private turned = 0;
  /** True for the one frame you walk (or drive) up to him and he starts on you. */
  approached = false;
  /** The bubble to draw (render/world.ts), or null; `shout` draws it as a shout. */
  bubble: { text: string; x: number; y: number; z: number; shout?: boolean } | null = null;

  constructor(scene: Scene, start = 0) {
    this.line = start - 1;
    const r = this.farmer.root;
    // sitting on the step: the hips on the plank, facing the yard
    r.position.set(UNCLE_SPOT.x, UNCLE_SPOT.seat - 0.33, UNCLE_SPOT.y);
    r.rotation.y = -Math.PI / 2;
    scene.add(r);
    this.farmer.perch(0.05, 0, 0);
  }

  /** Next frame: `who` is where the player is (on foot or in a machine), or null. Returns true while he moves. */
  update(dt: number, who: { x: number; y: number } | null): boolean {
    const d = who ? Math.hypot(who.x - UNCLE_SPOT.x, who.y - UNCLE_SPOT.y) : Infinity;
    this.approached = false;
    if (!this.near && d < NEAR) { this.near = true; this.gapT = 0; this.approached = true; }
    else if (this.near && d > LEAVE) { this.near = false; }
    if (this.near && this.sayT < 0) {
      this.gapT -= dt;
      if (this.gapT <= 0) { this.line = (this.line + 1) % UNCLE_LINES.length; this.sayT = 0; }
    }
    if (this.sayT >= 0) {
      this.sayT += dt;
      // a line once started is finished, even if you walk off
      if (this.sayT > SAY_S) { this.sayT = -1; this.gapT = GAP_S; }
    }
    const talking = this.sayT >= 0, shouting = talking && SHOUT_LINES.has(this.line);
    // up on his feet for a shouting line; back down once you've gone and he has had his say
    if (shouting) this.standing = true;
    else if (!this.near && !talking) this.standing = false;
    const k = Math.min(1, dt * 6);
    this.talk += ((talking ? 1 : 0) - this.talk) * k;
    this.shout += ((shouting ? 1 : 0) - this.shout) * k;
    this.stand += ((this.standing ? 1 : 0) - this.stand) * Math.min(1, dt * 4);
    // which way you are from him, relative to straight ahead (the yard), kept off the wall behind him
    const rel = this.near && who ? Math.max(-1.3, Math.min(1.3, Math.atan2(who.y - UNCLE_SPOT.y, who.x - UNCLE_SPOT.x) - Math.PI / 2)) : 0;
    this.turned += (rel - this.turned) * Math.min(1, dt * 4);
    // sitting he turns his head; standing he turns to face you
    const r = this.farmer.root;
    r.position.y = UNCLE_SPOT.seat - 0.33 + this.stand * 0.33;
    r.rotation.y = -(Math.PI / 2 + this.turned * this.stand);
    this.farmer.perch(dt, this.talk, -this.turned * (1 - this.stand), this.stand, this.shout);
    this.bubble = talking ? { text: UNCLE_LINES[this.line], x: UNCLE_SPOT.x, y: UNCLE_SPOT.y, z: UNCLE_SPOT.seat + 1.6 + this.stand * 0.45, shout: shouting } : null;
    return talking || this.near || this.talk > 0.01 || Math.abs(this.stand - (this.standing ? 1 : 0)) > 0.01;
  }
}
