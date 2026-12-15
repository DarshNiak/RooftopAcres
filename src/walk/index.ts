// Walk mode (the farmer on foot): ties the farmer, the joystick and the camera into the game.
// Reversible by design: everything lives in src/walk; main.ts makes one WalkMode and calls update() each
// frame and world.ts has a `followPoint` hook (the camera follows the farmer as it follows a tractor,
// keeping your angle and zoom). Settings → "Walk around" turns it
// off, and then the game behaves exactly as before.
import { settings } from '../audio/core';
import { sfx } from '../audio/sfx';
import { TEST_MODE } from '../config';
import { MACHINES } from '../data/machines';
import { sceneryHit } from '../sim/collide';
import type { GameState, Vehicle } from '../sim/state';
import { outsideFootprint } from '../render/models';
import { heightAt } from '../render/terrain';
import type { WorldRenderer } from '../render/world';
import type { FootMsg } from '../net/session';
import { UNCLE_SPOT } from './uncle';
import { Farmer3D } from './farmer3d';
import { Friends } from './friends';
import { WalkStick } from './stick';
import { Walker, stickToWorld } from './walker';

const HOME = { x: 569, y: 668 };
const allowed = !TEST_MODE || (typeof location !== 'undefined' && new URLSearchParams(location.search).has('walk'));
const drivable = (v: Vehicle) => v.kind !== 'implement' && v.kind !== 'trailer' && !v.model.startsWith('npc');

export interface WalkHooks {
  enterDrive(id: number): void;
  /** driving or riding along right now (the farmer is in a cab) */
  busy(): boolean;
  /** send our farmer's spot / a bump to the friends in co-op (nothing when farming alone) */
  send?(m: FootMsg): void;
  /** put a crashed machine back together */
  repair?(id: number): void;
}

/** Running into a friend faster than this (closing speed, m/s) knocks you both apart. */
export const BONK_SPEED = 3.2;
const BONK_COOLDOWN = 2.5;
/** A machine moving faster than this (m/s, about a brisk walk) knocks a farmer apart. */
export const MACHINE_KNOCK = 1.6;

export class WalkMode {
  readonly walker: Walker;
  readonly farmer: Farmer3D;
  readonly stick: WalkStick;
  private attached = false;
  private near: number | null = null; private nearFix = false; private nearEngine = false;
  private saveT = 0; private stillFor = 0; private wasBusy = false;
  private key: string;
  readonly friends: Friends;
  private sendT = 0; private sentVis = -1; private knocks = 0; private knock = [0, 0]; private lastBonk = -99; private clock = 0;

  constructor(private world: WorldRenderer, private state: () => GameState, private me: string, colour: string, private hooks: WalkHooks) {
    this.friends = new Friends(world, me);
    this.key = `ra.farmer.${state().farmId}`;
    // each farmer has their own spot by the house, so friends don't start inside each other
    let h = 0; for (const ch of me) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    let at = { x: HOME.x + ((h % 7) - 3) * 1.4, y: HOME.y + (((h >> 3) % 5) - 2) * 1.4 };
    try { const s = JSON.parse(localStorage.getItem(this.key) || 'null'); if (s && Number.isFinite(s.x) && Number.isFinite(s.y)) at = s; } catch { /* fresh */ }
    this.walker = new Walker(at.x, at.y);
    this.walker.place(at.x, at.y, this.blocked);
    this.farmer = new Farmer3D(colour);
    this.farmer.onStep = s => this.step(s);
    world.scene.add(this.farmer.root);
    this.farmer.onClonk = s => sfx('clonk', { gain: 0.25 + 0.5 * s, gap: 0.04 });
    this.farmer.rejoinAt = (x, y) => { this.walker.place(x, y, this.blocked); this.farmer.root.position.x = this.walker.x; this.farmer.root.position.z = this.walker.y; };
    this.farmer.onRejoin = () => { sfx('snap', { gain: 0.6 }); this.sendT = 99; };
    this.friends.onClonk = (f, s) => { const g = this.hearAt(f.x, f.y); if (g > 0.05) sfx('clonk', { gain: g * (0.2 + 0.4 * s), gap: 0.04 }); };
    this.stick = new WalkStick({ getIn: () => this.getIn() });
  }

