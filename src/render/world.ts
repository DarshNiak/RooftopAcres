// Renderer: sky, ground chunks, depth-sorted objects, world-space labels.
// Draws only when something changed ("idle throttling", §2).
import { POIS, type Rect } from '../data/map';
import { CROPS } from '../data/crops';
import type { Field, GameState, Vehicle } from '../sim/state';
import { drawModel } from './models';
import { Fx } from './fx';
import { MACHINES } from '../data/machines';
import { GOODS, type GoodId } from '../data/goods';
import { SILO_TOP } from '../sim/jobs';
import { colourFor } from '../account/profiles';
import { resultState } from '../sim/fields';
import { Camera } from './camera';
import { Ground } from './ground';
import { BUILDINGS, drawBuilding, drawTree, generateTrees, type Building, type Tree } from './objects';
import { PAL, shade } from './palette';

export interface FieldView {
  num: number; rect: Rect; owned: boolean; state: Field['state'];
  farmColour: string; cropGreen: string; cropRipe: string; cropRipeDark: string;
  /** while a job works the field: what covered cells look like, and which are covered */
  pending?: FieldView; mask?: number[];
}

function view(f: Field, s: GameState, state: Field['state'], cropId: Field['crop']): FieldView {
  const crop = cropId ? CROPS[cropId] : null;
  return {
    num: f.num, rect: f.rect, owned: f.owned, state, farmColour: s.flag.colour,
    cropGreen: crop?.green ?? '#7DB84A', cropRipe: crop?.colour ?? '#E8C35A', cropRipeDark: shade(crop?.colour ?? '#E8C35A', -0.15),
  };
}

export function fieldViews(s: GameState): FieldView[] {
  return s.fields.map(f => fieldView(s, f));
}
export function fieldView(s: GameState, f: Field): FieldView {
  const v = view(f, s, f.state, f.crop);
  // covered cells show the result while the job is on the field (incl. a harvester's silo trips)
  const job = s.jobs.find(j => j.fieldId === f.id && !j.finished && (j.phase === 'work' || (j.covered > 0 && (j.phase === 'toSilo' || j.phase === 'unload' || j.phase === 'return'))));
  if (job) {
    v.pending = view(f, s, resultState(job.kind, job.crop), job.kind === 'sow' ? job.crop ?? null : null);
    v.mask = job.mask;
  }
  return v;
}

type Drawable = { depth: number; tree?: Tree; building?: Building };

export class WorldRenderer {
  readonly cam = new Camera();
  readonly ctx: CanvasRenderingContext2D;
  dpr = 1;
  dirty = true;
  selectedField: number | null = null;
  selectedVehicle: number | null = null;
  readonly fx = new Fx();
  /** vehicle the camera follows (§20.1), until the user pans */
  follow: number | null = null;
  /** previous-tick poses for interpolation (§3.3) */
  prevPose = new Map<number, { x: number; y: number; dx: number; dy: number }>();
  alpha = 1;
  private ground: Ground;
  private trees = generateTrees();
  private sortedFor = -1;
  private drawables: Drawable[] = [];

