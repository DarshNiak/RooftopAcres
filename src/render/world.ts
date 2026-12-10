// Renderer: sky, ground chunks, depth-sorted objects, world-space labels.
// Draws only when something changed ("idle throttling", §2).
import { POIS, type Rect } from '../data/map';
import { CROPS } from '../data/crops';
import type { Field, GameState } from '../sim/state';
import { Camera } from './camera';
import { Ground } from './ground';
import { BUILDINGS, drawBuilding, drawTree, generateTrees, type Building, type Tree } from './objects';
import { PAL, shade } from './palette';

export interface FieldView {
  num: number; rect: Rect; owned: boolean; state: Field['state'];
  farmColour: string; cropGreen: string; cropRipe: string; cropRipeDark: string;
}

export function fieldViews(s: GameState): FieldView[] {
  return s.fields.map(f => {
    const crop = f.crop ? CROPS[f.crop] : null;
    return {
      num: f.num, rect: f.rect, owned: f.owned, state: f.state, farmColour: s.flag.colour,
      cropGreen: crop?.green ?? '#7DB84A', cropRipe: crop?.colour ?? '#E8C35A', cropRipeDark: shade(crop?.colour ?? '#E8C35A', -0.15),
    };
  });
}

type Drawable = { depth: number; tree?: Tree; building?: Building };

export class WorldRenderer {
  readonly cam = new Camera();
  readonly ctx: CanvasRenderingContext2D;
  dpr = 1;
  dirty = true;
  selectedField: number | null = null;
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

    // 3. objects, depth sorted, culled
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.sortDrawables();
    const vb = cam.viewBounds(30);
    for (const d of this.drawables) {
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