  /** Is walk mode switched on (and allowed here)? */
  get on() { return allowed && settings.walk !== false; }
  /** While walking is on, WASD / arrows move the farmer, not the map. */
  get ownsKeys() { return this.on && !this.hooks.busy(); }

  /** Scenery, water and machines are solid. */
  private blocked = (x: number, y: number, r: number): boolean => {
    if (sceneryHit(x, y, r)) return true;
    // friends are solid, but you can always step away from one you're standing in
    for (const f of this.friends.around()) {
      const dx = f.x - x, dy = f.y - y, rr = 0.36 + r, d2 = dx * dx + dy * dy;
      if (d2 < rr * rr && d2 < (f.x - this.walker.x) ** 2 + (f.y - this.walker.y) ** 2) return true;
    }
    // the uncle on the porch step (walk/uncle.ts) is solid too
    { const dx = UNCLE_SPOT.x - x, dy = UNCLE_SPOT.y + 0.35 - y, rr = 0.45 + r, d2 = dx * dx + dy * dy;
      if (d2 < rr * rr && this.walker && d2 < (UNCLE_SPOT.x - this.walker.x) ** 2 + (UNCLE_SPOT.y + 0.35 - this.walker.y) ** 2) return true; }
    for (const v of this.state().vehicles) {
      if (Math.abs(v.pos.x - x) > 14 || Math.abs(v.pos.y - y) > 14) continue;
      const p = this.world.pose(v);
      // the whole machine is solid (a box round its body) — but if one has rolled onto you, you can still step out
      const d = outsideFootprint(v.model, p.pos, p.dir, x, y).d;
      if (d < r && (!this.walker || d < outsideFootprint(v.model, p.pos, p.dir, this.walker.x, this.walker.y).d)) return true;
    }
    return false;
  };