  constructor(readonly canvas: HTMLCanvasElement, private state: () => GameState) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.ground = new Ground(() => fieldViews(this.state()));
    this.resize();
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth, H = window.innerHeight;
    this.canvas.width = Math.floor(W * this.dpr); this.canvas.height = Math.floor(H * this.dpr);
    this.canvas.style.width = W + 'px'; this.canvas.style.height = H + 'px';
    this.cam.W = W; this.cam.H = H;
    this.dirty = true;
  }
  invalidateFields(r?: Rect) { this.ground.invalidate(r); this.dirty = true; }
  paintCells(fieldId: number, cells: number[]) {
    const s = this.state();
    const f = s.fields.find(f => f.id === fieldId);
    if (f) { this.ground.paintCells(fieldView(s, f), cells); this.dirty = true; }
  }
  /** Remember poses before a sim step so rendering can interpolate. */
  snapshot() {
    for (const v of this.state().vehicles) this.prevPose.set(v.id, { x: v.pos.x, y: v.pos.y, dx: v.dir.x, dy: v.dir.y });
  }
  /** Interpolated pose of a vehicle for drawing. */
  pose(v: Vehicle): { pos: { x: number; y: number }; dir: { x: number; y: number } } {
    const p = this.prevPose.get(v.id), a = this.alpha;
    if (!p || v.mode === 'parked') return { pos: v.pos, dir: v.dir };
    const dx = p.dx + (v.dir.x - p.dx) * a, dy = p.dy + (v.dir.y - p.dy) * a, l = Math.hypot(dx, dy) || 1;
    return { pos: { x: p.x + (v.pos.x - p.x) * a, y: p.y + (v.pos.y - p.y) * a }, dir: { x: dx / l, y: dy / l } };
  }
  /** Anything moving that needs continuous redraw? */
  get animating(): boolean {
    return this.state().vehicles.some(v => v.mode !== 'parked') || this.follow !== null || this.fx.active;
  }
  /** Move the camera toward the followed vehicle. */
  updateFollow(dt: number) {
    if (this.follow === null) return;
    const v = this.state().vehicles.find(v => v.id === this.follow);
    if (!v) { this.follow = null; return; }
    const p = this.pose(v).pos;
    // far away (e.g. Bill arriving from town): jump there, then glide
    const far = Math.abs(p.x - this.cam.x) + Math.abs(p.y - this.cam.y) > 160;
    const t = far ? 1 : Math.min(1, dt * 4);
    this.cam.x += (p.x - this.cam.x) * t; this.cam.y += (p.y - this.cam.y) * t;
    this.dirty = true;
  }
  /** Vehicle under a screen point (CSS px), nearest first. */
  vehicleAt(sx: number, sy: number): number | null {
    let best: number | null = null, bd = Math.max(18, this.cam.k * 3);
    for (const v of this.state().vehicles) {
      const { pos } = this.pose(v);
      const [x, y] = this.cam.toScreen(pos.x, pos.y, 1);
      const d = Math.hypot(x - sx, y - sy);
      if (d < bd) { bd = d; best = v.id; }
    }
    return best;
  }

  private sortDrawables() {
    if (this.sortedFor === this.cam.rot) return;
    const cam = this.cam;
    this.drawables = [
      ...this.trees.map(t => ({ depth: cam.depth(t.x, t.y), tree: t })),
      ...BUILDINGS.map(b => ({ depth: cam.depth(b.rect.x + b.rect.w / 2, b.rect.y + b.rect.h / 2), building: b })),
    ].sort((a, b) => a.depth - b.depth);
    this.sortedFor = cam.rot;
  }

  render() {
    const { ctx, cam, dpr } = this;
    this.dirty = false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 1. sky / valley edge
    const sky = ctx.createLinearGradient(0, 0, 0, cam.H);
    sky.addColorStop(0, '#BFE6FB'); sky.addColorStop(1, '#A9D98A');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, cam.W, cam.H);

    // 2. ground chunks in world space through the iso matrix
    const view = cam.viewBounds(4);
    const m = cam.matrix();
    ctx.setTransform(m[0] * dpr, m[1] * dpr, m[2] * dpr, m[3] * dpr, m[4] * dpr, m[5] * dpr);
    ctx.imageSmoothingEnabled = true;
    const pk = cam.k * dpr; // device px per metre (horizontal)
    this.ground.draw(ctx, view, Ground.resFor(pk));
    // selection highlight
    if (this.selectedField != null) {
      const f = this.state().fields.find(f => f.num === this.selectedField);
      if (f) {
        ctx.strokeStyle = '#FFF7E6'; ctx.lineWidth = 2.2; ctx.setLineDash([3, 2]);
        ctx.strokeRect(f.rect.x - 2.5, f.rect.y - 2.5, f.rect.w + 5, f.rect.h + 5); ctx.setLineDash([]);
      }
    }

    // 3. objects + vehicles, depth sorted (vehicles merged into the static order), culled
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.fx.drawWaves(ctx, cam, this.state().fields);
    this.sortDrawables();
    const vb = cam.viewBounds(30);
    const st = this.state();
    const vehicles = st.vehicles
      .map(v => ({ v, ...this.pose(v) }))
      .filter(o => o.pos.x > vb.x && o.pos.x < vb.x + vb.w && o.pos.y > vb.y && o.pos.y < vb.y + vb.h)
      .map(o => ({ ...o, depth: cam.depth(o.pos.x, o.pos.y) }))
      .sort((a, b) => a.depth - b.depth);
    let vi = 0;
    const drawVehicle = (o: (typeof vehicles)[number]) => {
      const sel = o.v.id === this.selectedVehicle;
      if (sel) {
        const [x, y] = cam.toScreen(o.pos.x, o.pos.y);
        ctx.strokeStyle = '#FFF7E6'; ctx.lineWidth = 2.5; ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.ellipse(x, y, 3.4 * cam.k, 1.7 * cam.k, 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      }
      drawModel(ctx, cam, o.v.model, o.pos, o.dir, { lowered: o.v.lowered });
    };
    for (const d of this.drawables) {
      while (vi < vehicles.length && vehicles[vi].depth <= d.depth) drawVehicle(vehicles[vi++]);
      if (d.tree) {
        const t = d.tree;
        if (t.x < vb.x || t.x > vb.x + vb.w || t.y < vb.y || t.y > vb.y + vb.h) continue;
        drawTree(ctx, cam, t, pk, dpr);
      } else if (d.building) {
        const r = d.building.rect;
        if (r.x + r.w < vb.x || r.x > vb.x + vb.w || r.y + r.h < vb.y || r.y > vb.y + vb.h) continue;
        drawBuilding(ctx, cam, d.building);
      }
    }
    while (vi < vehicles.length) drawVehicle(vehicles[vi++]);

    // driver name tags (presence, §17): who is driving what
    ctx.font = `700 ${Math.round(Math.max(10, Math.min(13, 8 + cam.zoom * 3)))}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const o of vehicles) {
      if (!o.v.user) continue;
      const [x, y] = cam.toScreen(o.pos.x, o.pos.y, 4);
      const w = ctx.measureText(o.v.user).width + 12;
      ctx.fillStyle = colourFor(o.v.user);
      ctx.beginPath(); ctx.roundRect(x - w / 2, y - 9, w, 18, 9); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(o.v.user, x, y + 0.5);
    }

    this.drawGrain(vehicles);
    this.fx.draw(ctx, cam);
    // 4. time of day (§22.7): colour grade + headlights at night
    this.drawDaylight(vehicles);
    // 5. world-space UI: field labels and place names, floating numbers
    this.drawLabels();
    this.fx.drawText(ctx, cam);
  }

  /** Ripening grain in view: wind waves keep moving (rendered at a lower rate). */
  get ambientMotion(): boolean {
    const v = this.cam.viewBounds(0);
    return this.state().fields.some(f => (f.state === 'GROW3' || f.state === 'READY')
      && f.rect.x < v.x + v.w && f.rect.x + f.rect.w > v.x && f.rect.y < v.y + v.h && f.rect.y + f.rect.h > v.y);
  }

  /** Grain streams from unloading harvesters into the silo, and tank gauges (§23 Unload). */
  private drawGrain(vehicles: { v: Vehicle; pos: { x: number; y: number }; dir: { x: number; y: number } }[]) {
    const { ctx, cam } = this;
    const now = performance.now() / 1000;
    for (const o of vehicles) {
      const v = o.v, def = MACHINES[v.model];
      if (v.kind !== 'harvester' || !v.tank) continue;
      if (v.mode === 'unloading' && v.tank.litres > 0) {
        // pipe swings out on the side facing the silo
        const lx = -o.dir.y, ly = o.dir.x;
        const side = (SILO_TOP.x - o.pos.x) * lx + (SILO_TOP.y - o.pos.y) * ly >= 0 ? 1 : -1;
        const tip = { x: o.pos.x + lx * side * 3.6, y: o.pos.y + ly * side * 3.6 };
        const [ax, ay] = cam.toScreen(tip.x, tip.y, 3.3);
        const [bx, by] = cam.toScreen(SILO_TOP.x, SILO_TOP.y, SILO_TOP.z);
        const [px, py] = cam.toScreen(o.pos.x, o.pos.y, 3.2);
        ctx.strokeStyle = '#4A4540'; ctx.lineWidth = Math.max(2, cam.k * 0.3); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(ax, ay); ctx.stroke();
        const cx = (ax + bx) / 2, cy = Math.min(ay, by) - 4 * cam.k;
        const col = GOODS[v.tank.good as GoodId]?.colour ?? '#E8C35A';
        for (let i = 0; i < 26; i++) {
          const t = ((i / 26) + now * 1.6) % 1;
          const x = (1 - t) * (1 - t) * ax + 2 * (1 - t) * t * cx + t * t * bx;
          const y = (1 - t) * (1 - t) * ay + 2 * (1 - t) * t * cy + t * t * by;
          ctx.fillStyle = i % 3 ? col : shade(col, -0.2);
          ctx.beginPath(); ctx.arc(x + Math.sin(i * 7.3) * 1.2, y, Math.max(1.2, cam.k * (0.22 - t * 0.08)), 0, Math.PI * 2); ctx.fill();
        }
      }
      // tank gauge above our harvesters
      if (def.tank && def.tank < 1e8 && v.tank.litres > 0) {
        const [x, y] = cam.toScreen(o.pos.x, o.pos.y, 6.2);
        const w = 34, f = Math.min(1, v.tank.litres / def.tank);
        ctx.fillStyle = '#FFF7E6'; ctx.strokeStyle = '#8A6A45'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.roundRect(x - w / 2, y - 4, w, 8, 4); ctx.fill(); ctx.stroke();
        ctx.fillStyle = f >= 1 ? '#F06B5A' : '#E8C35A';
        ctx.beginPath(); ctx.roundRect(x - w / 2 + 1.5, y - 2.5, (w - 3) * f, 5, 2.5); ctx.fill();
      }
    }
  }

  private drawDaylight(vehicles: { v: Vehicle; pos: { x: number; y: number }; dir: { x: number; y: number } }[]) {
    const { ctx, cam } = this;
    const g = daylight(this.state().clock.minute);
    if (g.a <= 0.001) return;
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = `rgb(${g.r},${g.g},${g.b})`;
    ctx.fillRect(0, 0, cam.W, cam.H);
    // headlights once it's dark-ish (§22.7)
    if (g.night > 0.3) {
      ctx.globalCompositeOperation = 'lighter';
      for (const o of vehicles) {
        if (o.v.mode === 'parked' || o.v.kind === 'implement' || o.v.kind === 'trailer') continue;
        const fx = o.pos.x + o.dir.x * 7, fy = o.pos.y + o.dir.y * 7;
        const [x, y] = cam.toScreen(fx, fy);
        const r = 7 * cam.k;
        const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, `rgba(255,236,170,${0.45 * g.night})`); grad.addColorStop(1, 'rgba(255,236,170,0)');
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.55, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawLabels() {
    const { ctx, cam } = this;
    const s = this.state();
    const fs = Math.round(Math.max(10, Math.min(15, 9 + cam.zoom * 3)));
    ctx.font = `700 ${fs}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const f of s.fields) {
      const [sx, sy] = cam.toScreen(f.rect.x + f.rect.w / 2, f.rect.y + f.rect.h / 2);
      if (sx < -60 || sy < -30 || sx > cam.W + 60 || sy > cam.H + 30) continue;
      const locked = f.unlockLevel > s.progression.level;
      const text = f.owned ? `F${f.num} · Ours` : cam.zoom >= 0.8 ? `F${f.num} · ${locked ? '🔒 Lv ' + f.unlockLevel : fmt(f.price)}` : `F${f.num}`;
      pill(ctx, sx, sy, text, f.owned ? s.flag.colour : locked ? '#8A8076' : PAL.outline, fs);
    }
    if (cam.zoom < 1.4) {
      ctx.font = `800 ${fs + 1}px -apple-system, "Segoe UI", Roboto, sans-serif`;
      for (const p of POIS) {
        const [sx, sy] = cam.toScreen(p.rect.x + p.rect.w / 2, p.rect.y + p.rect.h / 2, 16);
        if (sx < -80 || sy < -30 || sx > cam.W + 80 || sy > cam.H + 30) continue;
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(62,47,34,0.85)'; ctx.strokeText(p.name, sx, sy);
        ctx.fillStyle = '#FFF7E6'; ctx.fillText(p.name, sx, sy);
      }
    }
  }

  /** World point → field number under it (or null). */
  fieldAt(x: number, y: number): number | null {
    for (const f of this.state().fields) {
      const r = f.rect;
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return f.num;
    }
    return null;
  }
}

