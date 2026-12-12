// Walk mode (the farmer on foot): ties the farmer, the joystick and the camera into the game.
// Reversible by design: everything lives in src/walk; main.ts makes one WalkMode and calls update() each
// frame, world.ts has a `followPoint` hook, camera.ts a `walkDist` mode. Settings → "Walk around" turns it
// off, and then the game behaves exactly as before.
import { settings } from '../audio/core';
import { sfx } from '../audio/sfx';
import { TEST_MODE } from '../config';
import { MACHINES } from '../data/machines';
import { bodyCircles, sceneryHit } from '../sim/collide';
import type { GameState, Vehicle } from '../sim/state';
import { heightAt } from '../render/terrain';
import type { WorldRenderer } from '../render/world';
import { Farmer3D } from './farmer3d';
import { WalkStick } from './stick';
import { Walker, stickToWorld } from './walker';

const HOME = { x: 569, y: 668 };
const allowed = !TEST_MODE || (typeof location !== 'undefined' && new URLSearchParams(location.search).has('walk'));
const drivable = (v: Vehicle) => v.kind !== 'implement' && v.kind !== 'trailer' && !v.model.startsWith('npc');

export interface WalkHooks {
  enterDrive(id: number): void;
  /** driving or riding along right now (the farmer is in a cab) */
  busy(): boolean;
}

export class WalkMode {
  readonly walker: Walker;
  readonly farmer: Farmer3D;
  readonly stick: WalkStick;
  private attached = false;
  private near: number | null = null;
  private saveT = 0; private stillFor = 0; private wasBusy = false;
  private key: string;
  /** the walking camera's distance as you last zoomed it (kept between walks and visits) */
  private dist = 16;

  constructor(private world: WorldRenderer, private state: () => GameState, me: string, colour: string, private hooks: WalkHooks) {
    this.key = `ra.farmer.${state().farmId}`;
    let at = HOME;
    try { const s = JSON.parse(localStorage.getItem(this.key) || 'null'); if (s && Number.isFinite(s.x) && Number.isFinite(s.y)) at = s; } catch { /* fresh */ }
    try { const d = Number(localStorage.getItem('ra.walkDist')); if (d >= 6 && d <= 60) this.dist = d; } catch { /* default */ }
    this.walker = new Walker(at.x, at.y);
    this.walker.place(at.x, at.y, this.blocked);
    this.farmer = new Farmer3D(colour);
    this.farmer.onStep = s => this.step(s);
    world.scene.add(this.farmer.root);
    this.stick = new WalkStick({ getIn: () => this.getIn() });
    void me;
  }

  /** Is walk mode switched on (and allowed here)? */
  get on() { return allowed && settings.walk !== false; }
  /** While walking is on, WASD / arrows move the farmer, not the map. */
  get ownsKeys() { return this.on && !this.hooks.busy(); }

  /** Scenery, water and machines are solid. */
  private blocked = (x: number, y: number, r: number): boolean => {
    if (sceneryHit(x, y, r)) return true;
    for (const v of this.state().vehicles) {
      if (Math.abs(v.pos.x - x) > 14 || Math.abs(v.pos.y - y) > 14) continue;
      const p = this.world.pose(v);
      for (const c of bodyCircles(v.model, p.pos, p.dir)) { const dx = c.x - x, dy = c.y - y, rr = c.r + r; if (dx * dx + dy * dy < rr * rr) return true; }
    }
    return false;
  };

  /** The camera follows the farmer (after you touch the stick or a key). */
  private attach() {
    if (this.attached) return;
    this.attached = true;
    const w = this.world;
    w.follow = null; w.chase = null; w.cam.chaseAz = null;
    w.cam.walkDist = this.dist;
    w.followPoint = () => ({ x: this.walker.x, y: this.walker.y });
    w.dirty = true;
  }
  /** Dragging the map lets the camera go (the farmer stays where they are). */
  detach() {
    if (!this.attached) return;
    this.remember();
    this.attached = false;
    const w = this.world;
    w.followPoint = null;
    if (w.cam.walkDist !== null) { w.cam.zoom = Math.max(1.4, Math.min(5, 210 / w.cam.walkDist)); w.cam.walkDist = null; }
    w.dirty = true;
  }

