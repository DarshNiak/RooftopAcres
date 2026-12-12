// Friends' farmers on foot in co-op: each phone sends its own farmer's spot about ten times a second
// (outside the sim — it's only for looks), and here every friend gets a Farmer3D that glides after it,
// walking, running and jumping with the same bouncy animation as yours. Knocked apart, they fly to bits
// on your screen too.
import { colourFor } from '../account/profiles';
import { heightAt } from '../render/terrain';
import type { WorldRenderer } from '../render/world';
import { Farmer3D } from './farmer3d';

/** A friend we've heard nothing from for this long has gone (closed the game, lost signal). */
const GONE_MS = 6000;

export interface Friend {
  user: string;
  farmer: Farmer3D;
  /** where they are on our screen (smoothed) and where they last said they were */
  x: number; y: number; z: number; face: number;
  tx: number; ty: number; tz: number; tface: number; vx: number; vy: number;
  visible: boolean; heard: number; knocks: number; wasAir: boolean;
}

export class Friends {
  readonly all = new Map<string, Friend>();
  /** a bit of a friend hitting the ground (for the clonk) */
  onClonk: ((f: Friend, strength: number) => void) | null = null;

  constructor(private world: WorldRenderer, private me: string) {}

  /** A friend's farmer said where they are: p = [x, y, z, face, vx, vy, visible, knocks, knock vx, knock vy]. */
  heard(user: string, p: number[]) {
    if (user === this.me) return;
    let f = this.all.get(user);
    const [x, y, z, face, vx, vy, vis, knocks, kx, ky] = p;
    if (!f) {
      const farmer = new Farmer3D(colourFor(user));
      f = { user, farmer, x, y, z, face, tx: x, ty: y, tz: z, tface: face, vx, vy, visible: vis > 0, heard: performance.now(), knocks, wasAir: false };
      const ff = f;
      farmer.onClonk = s => this.onClonk?.(ff, s);
      farmer.rejoinAt = (x, y) => { ff.x = x; ff.y = y; };              // glide from there to where they really are
      this.world.scene.add(farmer.root);
      this.all.set(user, f);
    }
    // back after a long time away, or hidden till now: jump straight there, no gliding across the farm
    if (!f.visible || Math.hypot(x - f.x, y - f.y) > 25) { f.x = x; f.y = y; f.z = z; f.face = face; }
    f.tx = x; f.ty = y; f.tz = z; f.tface = face; f.vx = vx; f.vy = vy; f.visible = vis > 0; f.heard = performance.now();
    if (knocks > f.knocks) f.farmer.breakApart(kx, ky);
    f.knocks = knocks;
  }

  /** Remove a friend who left (or everyone, with no user). */
  drop(user?: string) {
    for (const [u, f] of this.all) if (!user || u === user) { this.world.scene.remove(f.farmer.root); this.all.delete(u); }
  }

  /** Friends standing about on foot (for bumping into and for the solid check). */
  *around(): Iterable<Friend> { for (const f of this.all.values()) if (f.visible && !f.farmer.broken) yield f; }

  update(dt: number) {
    const now = performance.now(), k = 1 - Math.exp(-dt * 10);
    let moving = false;
    for (const f of [...this.all.values()]) {
      if (now - f.heard > GONE_MS) { this.drop(f.user); continue; }
      f.farmer.setVisible(f.visible);
      if (!f.visible) continue;
      // glide after where they said they were, leaning a little ahead along their speed (up to 0.15 s)
      const ahead = Math.min(0.15, (now - f.heard) / 1000);
      f.x += (f.tx + f.vx * ahead - f.x) * k; f.y += (f.ty + f.vy * ahead - f.y) * k; f.z += (f.tz - f.z) * k;
      let d = f.tface - f.face; d = Math.atan2(Math.sin(d), Math.cos(d));
      const turn = d * 10;
      f.face += d * k;
      const speed = Math.hypot(f.vx, f.vy), air = f.tz > 0.05;
      const landed = f.wasAir && !air ? 0.6 : 0;
      f.wasAir = air;
      f.farmer.update(dt, f.x, f.y, heightAt(f.x, f.y), f.z, f.face, speed, turn, air, landed);
      if (speed > 0.05 || air || f.farmer.broken) moving = true;
    }
    if (moving) this.world.dirty = true;
  }
}
