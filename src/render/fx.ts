// "Juice" visuals (§22.8, §23): pooled world-space particles, floating numbers and
// field glow pulses. particles3d draws the particles; floaters go on the 2D overlay. Render-only (Math.random is
// fine here: nothing in this file touches the simulation).
import type { Camera } from './camera';
import type { Rect } from '../data/map';

export type PKind = 'dust' | 'chaff' | 'seed' | 'smoke' | 'sparkle' | 'coin' | 'confetti' | 'gull' | 'puff';

export interface Particle {
  k: PKind; x: number; y: number; z: number; vx: number; vy: number; vz: number;
  life: number; max: number; size: number; c: string; g: number; drag: number; delay: number; rot: number; spin: number;
  /** gulls: where they glide toward */
  tx?: number; ty?: number;
}
interface Floater { x: number; y: number; z: number; text: string | ((t: number) => string); t: number; max: number; big: boolean; colour: string }
export interface Glow { r: Rect; t: number; max: number; c: string }

const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

export class Fx {
  readonly ps: Particle[] = [];
  private floaters: Floater[] = [];
  glows: Glow[] = [];
  /** max live particles (§22.8: 1 500 phone, 4 000 PC); reduce motion quarters it */
  cap = touch ? 1500 : 4000;
  time = 0;

  get active(): boolean { return this.ps.length > 0 || this.floaters.length > 0 || this.glows.length > 0; }

  spawn(k: PKind, x: number, y: number, z: number, o: Partial<Particle> = {}) {
    if (this.ps.length >= this.cap) this.ps.shift();
    const base: Record<PKind, [number, number, string, number, number]> = {
      // life, size, colour, gravity, drag
      dust: [1.2, 0.9, '#9A7550', -0.4, 1.6],
      chaff: [1.4, 0.35, '#E8D08A', 1.5, 1.2],
      seed: [0.5, 0.18, '#F3E3B0', 9, 0.5],
      smoke: [1.6, 0.5, '#8F8A84', -1.2, 1],
      puff: [0.9, 0.9, '#B9B2A8', -1.5, 2],
      sparkle: [0.9, 0.55, '#FFF3B0', 0, 2],
      coin: [1.3, 0.5, '#F2B632', 12, 0.3],
      confetti: [2.6, 0.45, '#F06B5A', 3, 1.2],
      gull: [5, 0.8, '#FFFFFF', 0, 0],
    };
    const [life, size, c, g, drag] = base[k];
    this.ps.push({ k, x, y, z, vx: 0, vy: 0, vz: 0, life: 0, max: life * (0.8 + Math.random() * 0.4), size: size * (0.7 + Math.random() * 0.6),
      c, g, drag, delay: 0, rot: Math.random() * 6.28, spin: (Math.random() - 0.5) * 8, ...o });
  }

  /** Sparkles scattered over a rect, optionally sweeping along x/y over `sweep` seconds. */
  sparkleRect(r: Rect, n: number, sweep = 0) {
    for (let i = 0; i < n; i++) {
      const u = Math.random();
      const along = r.w >= r.h;
      const x = r.x + (along ? u : Math.random()) * r.w, y = r.y + (along ? Math.random() : u) * r.h;
      this.spawn('sparkle', x, y, 0.5 + Math.random() * 1.5, { delay: sweep * u, vz: 0.6 });
    }
  }

  burst(k: PKind, x: number, y: number, z: number, n: number, speed: number, colours?: string[]) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, s = speed * (0.4 + Math.random() * 0.8);
      this.spawn(k, x, y, z, { vx: Math.cos(a) * s, vy: Math.sin(a) * s, vz: speed * (0.6 + Math.random()), c: colours ? colours[i % colours.length] : undefined } as Partial<Particle>);
    }
  }

  gull(x: number, y: number, tx: number, ty: number) {
    this.spawn('gull', x, y, 9 + Math.random() * 4, { tx, ty, max: 4 + Math.random() * 2 });
  }

  floatText(x: number, y: number, text: Floater['text'], o: { big?: boolean; max?: number; z?: number; colour?: string } = {}) {
    this.floaters.push({ x, y, z: o.z ?? 3, text, t: 0, max: o.max ?? 1.6, big: !!o.big, colour: o.colour ?? '#3E2F22' });
  }

  glow(r: Rect, c = '#FFF3B0') { this.glows.push({ r, t: 0, max: 1.4, c }); }

  update(dt: number) {
    this.time += dt;
    const ps = this.ps;
    let w = 0;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.delay > 0) { p.delay -= dt; ps[w++] = p; continue; }
      p.life += dt;
      if (p.life >= p.max) continue;
      if (p.k === 'gull' && p.tx !== undefined) {
        // glide toward the furrow behind the plough, land, then hop up and leave
        const f = p.life / p.max;
        const dx = p.tx - p.x, dy = p.ty! - p.y;
        p.x += dx * Math.min(1, dt * 1.6); p.y += dy * Math.min(1, dt * 1.6);
        p.z = f < 0.55 ? Math.max(0.1, p.z - dt * 4) : p.z + dt * 6;
      } else {
        const d = Math.max(0, 1 - p.drag * dt);
        p.vx *= d; p.vy *= d; p.vz = p.vz * d - p.g * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        if (p.z < 0) { if (p.k === 'seed' || p.k === 'chaff' || p.k === 'coin') continue; p.z = 0; p.vz = 0; }
      }
      p.rot += p.spin * dt;
      ps[w++] = p;
    }
    ps.length = w;
    for (const f of this.floaters) f.t += dt;
    this.floaters = this.floaters.filter(f => f.t < f.max);
    for (const g of this.glows) g.t += dt;
    this.glows = this.glows.filter(g => g.t < g.max);
  }

  /** Screen-space floating numbers (drawn on top of everything). */
  drawText(ctx: CanvasRenderingContext2D, cam: Camera) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const f of this.floaters) {
      const p = f.t / f.max;
      const ease = 1 - (1 - Math.min(1, p * 2)) ** 3;
      const [x, y] = cam.toScreen(f.x, f.y, f.z + ease * (f.big ? 4 : 6));
      const text = typeof f.text === 'string' ? f.text : f.text(Math.min(1, p / 0.7));
      const scale = f.big ? 1 + 0.25 * Math.max(0, 1 - p * 4) : 1;
      const fs = Math.round((f.big ? 26 : 16) * scale);
      ctx.font = `800 ${fs}px -apple-system, "Segoe UI", Roboto, sans-serif`;
      ctx.globalAlpha = p > 0.75 ? (1 - p) / 0.25 : 1;
      ctx.lineWidth = f.big ? 5 : 4; ctx.strokeStyle = '#FFF7E6'; ctx.lineJoin = 'round';
      ctx.strokeText(text, x, y);
      ctx.fillStyle = f.colour; ctx.fillText(text, x, y);
    }
    ctx.globalAlpha = 1;
  }
}