  /** The camera follows the farmer (after you touch the stick or a key). */
  private attach() {
    if (this.attached) return;
    this.attached = true;
    const w = this.world;
    w.follow = null; w.chase = null; w.cam.chaseAz = null;
    w.followPoint = () => ({ x: this.walker.x, y: this.walker.y });
    w.dirty = true;
  }
  /** Dragging the map lets the camera go (the farmer stays where they are). */
  detach() {
    if (!this.attached) return;
    this.attached = false;
    const w = this.world;
    w.followPoint = null;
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

  private getIn() {
    if (this.near === null) return;
    const id = this.near;
    this.walker.jump();
    if (this.nearFix) { sfx('clank', { gain: 0.6 }); this.hooks.repair?.(id); return; }
    sfx('whoosh', { gain: 0.4 });
    setTimeout(() => this.hooks.enterDrive(id), 180);
  }

  private step(strength: number) {
    const w = this.walker;
    sfx('step', { gain: 0.25 + 0.35 * strength, gap: 0.12 });
    if (strength > 0.5) for (let i = 0; i < 2; i++) this.world.fx.spawn('dust', w.x - Math.cos(w.face) * 0.3, w.y - Math.sin(w.face) * 0.3, 0.08,
      { size: 0.35 + 0.25 * strength, vx: (Math.random() - 0.5) * 0.8 - w.vx * 0.1, vy: (Math.random() - 0.5) * 0.8 - w.vy * 0.1, vz: 0.5, c: '#B39A78' });
  }

  /** How loud something at (x, y) is for us: full close by, nothing past 40 m. */
  private hearAt(x: number, y: number) { const t = this.world.cam; return Math.max(0, 1 - Math.hypot(x - t.x, y - t.y) / 40); }

  /** A friend's farmer moved or bumped someone (from co-op). */
  heard(m: FootMsg) {
    if (m.k === 'walk') { this.friends.heard(m.by, m.p); return; }
    const f = this.friends.all.get(m.by);
    if (m.to === this.me) this.knockedApart(m.vx, m.vy, f ? this.hearAt(f.x, f.y) : 1);
  }

  /** Knocked to bits: everything flies off along (vx, vy) and clicks back together a second later. */
  knockedApart(vx: number, vy: number, loud = 1) {
    if (!this.on || this.hooks.busy() || this.clock - this.lastBonk < BONK_COOLDOWN) return false;
    const w = this.walker;
    this.farmer.root.position.set(w.x, heightAt(w.x, w.y) + w.z, w.y);  // fly apart from exactly where you stand
    if (!this.farmer.breakApart(vx, vy)) return false;
    this.lastBonk = this.clock;
    this.knocks++; this.knock = [vx, vy];
    this.walker.vx = this.walker.vy = 0;
    sfx('bonk', { gain: 0.5 + 0.4 * loud, gap: 0.1 });
    if (typeof navigator !== 'undefined' && settings.haptics !== false) navigator.vibrate?.(60);
    this.sendT = 99;
    return true;
  }

  /** Our farmer's spot, to the friends: ten times a second while moving, once a second standing still. */
  private share(dt: number, vis: boolean) {
    if (!this.hooks.send) return;
    const w = this.walker, busyMoving = vis && (w.speed > 0.05 || !w.grounded || this.farmer.broken);
    this.sendT += dt;
    if (this.sendT < (busyMoving ? 0.1 : 1) && this.sentVis === +vis) return;
    this.sendT = 0; this.sentVis = +vis;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    this.hooks.send({ k: 'walk', by: this.me, p: [r2(w.x), r2(w.y), r2(w.z), r2(w.face), r2(w.vx), r2(w.vy), +vis, this.knocks, r2(this.knock[0]), r2(this.knock[1])] });
  }

  /** A machine driving into you faster than a brisk walk knocks you to bits, flung along its way. */
  private hitByMachines() {
    const w = this.walker;
    if (w.z > 1.2) return;                                                 // jumped clean over… well, nearly
    for (const v of this.state().vehicles) {
      if (Math.abs(v.speed) < MACHINE_KNOCK || Math.abs(v.pos.x - w.x) > 14 || Math.abs(v.pos.y - w.y) > 14) continue;
      const p = this.world.pose(v);
      // the moment any part of the machine's body box touches you
      const o = outsideFootprint(v.model, p.pos, p.dir, w.x, w.y);
      if (o.d > 0.36 + 0.08) continue;
      const nx = o.nx, ny = o.ny;
      // only if it's coming at you (not just you walking into its side)
      const vx = p.dir.x * v.speed, vy = p.dir.y * v.speed;
      if (vx * nx + vy * ny < MACHINE_KNOCK * 0.5) continue;
      const hit = Math.abs(v.speed);
      if (this.knockedApart(vx * 0.9 + nx * (1.5 + hit * 0.25), vy * 0.9 + ny * (1.5 + hit * 0.25))) {
        sfx('thunk', { gain: 0.7, gap: 0.1 });
        for (let i = 0; i < 8; i++) this.world.fx.spawn('dust', w.x, w.y, 0.6, { size: 0.5, vx: vx * 0.3 + (Math.random() - 0.5) * 3, vy: vy * 0.3 + (Math.random() - 0.5) * 3, vz: 1.5, c: '#E8D9B8' });
      }
      return;
    }
  }

  /** Run into a friend hard and you both fly to bits. */
  private bumps() {
    const w = this.walker;
    for (const f of this.friends.around()) {
      const dx = w.x - f.x, dy = w.y - f.y, d = Math.hypot(dx, dy);
      if (d > 0.95 || d < 1e-3 || Math.abs(w.z - f.z) > 0.8) continue;
      const nx = dx / d, ny = dy / d;
      // how fast we're coming together along the line between us
      const closing = -((w.vx - f.vx) * nx + (w.vy - f.vy) * ny);
      if (closing < BONK_SPEED) continue;
      const k = 0.55 * closing;
      if (!this.knockedApart(nx * k, ny * k)) return;
      f.farmer.breakApart(-nx * k, -ny * k);                              // theirs flies apart on our screen right away
      this.hooks.send?.({ k: 'bonk', by: this.me, to: f.user, vx: -nx * k, vy: -ny * k });
      for (let i = 0; i < 8; i++) this.world.fx.spawn('dust', (w.x + f.x) / 2, (w.y + f.y) / 2, 0.8, { size: 0.5, vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 3, vz: 1.5, c: '#E8D9B8' });
      return;
    }
  }

  update(dt: number) {
    const on = this.on, busy = this.hooks.busy();
    this.clock += dt;
    this.stick.show(on && !busy);
    this.farmer.setVisible(on && !busy);
    this.friends.update(dt);
    this.share(dt, on && !busy);
    const w0 = this.walker;
    this.world.walkTags = [...this.friends.around(), ...[...this.friends.all.values()].filter(f => f.visible && f.farmer.broken)]
      .map(f => ({ user: f.user, x: f.x, y: f.y, z: heightAt(f.x, f.y) + f.z, self: false }));
    if (on && !busy) this.world.walkTags.push({ user: this.me, x: w0.x, y: w0.y, z: heightAt(w0.x, w0.y) + w0.z, self: true });
    if (!on) { this.detach(); this.stick.offer(null); return; }
    if (busy) { this.wasBusy = true; this.attached = false; this.world.followPoint = null; return; }
    if (this.wasBusy) this.wasBusy = false;
    if (this.farmer.broken) {
      // in bits: no moving, no jumping — the camera keeps watching
      this.stick.takeJump(); this.walker.vx = this.walker.vy = 0;
      this.farmer.update(dt, w0.x, w0.y, heightAt(w0.x, w0.y), w0.z, w0.face, 0, 0, false, 0);
      this.world.dirty = true;
      return;
    }
    const [sx, sy] = this.stick.vec();
    if (this.stick.pushed) this.attach();
    const cam = this.world.cam, az = Math.PI / 4 - cam.yaw * Math.PI / 2;
    const [ix, iy] = stickToWorld(sx, sy, az);
    const w = this.walker;
    if (this.stick.takeJump()) { this.attach(); if (w.jump()) sfx('whoosh', { gain: 0.25, gap: 0.2 }); }
    this.hitByMachines();
    if (this.farmer.broken) return;
    this.bumps();                                                          // before the step: a hard run-in stops you dead
    if (this.farmer.broken) return;
    w.step(dt, ix, iy, this.blocked);
    if (w.landed > 0.3) { sfx('step', { gain: 0.6 * w.landed, gap: 0.05 }); this.step(0.8); }
    this.farmer.update(dt, w.x, w.y, heightAt(w.x, w.y), w.z, w.face, w.speed, w.turn, !w.grounded, w.landed);
    // keep drawing while moving (and a moment after, for the wobble); idle breathing rides the ambient frames
    this.stillFor = w.speed > 0.05 || !w.grounded ? 0 : this.stillFor + dt;
    if (this.stillFor < 1.2) this.world.dirty = true;
    // a machine within reach: offer to get in
    // …or a crashed one lying in bits: offer to repair it (from a little further, the bits are spread out)
    let best: number | null = null, bd = 1.6, fix = false, engine = false;               // metres from the machine's side
    for (const v of this.state().vehicles) {
      if (!drivable(v) || (v.drive && v.drive.by)) continue;
      if (Math.abs(v.pos.x - w.x) > 14 || Math.abs(v.pos.y - w.y) > 14) continue;
      const p = this.world.pose(v);
      // a blown engine (sim/engine.ts): fix it from beside the machine or from where the engine landed
      const broken = !!v.wreck || !!v.engineOut;
      let d = outsideFootprint(v.model, p.pos, p.dir, w.x, w.y).d - (v.wreck ? 1.6 : 0);
      if (v.engineOut) { const e = this.world.engineSpot(v); if (e) d = Math.min(d, Math.hypot(e.x - w.x, e.y - w.y) - 0.6); }
      if (d < bd) { bd = d; best = v.id; fix = broken; engine = !v.wreck && !!v.engineOut; }
    }
    if (best !== this.near || fix !== this.nearFix || engine !== this.nearEngine) {
      this.near = best; this.nearFix = fix; this.nearEngine = engine;
      this.stick.offer(best === null ? null : fix ? (engine ? 'Fix engine' : 'Repair') : 'Get in', fix ? '🔧' : '🚜');
    }
    this.saveT += dt;
    if (this.saveT > 2) { this.saveT = 0; try { localStorage.setItem(this.key, JSON.stringify({ x: Math.round(w.x * 10) / 10, y: Math.round(w.y * 10) / 10 })); } catch { /* private mode */ } }
  }
}
