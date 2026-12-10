// "Juice" visuals (§22.8, §23): pooled world-space particles, floating numbers,
// field glow pulses and wind waves over ripening grain. Render-only (Math.random is
// fine here: nothing in this file touches the simulation).
import type { Camera } from './camera';
import type { Rect } from '../data/map';

export type PKind = 'dust' | 'chaff' | 'seed' | 'smoke' | 'sparkle' | 'coin' | 'confetti' | 'gull' | 'puff';

interface Particle {
  k: PKind; x: number; y: number; z: number; vx: number; vy: number; vz: number;
  life: number; max: number; size: number; c: string; g: number; drag: number; delay: number; rot: number; spin: number;
  /** gulls: where they glide toward */
  tx?: number; ty?: number;
}
interface Floater { x: number; y: number; z: number; text: string | ((t: number) => string); t: number; max: number; big: boolean; colour: string }
interface Glow { r: Rect; t: number; max: number; c: string }

const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

export class Fx {
  private ps: Particle[] = [];
  private floaters: Floater[] = [];
  private glows: Glow[] = [];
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

  /** World-space particles and glows (drawn after vehicles, before the daylight grade). */
  draw(ctx: CanvasRenderingContext2D, cam: Camera) {
    const k = cam.k;
    for (const g of this.glows) {
      const f = g.t / g.max, pad = 1 + f * 4;
      const r = g.r;
      const pts = [cam.toScreen(r.x - pad, r.y - pad), cam.toScreen(r.x + r.w + pad, r.y - pad), cam.toScreen(r.x + r.w + pad, r.y + r.h + pad), cam.toScreen(r.x - pad, r.y + r.h + pad)];
      ctx.globalAlpha = (1 - f) * 0.9;
      ctx.strokeStyle = g.c; ctx.lineWidth = 2 + (1 - f) * 5;
      ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (const p of this.ps) {
      if (p.delay > 0) continue;
      const f = p.life / p.max;
      const [x, y] = cam.toScreen(p.x, p.y, p.z);
      const s = Math.max(1, p.size * k);
      switch (p.k) {
        case 'dust': case 'smoke': case 'puff':
          ctx.globalAlpha = (1 - f) * (p.k === 'dust' ? 0.45 : 0.5);
          ctx.fillStyle = p.c;
          ctx.beginPath(); ctx.arc(x, y, s * (1 + f * 1.8), 0, 6.283); ctx.fill();
          break;
        case 'chaff': case 'seed':
          ctx.globalAlpha = 1 - f * 0.6;
          ctx.fillStyle = p.c; ctx.fillRect(x - s / 2, y - s / 2, s, s * 0.6);
          break;
        case 'sparkle': {
          ctx.globalAlpha = Math.sin(f * 3.14159);
          ctx.fillStyle = p.c;
          const r = s * 1.4;
          ctx.beginPath();
          ctx.moveTo(x, y - r); ctx.lineTo(x + r * 0.25, y - r * 0.25); ctx.lineTo(x + r, y); ctx.lineTo(x + r * 0.25, y + r * 0.25);
          ctx.lineTo(x, y + r); ctx.lineTo(x - r * 0.25, y + r * 0.25); ctx.lineTo(x - r, y); ctx.lineTo(x - r * 0.25, y - r * 0.25);
          ctx.closePath(); ctx.fill();
          break;
        }
        case 'coin':
          ctx.globalAlpha = 1;
          ctx.fillStyle = p.c; ctx.strokeStyle = '#B07A10'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.ellipse(x, y, s * Math.abs(Math.cos(p.rot)) + 0.5, s, 0, 0, 6.283); ctx.fill(); ctx.stroke();
          break;
        case 'confetti':
          ctx.globalAlpha = 1 - Math.max(0, f - 0.7) / 0.3;
          ctx.fillStyle = p.c;
          ctx.save(); ctx.translate(x, y); ctx.rotate(p.rot); ctx.fillRect(-s, -s * 0.4, s * 2, s * 0.8); ctx.restore();
          break;
        case 'gull': {
          ctx.globalAlpha = Math.min(1, (1 - f) * 4);
          // shadow on the ground
          const [gx, gy] = cam.toScreen(p.x, p.y, 0);
          ctx.fillStyle = 'rgba(30,40,20,0.18)'; ctx.beginPath(); ctx.ellipse(gx, gy, s, s * 0.4, 0, 0, 6.283); ctx.fill();
          const flap = p.z > 0.3 ? Math.sin(this.time * 14 + p.rot) * s * 0.7 : -s * 0.2;
          ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = Math.max(1.5, s * 0.35); ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(x - s * 1.4, y - flap); ctx.quadraticCurveTo(x - s * 0.5, y - s * 0.6, x, y); ctx.quadraticCurveTo(x + s * 0.5, y - s * 0.6, x + s * 1.4, y - flap); ctx.stroke();
          ctx.strokeStyle = '#6B6660'; ctx.lineWidth = 1; ctx.stroke();
          break;
        }
      }
    }
    ctx.globalAlpha = 1;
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

  /** Render-only wind waves: a soft light band rolling across ripening grain (§22.6 GROW3/READY). */
  drawWaves(ctx: CanvasRenderingContext2D, cam: Camera, fields: { rect: Rect; state: string }[]) {
    const view = cam.viewBounds(10);
    ctx.fillStyle = 'rgba(255,250,215,0.16)';
    for (const f of fields) {
      if (f.state !== 'GROW3' && f.state !== 'READY') continue;
      const r = f.rect;
      if (r.x > view.x + view.w || r.x + r.w < view.x || r.y > view.y + view.h || r.y + r.h < view.y) continue;
      const alongX = r.w >= r.h, long = alongX ? r.w : r.h;
      for (const off of [0, 0.5]) {
        const u = (((this.time * 7) / (long + 24) + off + (r.x * 0.013)) % 1) * (long + 24) - 12;
        const a0 = Math.max(0, u), a1 = Math.min(long, u + 7);
        if (a1 <= a0) continue;
        const q = alongX
          ? [[r.x + a0, r.y], [r.x + a1, r.y], [r.x + a1 - 3, r.y + r.h], [r.x + a0 - 3, r.y + r.h]]
          : [[r.x, r.y + a0], [r.x, r.y + a1], [r.x + r.w, r.y + a1 - 3], [r.x + r.w, r.y + a0 - 3]];
        ctx.beginPath();
        q.forEach(([x, y], i) => { const [sx, sy] = cam.toScreen(Math.max(r.x, Math.min(r.x + r.w, x)), Math.max(r.y, Math.min(r.y + r.h, y)), 0.3); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
        ctx.closePath(); ctx.fill();
      }
    }
  }
}