export function fmt(n: number): string {
  return Math.round(n).toLocaleString('en-US').replace(/,/g, ' ');
}

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, edge: string, fs: number) {
  const w = ctx.measureText(text).width + fs * 1.1, h = fs * 1.7;
  ctx.fillStyle = 'rgba(255,247,230,0.94)';
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2); ctx.fill();
  ctx.strokeStyle = edge; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = PAL.text; ctx.fillText(text, x, y + 0.5);
}

// time-of-day colour grade keys (§22.7): minute, colour, alpha (multiply)
const DAY_KEYS: [number, [number, number, number], number][] = [
  [0, [43, 58, 107], 0.62], [300, [43, 58, 107], 0.62], [360, [255, 215, 176], 0.25], [420, [255, 255, 255], 0],
  [1110, [255, 255, 255], 0], [1170, [255, 158, 110], 0.3], [1230, [43, 58, 107], 0.62], [1440, [43, 58, 107], 0.62],
];
/** Colour grade for a minute of the day; `night` 0..1 for lights. */
export function daylight(minute: number): { r: number; g: number; b: number; a: number; night: number } {
  let i = 0;
  while (i < DAY_KEYS.length - 2 && minute >= DAY_KEYS[i + 1][0]) i++;
  const [m0, c0, a0] = DAY_KEYS[i], [m1, c1, a1] = DAY_KEYS[i + 1];
  const t = Math.max(0, Math.min(1, (minute - m0) / (m1 - m0 || 1)));
  const lerp = (a: number, b: number) => Math.round(a + (b - a) * t);
  // multiply by white blended toward the key colour by its strength
  const a = a0 + (a1 - a0) * t;
  const mix = (c: number) => Math.round(255 - (255 - c) * a);
  const night = minute < 330 ? 1 : minute < 420 ? (420 - minute) / 90 : minute > 1200 ? 1 : minute > 1140 ? (minute - 1140) / 60 : 0;
  return { r: mix(lerp(c0[0], c1[0])), g: mix(lerp(c0[1], c1[1])), b: mix(lerp(c0[2], c1[2])), a, night };
}
