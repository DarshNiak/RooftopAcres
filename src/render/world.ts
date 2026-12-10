// Renderer: sky, ground chunks, depth-sorted objects, world-space labels.
// Draws only when something changed ("idle throttling", §2).
import { POIS, type Rect } from '../data/map';
import { CROPS } from '../data/crops';
import type { Field, GameState, Vehicle } from '../sim/state';
import { drawModel } from './models';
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
  const job = s.jobs.find(j => j.fieldId === f.id && (j.phase === 'work' || j.phase === 'route'));
  if (job && job.phase === 'work') {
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
    return this.state().vehicles.some(v => v.mode !== 'parked') || this.follow !== null;
  }
  /** Move the camera toward the followed vehicle. */
  updateFollow(dt: number) {
    if (this.follow === null) return;
    const v = this.state().vehicles.find(v => v.id === this.follow);
    if (!v) { this.follow = null; return; }
    const p = this.pose(v).pos, t = Math.min(1, dt * 4);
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

    // 4. world-space UI: field labels and place names
    this.drawLabels();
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
