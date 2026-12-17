// Juice director (§23): turns sim events and per-frame vehicle state into particles,
// floating numbers, sounds, engine loops, ambience and music context. Client-only.
import { CROPS } from './data/crops';
import { GOODS } from './data/goods';
import { MACHINES } from './data/machines';
import { POIS } from './data/map';
import { haptic, settings } from './audio/core';
import { needsPower, toolWorking } from './sim/manual';
import { sfx } from './audio/sfx';
import { STRAIN_BLOW } from './sim/engine';
import { shifting, specOf } from './sim/drivetrain';
import { updateEngines, type EngineInput, type Layer } from './audio/engines';
import { updateAmbience } from './audio/ambience';
import { lookOf } from './render/seasonlook';
import { weatherOn } from './sim/weather';
import { setMusicContext, setMusicMode } from './audio/music';
import type { SimEvent } from './sim/events';
import type { GameState } from './sim/state';
import { fieldOpXp } from './sim/progression';
import { YARD_GATE } from './sim/market';
import type { WorldRenderer } from './render/world';
import { fmt } from './render/world';
import type { Hud } from './ui/hud';

const CONFETTI = ['#F06B5A', '#F2B632', '#5BAA45', '#3E7FB8', '#E07B2A', '#FFF7E6'];

export class Juice {
  private emit = new Map<number, number>(); // per-vehicle emitter accumulators
  /** last frame's engine load and the black-smoke burst after a hard stamp on the pedal, per machine */
  private loadWas = new Map<number, number>(); private soot = new Map<number, number>();
  private gullT = new Map<number, number>();
  private sparkT = 0;
  private plinkQueue: { at: number; n: number }[] = [];

  constructor(private world: WorldRenderer, private hud: Hud, private state: () => GameState, private me: string) {
    setMusicMode('game');
  }

  private get fx() { return this.world.fx; }
  private reduce() { return settings.reduceMotion; }

  /** Positional gain & pan for a world point (§24.1): fades over ~80 m from the view centre. */
  /** A bit of a crashed machine landing. */
  clonk(x: number, y: number, strength: number) { const pl = this.place(x, y); if (pl.gain > 0.03) sfx('clonk', { ...pl, gain: pl.gain * (0.3 + 0.6 * strength), gap: 0.03 }); }
  private place(x: number, y: number): { gain: number; pan: number } {
    const cam = this.world.cam;
    const d = Math.hypot(x - cam.x, y - cam.y);
    const radius = 50 + 40 / Math.max(0.3, cam.zoom);
    const zoomF = Math.min(1, 0.45 + cam.zoom * 0.5);
    const [sx] = cam.toScreen(x, y);
    return { gain: Math.max(0, 1 - d / radius) * zoomF, pan: (sx / Math.max(1, cam.W)) * 1.6 - 0.8 };
  }

  /** Crashes this phone showed before the farm confirmed them (net/predict.ts): vehicle → when. */
  private shownWreck = new Map<number, number>();
  /** A crash this phone drove into, shown at once; the farm's wreck event a moment later stays quiet. */
  predictWreck(id: number, mine: boolean) {
    const v = this.state().vehicles.find(x => x.id === id);
    if (!v) return;
    this.shownWreck.set(id, performance.now());
    this.wreckFx(v, mine);
  }
  /** A crash: a big wooden-metal thwack, a burst of dust, the phone shakes. */
  private wreckFx(v: { pos: { x: number; y: number } }, mine: boolean) {
    const pl = this.place(v.pos.x, v.pos.y);
    sfx('bonk', { ...pl, gain: Math.min(1, pl.gain * 1.4), gap: 0.1 }); sfx('clank', { ...pl, gap: 0.1 }); sfx('thunk', { ...pl, gap: 0.05 });
    if (mine) haptic(120);
    for (let i = 0; i < 16; i++) this.fx.spawn('dust', v.pos.x + (Math.random() - 0.5) * 3, v.pos.y + (Math.random() - 0.5) * 3, 0.8, { size: 0.8, vx: (Math.random() - 0.5) * 5, vy: (Math.random() - 0.5) * 5, vz: 2 + Math.random() * 2, c: '#D9C8A8' });
  }