  /** Back out of a cab: hop down beside the machine and take the camera. */
  leftVehicle(v: Vehicle | undefined) {
    if (!this.on || !v) return;
    const p = this.world.pose(v), side = (MACHINES[v.model]?.length ?? 4) * 0.35 + 1.2;
    this.walker.place(p.pos.x - p.dir.y * side, p.pos.y + p.dir.x * side, this.blocked);
    this.walker.face = Math.atan2(p.dir.x, -p.dir.y);
    this.walker.jump();
    this.attached = false; this.attach();
  }

  /** Keep the zoom you chose while walking. */
  private remember() {
    const d = this.world.cam.walkDist;
    if (d === null || Math.abs(d - this.dist) < 0.01) return;
    this.dist = d;
  }

  private getIn() {
    if (this.near === null) return;
    const id = this.near;
    this.walker.jump();
    sfx('whoosh', { gain: 0.4 });
    setTimeout(() => this.hooks.enterDrive(id), 180);
  }

  private step(strength: number) {
    const w = this.walker;
    sfx('step', { gain: 0.25 + 0.35 * strength, gap: 0.12 });
    if (strength > 0.5) for (let i = 0; i < 2; i++) this.world.fx.spawn('dust', w.x - Math.cos(w.face) * 0.3, w.y - Math.sin(w.face) * 0.3, 0.08,
      { size: 0.35 + 0.25 * strength, vx: (Math.random() - 0.5) * 0.8 - w.vx * 0.1, vy: (Math.random() - 0.5) * 0.8 - w.vy * 0.1, vz: 0.5, c: '#B39A78' });
  }

  update(dt: number) {
    const on = this.on, busy = this.hooks.busy();
    this.stick.show(on && !busy);
    this.farmer.setVisible(on && !busy);
    if (!on) { this.detach(); this.stick.offer(null); return; }
    if (busy) { if (this.attached) this.remember(); this.wasBusy = true; this.attached = false; this.world.followPoint = null; this.world.cam.walkDist = null; return; }
    if (this.wasBusy) this.wasBusy = false;
    const [sx, sy] = this.stick.vec();
    if (this.stick.pushed) this.attach();
    const cam = this.world.cam, az = Math.PI / 4 - cam.yaw * Math.PI / 2;
    const [ix, iy] = stickToWorld(sx, sy, az);
    const w = this.walker;
    if (this.stick.takeJump()) { this.attach(); if (w.jump()) sfx('whoosh', { gain: 0.25, gap: 0.2 }); }
    w.step(dt, ix, iy, this.blocked);
    if (w.landed > 0.3) { sfx('step', { gain: 0.6 * w.landed, gap: 0.05 }); this.step(0.8); }
    this.farmer.update(dt, w.x, w.y, heightAt(w.x, w.y), w.z, w.face, w.speed, w.turn, !w.grounded, w.landed);
    // keep drawing while moving (and a moment after, for the wobble); idle breathing rides the ambient frames
    this.stillFor = w.speed > 0.05 || !w.grounded ? 0 : this.stillFor + dt;
    if (this.stillFor < 1.2) this.world.dirty = true;
    // a machine within reach: offer to get in
    let best: number | null = null, bd = 2.4;                            // metres from the machine's side
    for (const v of this.state().vehicles) {
      if (!drivable(v) || (v.drive && v.drive.by)) continue;
      if (Math.abs(v.pos.x - w.x) > 12 || Math.abs(v.pos.y - w.y) > 12) continue;
      const p = this.world.pose(v);
      for (const c of bodyCircles(v.model, p.pos, p.dir)) { const d = Math.hypot(c.x - w.x, c.y - w.y) - c.r; if (d < bd) { bd = d; best = v.id; } }
    }
    if (best !== this.near) { this.near = best; this.stick.offer(best === null ? null : 'Get in'); }
    if (this.attached) this.remember();
    this.saveT += dt;
    if (this.saveT > 2) { this.saveT = 0; try { localStorage.setItem('ra.walkDist', this.dist.toFixed(2)); } catch { /* private mode */ } try { localStorage.setItem(this.key, JSON.stringify({ x: Math.round(w.x * 10) / 10, y: Math.round(w.y * 10) / 10 })); } catch { /* private mode */ } }
  }
}
