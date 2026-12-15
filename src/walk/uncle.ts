// Easter egg: an uncle sits on the farmhouse porch step. Walk up to him and he turns to you and
// talks — hands going, head nodding — with what he says in a speech bubble (Gujarati). Purely
// for looks: nothing here is part of the farm's state, so every phone just shows its own uncle.
import type { Scene } from 'three';
import { Farmer3D } from './farmer3d';

/** What he says, one line each time you come by (in turn). */
export const UNCLE_LINES = [
  'ભાઈ તું જા ની અહીંયા થી',
  'હા તે મારની પણ',
  'તું હું કકરવાનો',
  'કાલે હો હું અહીંયા થી જતો હતો ને પેલો આવહે એટલે આપડે એને',
] as const;

/** On the front edge of the porch plank (render/keepsakes3d.ts), just left of the door and clear of the keepsake slots, facing the yard (south). */
export const UNCLE_SPOT = { x: 567.6, y: 664.25, seat: 0.25 };
/** Closer than this (m) and he starts talking; he stops once you're further than LEAVE. */
const NEAR = 5.5, LEAVE = 8;
/** How long a line stays up, and the pause before the next one while you stay. */
const SAY_S = 4.2, GAP_S = 2.2;

export class Uncle {
  readonly farmer = new Farmer3D('#ffffff', 'uncle');
  private line = -1;
  private sayT = -1;
  private gapT = 0;
  private near = false;
  private talk = 0;
  private turned = 0;
  /** The bubble to draw (render/world.ts), or null. */
  bubble: { text: string; x: number; y: number; z: number } | null = null;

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
    if (!this.near && d < NEAR) { this.near = true; this.gapT = 0; }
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
    const talking = this.sayT >= 0;
    this.talk += ((talking ? 1 : 0) - this.talk) * Math.min(1, dt * 6);
    // look at you while you're close (his facing is +y, the yard)
    const want = this.near && who ? Math.max(-1, Math.min(1, Math.atan2(who.x - UNCLE_SPOT.x, who.y - UNCLE_SPOT.y))) : 0;
    this.turned = want;
    this.farmer.perch(dt, this.talk, this.turned);
    this.bubble = talking ? { text: UNCLE_LINES[this.line], x: UNCLE_SPOT.x, y: UNCLE_SPOT.y, z: UNCLE_SPOT.seat + 1.6 } : null;
    return talking || this.near || this.talk > 0.01;
  }
}