  onEvent(e: SimEvent) {
    const s = this.state();
    const field = (id: number) => s.fields.find(f => f.id === id);
    const veh = (id: number) => s.vehicles.find(v => v.id === id);
    switch (e.k) {
      case 'jobStart': {
        const t = veh(e.tractor);
        if (!t) break;
        const pl = this.place(t.pos.x, t.pos.y);
        if (t.model === 'h_contract') sfx('horn', { ...pl, gain: Math.max(0.3, pl.gain) });
        else sfx('cough', pl);
        // exhaust puff on start
        for (let i = 0; i < 6; i++) this.fx.spawn('puff', t.pos.x + t.dir.x * 0.6, t.pos.y + t.dir.y * 0.6, 2.4, { vx: (Math.random() - 0.5), vy: (Math.random() - 0.5), vz: 1.5 + Math.random(), delay: i * 0.12 });
        break;
      }
      case 'hitch': { const t = veh(e.tractor); if (t) { sfx(e.off ? 'thunk' : 'clank', this.place(t.pos.x, t.pos.y)); haptic(e.off ? 12 : 25); } break; }
      case 'power': { const v = veh(e.vehicle); if (v) sfx(e.on ? 'whoosh' : 'pour_stop', { ...this.place(v.pos.x, v.pos.y), gap: 0.3 }); break; }
      case 'wreck': {
        // already shown on this phone when it drove into it (predictWreck): don't bang twice
        const at = this.shownWreck.get(e.vehicle);
        this.shownWreck.delete(e.vehicle);
        if (at !== undefined && performance.now() - at < 4000) break;
        const v = veh(e.vehicle);
        if (v) this.wreckFx(v, e.driver === this.me);
        break;
      }
      case 'strain': {
        // the engine starts to lug: a shudder in the hands
        const v = veh(e.vehicle);
        if (v && e.by === this.me) haptic(40);
        break;
      }
      case 'engineOut': {
        // the engine lets go: a bang, a black cloud, the driver thrown out coughing
        const v = veh(e.vehicle);
        if (!v) break;
        const pl = this.place(v.pos.x, v.pos.y), len = MACHINES[v.model].length;
        sfx('blowout', { ...pl, gain: Math.min(1, pl.gain * 1.3), gap: 0.1 });
        setTimeout(() => sfx('thunk', { ...pl, gap: 0.05 }), 650);
        const fx = v.pos.x + v.dir.x * len * 0.3, fy = v.pos.y + v.dir.y * len * 0.3;
        for (let i = 0; i < 26; i++) this.fx.spawn('smoke', fx + (Math.random() - 0.5) * 1.5, fy + (Math.random() - 0.5) * 1.5, 2.2, { size: 1 + Math.random(), c: i % 3 ? '#26221F' : '#4A4440', vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 3, vz: 1.5 + Math.random() * 2.5, max: 2.5 + Math.random() * 1.5, delay: i * 0.03 });
        if (e.driver) {
          if (e.driver === this.me) haptic(150);
          // whoever was driving coughs in the smoke
          setTimeout(() => { sfx('hack', { ...pl, gap: 0.2 }); this.world.emote(e.driver!, '😵‍💫'); }, 900);
          setTimeout(() => sfx('hack', { ...pl, gain: pl.gain * 0.7, gap: 0.2 }), 2600);
        }
        break;
      }
      case 'repaired': {
        const v = veh(e.vehicle);
        if (!v) break;
        const pl = this.place(v.pos.x, v.pos.y);
        sfx('snap', { ...pl, gap: 0.1 }); setTimeout(() => sfx('sparkle', pl), 700);
        this.fx.burst('sparkle', v.pos.x, v.pos.y, 2, 14, 2);
        break;
      }
      case 'bump': {
        const v = veh(e.vehicle);
        if (!v) break;
        sfx('thunk', { ...this.place(v.pos.x, v.pos.y), gap: 0.25 });
        this.world.kick(v.id, e.strength);
        if (v.drive?.by === this.me) haptic(Math.min(60, 15 + e.strength * 8));
        for (let i = 0; i < 5; i++) this.fx.spawn('dust', v.pos.x + v.dir.x * 2, v.pos.y + v.dir.y * 2, 0.5, { vx: (Math.random() - 0.5) * 2, vy: (Math.random() - 0.5) * 2, vz: 1, c: '#A88660' });
        break;
      }
      case 'lower': {
        const v = veh(e.vehicle);
        if (!v) break;
        const pl = this.place(v.pos.x, v.pos.y);
        if (!e.down) { sfx('thunk', { ...pl, gap: 0.5 }); break; }
        const tool = MACHINES[v.model].tool;
        sfx(tool === 'seeder' ? 'hopper' : tool === 'harvester' ? 'whoosh' : 'clank', { ...pl, gap: 0.5 });
        break;
      }
      case 'fieldDone': {
        const f = field(e.fieldId);
        if (!f) break;
        const r = f.rect, cx = r.x + r.w / 2, cy = r.y + r.h / 2;
        this.fx.glow(r, e.perfect ? '#FFE48A' : '#FFF7E6');
        sfx('chime');
        if (e.hand) {
          // the reward for driving yourself (§1a.4)
          this.fx.floatText(cx, cy, `+${e.xp ?? 0} ⭐`, { colour: '#3E7A2F', big: true });
          this.fx.floatText(cx, cy, e.perfect ? 'Hand-driven! ✨ Perfect' : 'Hand-driven! +25%', { z: 1, max: 2.6, colour: '#B07A10' });
          if (e.by === this.me) { haptic(40); this.hud.toast(`🎮 Hand-driven! +${e.xp ?? 0} ⭐${e.perfect ? ' · ✨ Perfect' : ''}`); }
          this.fx.sparkleRect(r, this.reduce() ? 8 : e.perfect ? 40 : 20, 1.2);
          if (e.perfect) setTimeout(() => sfx('sparkle'), 300);
        } else if (e.kind !== 'harvest') {
          const xp = fieldOpXp(r.w * r.h, e.perfect);
          this.fx.floatText(cx, cy, `+${xp} ⭐`, { colour: '#3E7A2F' });
          // "fresh soil" sparkle sweep across the field
          this.fx.sparkleRect(r, this.reduce() ? 8 : e.perfect ? 40 : 20, 1.2);
          if (e.perfect) setTimeout(() => sfx('sparkle'), 300);
        }
        break;
      }
      case 'stage': {
        const f = field(e.fieldId);
        if (!f) break;
        if (e.state === 'GROW1') {
          // sprouts pop row by row: a wave of rising plinks (§23 Sow)
          this.fx.sparkleRect(f.rect, this.reduce() ? 6 : 24, 1.8);
          const pl = this.place(f.rect.x + f.rect.w / 2, f.rect.y + f.rect.h / 2);
          if (pl.gain > 0.05) for (let i = 0; i < 6; i++) this.plinkQueue.push({ at: performance.now() + i * 260, n: i * 2 });
        }
        if (e.state === 'READY') { this.fx.sparkleRect(f.rect, 30, 1); sfx('sparkle'); }
        break;
      }
      case 'harvested': {
        const f = field(e.fieldId);
        if (!f) break;
        const r = f.rect, cx = r.x + r.w / 2, cy = r.y + r.h / 2;
        const name = GOODS[e.good]?.name.toLowerCase() ?? CROPS[e.good].name;
        this.fx.floatText(cx, cy, t => `🌾 ${fmt(Math.round(e.litres * t))} L ${name}`, { big: true, max: 2.8, z: 4 });
        if (e.perfect) { this.fx.floatText(cx, cy, 'Perfect Yield ✨', { z: 1, max: 2.4, colour: '#B07A10' }); this.fx.sparkleRect(r, 40, 1); sfx('sparkle'); }
        this.fx.glow(r, '#FFE48A');
        sfx('chime');
        break;
      }
      case 'full': {
        const v = veh(e.vehicle);
        if (v) { sfx('full', this.place(v.pos.x, v.pos.y)); this.fx.floatText(v.pos.x, v.pos.y, 'Full!', { z: 7, colour: '#C0392B' }); }
        break;
      }
      case 'stored': sfx('pour_stop', this.place(516, 741)); break;
      case 'truck': {
        sfx('horn', { ...this.place(YARD_GATE.x, YARD_GATE.y), gap: 0.3 });
        break;
      }
      case 'sold': {
        const town = POIS.find(p => p.id === 'town')!.rect;
        const [sx, sy] = this.world.cam.toScreen(town.x + 110, town.y);
        const onScreen = sx > 0 && sy > 0 && sx < this.world.cam.W && sy < this.world.cam.H;
        this.hud.flyCoins(onScreen ? sx : this.world.cam.W / 2, onScreen ? sy : this.world.cam.H * 0.6, Math.min(14, 4 + Math.floor(e.coins / 300)));
        sfx('kaching');
        const per1000 = (e.coins / e.litres) * 1000 / 0.95;
        if (per1000 >= GOODS[e.good].base * 1.1) setTimeout(() => this.hud.toast('📈 Great price!'), 500);
        break;
      }
      case 'overflow': sfx('coin'); break;
      case 'reputation': this.hud.reputation(e.level); break;
      case 'goal': if (e.by === this.me && e.done) { sfx('chime'); this.hud.toast(`🎯 Goal reached: ${e.name}! Pick the next one whenever you like`); } break;
      case 'milestone': {
        sfx('level_up');
        this.hud.milestone(e.id, e.coins, e.title);
        if (e.coins) this.hud.flyCoins(this.world.cam.W / 2, this.world.cam.H * 0.45, Math.min(12, 3 + Math.floor(e.coins / 200)));
        const cam = this.world.cam;
        if (!this.reduce()) for (let i = 0; i < 90; i++) {
          this.fx.spawn('confetti', cam.x + (Math.random() - 0.5) * 60 / cam.zoom, cam.y + (Math.random() - 0.5) * 60 / cam.zoom, 25 + Math.random() * 15,
            { c: CONFETTI[i % CONFETTI.length], vx: (Math.random() - 0.5) * 6, vy: (Math.random() - 0.5) * 6, delay: Math.random() * 0.4 });
        }
        break;
      }
      case 'error': if (e.by === this.me) sfx('error'); break;
      case 'taskDone': {
        if (e.by !== this.me) break;
        sfx('stamp'); haptic(25);
        this.hud.toast(`✅ Daily task done! +${fmt(e.coins)} 🪙 +${e.xp} ⭐`);
        this.hud.flyCoins(this.world.cam.W / 2, this.world.cam.H * 0.4, 6);
        break;
      }
      case 'chestReady': if (e.by === this.me) { sfx('chime'); this.hud.toast('🎁 All 3 tasks done — open today’s chest on the 🏠 Farm tab!'); } break;
      case 'chest': {
        if (e.by !== this.me) break;
        sfx('fanfare'); haptic(50);
        this.hud.flyCoins(this.world.cam.W / 2, this.world.cam.H * 0.5, 14);
        this.hud.toast(`🎁 +${fmt(e.coins)} 🪙 +${e.xp} ⭐${e.streak > 1 ? ` · 🔥 ${e.streak}-day streak bonus` : ''}`);
        const cam = this.world.cam;
        if (!this.reduce()) for (let i = 0; i < 60; i++) {
          this.fx.spawn('confetti', cam.x + (Math.random() - 0.5) * 40 / cam.zoom, cam.y + (Math.random() - 0.5) * 40 / cam.zoom, 20 + Math.random() * 10,
            { c: CONFETTI[i % CONFETTI.length], vx: (Math.random() - 0.5) * 5, vy: (Math.random() - 0.5) * 5, delay: Math.random() * 0.3 });
        }
        break;
      }
      case 'bills': if (e.interest) this.hud.toast(`🏦 Season interest −${fmt(e.interest)} · upkeep −${fmt(e.upkeep)}`); break;
      case 'welcomeTractor': { const v = veh(e.id); if (v) this.fx.sparkleRect({ x: v.pos.x - 3, y: v.pos.y - 3, w: 6, h: 6 }, 24, 1); } break;
      case 'bought': if (e.what === 'machine') { const v = veh(e.id); if (v) { this.fx.sparkleRect({ x: v.pos.x - 3, y: v.pos.y - 3, w: 6, h: 6 }, 16, 1); } } break;
      case 'loaded': {
        const v = veh(e.vehicle);
        if (v && this.state().vehicles.some(t => t.drive?.by === this.me && t.implement === v.id)) {
          sfx('plink'); haptic(20);
          this.hud.toast(`📦 Loaded ${fmt(e.litres)} L of ${GOODS[e.good].name.toLowerCase()} — drive smooth for ⭐⭐⭐`);
        } else if (v && this.state().vehicles.some(t => t.drive?.by === this.me && t.kind === 'harvester')) {
          sfx('plink'); haptic(20);
          this.hud.toast(`🌾 ${fmt(e.litres)} L of ${GOODS[e.good].name.toLowerCase()} into the trailer`);
        }
        break;
      }
      case 'delivered': {
        if (e.by !== this.me) break;
        sfx('kaching'); haptic(40);
        this.hud.flyCoins(this.world.cam.W / 2, this.world.cam.H * 0.45, 10);
        const stars = '⭐'.repeat(e.stars);
        this.hud.toast(`🤝 ${e.order ? `${e.order} is happy!` : `Sold at ${e.drop}`} +${fmt(e.coins)} 🪙${e.tip ? ` (+${fmt(e.tip)} tip)` : ''} +${e.xp} ⭐ · ${stars}`);
        if (!this.reduce()) { const cam = this.world.cam; for (let i = 0; i < 40; i++) this.fx.spawn('confetti', cam.x + (Math.random() - 0.5) * 30 / cam.zoom, cam.y + (Math.random() - 0.5) * 30 / cam.zoom, 15 + Math.random() * 8, { c: CONFETTI[i % CONFETTI.length], vx: (Math.random() - 0.5) * 4, vy: (Math.random() - 0.5) * 4, delay: Math.random() * 0.3 }); }
        break;
      }
      case 'hired': if (e.by === this.me && e.wage) this.hud.toast(`🧑‍🌾 Hired driver on the job · wage ${fmt(e.wage)} 🪙`); break;
      case 'soldMachine': if (e.by === this.me) this.hud.toast(`🤝 Sold for ${fmt(e.coins)} coins`); break;
    }
  }

  /** Called every animation frame. */
  update(dt: number) {
    const s = this.state();
    const fx = this.fx;
    fx.cap = this.reduce() ? 400 : (matchMedia('(pointer: coarse)').matches ? 1500 : 4000);
    const engines: EngineInput[] = [];
    const now = performance.now();
    while (this.plinkQueue.length && this.plinkQueue[0].at <= now) sfx('plink', { n: this.plinkQueue.shift()!.n, gain: 0.8 });

    for (const v of s.vehicles) {
      const def = MACHINES[v.model];
      // a blown engine smoulders where it landed, and the empty bonnet wisps
      if (v.engineOut && !this.reduce() && Math.random() < dt * 3) {
        const ep = this.world.engineSpot(v);
        if (ep) fx.spawn('smoke', ep.x + (Math.random() - 0.5) * 0.4, ep.y + (Math.random() - 0.5) * 0.4, 0.6, { c: '#3A3531', size: 0.6, vz: 0.8, max: 2.2 });
      }
      const running = v.mode !== 'parked' && v.kind !== 'implement' && v.kind !== 'trailer';
      if (!running) continue;
      const pose = this.world.pose(v);
      const pl = this.place(pose.pos.x, pose.pos.y);
      const impl = v.implement !== undefined ? s.vehicles.find(x => x.id === v.implement) : undefined;
      const tool = impl ? MACHINES[impl.model].tool : def.tool;
      const lowered = toolWorking(s, v);
      // a plough or cultivator is only dragged: it works (and makes any noise) only while the machine moves
      const drawn = lowered && !needsPower(tool), rolling = Math.abs(v.speed) > 0.3;
      const working = lowered && (!drawn || rolling);
      let layer: Layer = null;
      if (v.mode === 'unloading') layer = 'pour';
      else if (lowered) layer = tool === 'plough' ? 'plough' : tool === 'cultivator' ? 'cultivator' : tool === 'seeder' ? 'seeder' : tool === 'harvester' ? 'harvester' : null;
      const max = (def.roadSpeed ?? 7);
      // accelerator: the driver's pedal when it pushes the way the machine is going (or from a standstill),
      // a hired driver's steady throttle otherwise; pushing against the motion is braking
      const moving = Math.abs(v.speed) > 0.3, pedal = v.drive ? v.drive.throttle / 100 : 0;
      const against = v.drive && moving && Math.sign(pedal) !== Math.sign(v.speed) && pedal !== 0;
      const push = v.drive ? (against ? 0 : Math.abs(pedal)) : working ? 0.7 : moving ? 0.45 : 0;
      // the real engine of a hand-driven machine (sim/drivetrain.ts): its revs, load and gear drive the sound and the smoke
      const en = v.drive?.eng, sp = en ? specOf(v.model) : null;
      engines.push({ id: v.id, model: v.model, size: def.length, spd: v.speed, max, push, braking: !!against, working: lowered && !drawn, drag: drawn,
        gear: v.drive?.gear, strain: Math.min(1, (v.strain ?? 0) / STRAIN_BLOW),
        eng: en && sp ? { rpm: (en.rpm - sp.idle) / (sp.rated - sp.idle), load: en.load, gear: en.gi, range: en.range, lug: en.lug, shifting: shifting(en), old: v.model === 't_rusty', hydro: sp.hydro, auto: !!sp.tc } : undefined,
        layer, gain: pl.gain, pan: pl.pan, running: true, mine: this.world.chase === v.id });
      // how hard it works (0..1), how badly it lugs, and a black puff when the pedal is stamped on (the turbo still to catch up)
      const load = en ? en.load : working ? 0.7 : moving ? 0.35 : 0.15;
      const lug = Math.max(Math.min(1, (v.strain ?? 0) / STRAIN_BLOW), en ? Math.max(0, en.lug - 0.15) / 0.85 : 0);
      const was = this.loadWas.get(v.id) ?? load;
      let soot = (this.soot.get(v.id) ?? 0) * Math.exp(-dt * 1.6);
      if (load - was > 0.35 && load > 0.7) soot = 1;
      this.loadWas.set(v.id, load); this.soot.set(v.id, soot);

      // emitters (rate-limited per vehicle)
      let acc = (this.emit.get(v.id) ?? 0) + dt;
      const rate = this.reduce() ? 0.12 : 0.04;
      while (acc > rate) {
        acc -= rate;
        // exhaust: faint at idle, thicker and greyer as the load rises; a black cloud when it's stamped on or lugs
        const dark = Math.max(lug, soot * 0.8);
        if (Math.random() < (dark > 0.1 ? 0.85 : 0.18 + 0.55 * load)) {
          const ex = pose.pos.x + pose.dir.x * def.length * 0.3, ey = pose.pos.y + pose.dir.y * def.length * 0.3;
          fx.spawn('smoke', ex, ey, v.kind === 'harvester' ? 4.3 : 2.5, { vx: -pose.dir.x * 0.5, vy: -pose.dir.y * 0.5, vz: 1 + dark + load * 0.5,
            size: 0.4 + 0.45 * load + dark * 0.9,
            ...(dark > 0.1 ? { c: dark > 0.5 ? '#231F1C' : '#4A4440', max: 2 + dark * 1.5 } : load > 0.75 ? { c: '#6E6862' } : {}) });
        }
        if (!working) continue;
        const src = v.kind === 'harvester' ? { x: pose.pos.x - pose.dir.x * def.length * 0.5, y: pose.pos.y - pose.dir.y * def.length * 0.5 } : impl ? this.world.pose(impl).pos : pose.pos;
        const side = (Math.random() - 0.5) * (MACHINES[impl?.model ?? v.model].width ?? 3);
        const sx = src.x - pose.dir.y * side, sy = src.y + pose.dir.x * side;
        if (tool === 'plough' || tool === 'cultivator') fx.spawn('dust', sx, sy, 0.3, { vx: -pose.dir.x * 0.6 + (Math.random() - 0.5), vy: -pose.dir.y * 0.6 + (Math.random() - 0.5), vz: 0.8, c: tool === 'plough' ? '#8B6440' : '#A88660' });
        else if (tool === 'seeder') fx.spawn('seed', sx, sy, 0.9, { vx: (Math.random() - 0.5) * 2, vy: (Math.random() - 0.5) * 2, vz: 1.5 });
        else if (tool === 'harvester') {
          fx.spawn('chaff', sx, sy, 2.2, { vx: -pose.dir.x * 3 + (Math.random() - 0.5) * 2, vy: -pose.dir.y * 3 + (Math.random() - 0.5) * 2, vz: 1.5 + Math.random() });
          if (Math.random() < 0.4) fx.spawn('dust', sx, sy, 1, { c: '#D9C58E', vz: 1 });
        }
      }
      this.emit.set(v.id, acc);

      // gulls follow the plough (§23 Plough)
      if (working && tool === 'plough' && impl && !this.reduce()) {
        let g = (this.gullT.get(v.id) ?? 0) - dt;
        if (g <= 0) {
          g = 2.5 + Math.random() * 3;
          const ip = this.world.pose(impl).pos;
          const bx = ip.x - pose.dir.x * (3 + Math.random() * 5), by = ip.y - pose.dir.y * (3 + Math.random() * 5);
          fx.gull(bx + (Math.random() - 0.5) * 20, by + (Math.random() - 0.5) * 20, bx + (Math.random() - 0.5) * 2, by + (Math.random() - 0.5) * 2);
          if (Math.random() < 0.35) sfx('gull', { ...pl, gap: 2 });
        }
        this.gullT.set(v.id, g);
      }
    }
    updateEngines(engines);

    // ripe fields twinkle now and then (§22.6 READY)
    this.sparkT -= dt;
    if (this.sparkT <= 0) {
      this.sparkT = 1.2;
      const view = this.world.cam.viewBounds(0);
      for (const f of s.fields) {
        if (f.state !== 'READY' || !f.owned) continue;
        const r = f.rect;
        if (r.x > view.x + view.w || r.x + r.w < view.x || r.y > view.y + view.h || r.y + r.h < view.y) continue;
        fx.sparkleRect(r, 3);
      }
    }
    fx.update(dt);

    // ambience + music context
    const minute = s.clock.minute;
    updateAmbience(minute, true, lookOf(s.farmId, s.clock.day, minute).rain);
    setMusicContext({
      season: Math.floor(((s.clock.day - 1) % 24) / 6), minute, weather: weatherOn(s.farmId, s.clock.day),
      working: s.jobs.length > 0,
      driving: s.vehicles.some(v => v.drive && (v.drive.by === this.me || v.rider === this.me)),
      friends: Math.max(1, s.online?.length ?? 1),
    });
  }
}
