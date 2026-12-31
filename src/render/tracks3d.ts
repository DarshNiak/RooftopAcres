// Tyre marks (render only, nothing in the sim): every machine leaves the prints of its own tyres
// where it drives, at the real wheel spacing and tyre width: flattened, darker grass on the meadow,
// pressed ruts in field soil (deepest in fresh ploughing), scuffs on the yard gravel, grey slush in
// the snow. None on roads or in the mud holes (they have their own look). Short trails: they fade
// within a minute or so, the soil ones slowest. One mesh, one draw call: a ring of short quads, the oldest reused.
import { BufferAttribute, BufferGeometry, Color, Mesh, MeshLambertMaterial, type Scene } from 'three';
import type { GameState, Vehicle } from '../sim/state';
import { inRect, onRoad, POIS } from '../data/map';
import { cellState } from '../sim/cells';
import { mudAt } from '../sim/mud';

/** Quads kept (each is one tyre over SEG metres). */
export const CAP = 900;
/** Metres of travel per mark. */
const SEG = 1.0;
/** A jump longer than this (a reload, a tow-truck pull, a new farm) starts a fresh line, not a streak. */
const JUMP = 6;

/** What a tyre leaves on this ground: colour (albedo), opacity, seconds to fade; null = nothing. */
export interface Mark { col: Color; a: number; life: number }
const GRASS: Mark = { col: new Color('#3B5A27'), a: 0.34, life: 20 };
const SOIL: Mark = { col: new Color('#3F2E1F'), a: 0.42, life: 45 };
const LOOSE: Mark = { col: new Color('#2E2116'), a: 0.55, life: 60 };
const YARD: Mark = { col: new Color('#4F4434'), a: 0.34, life: 30 };
const SNOW: Mark = { col: new Color('#8C939E'), a: 0.5, life: 40 };

/** The mark a tyre leaves at (x, y) on this farm, or null (road, mud hole, off the map). */
export function markAt(s: GameState, x: number, y: number, snow: number): Mark | null {
  if (onRoad(x, y, 0.3) || mudAt(s, x, y)) return null;
  if (snow > 0.6) return SNOW;
  for (const f of s.fields) {
    if (!inRect(x, y, f.rect)) continue;
    let st = f.state;
    if (f.cells) {
      const cols = Math.round(f.rect.w), rows = Math.round(f.rect.h);
      const k = Math.min(cols - 1, Math.max(0, Math.floor(x - f.rect.x))), r = Math.min(rows - 1, Math.max(0, Math.floor(y - f.rect.y)));
      const c = f.cells[r * cols + k];
      if (c !== undefined) st = cellState(f, c);
    }
    return st === 'PLOUGHED' || st === 'CULTIVATED' ? LOOSE : st.startsWith('GRASS') ? GRASS : SOIL;
  }
  if (POIS.some(p => inRect(x, y, p.rect))) return YARD;
  return GRASS;
}

/** A wheel on a machine: along (x) and across (z) in the machine's frame, and the tyre's width. */
export interface Tyre { x: number; z: number; w: number }

export class Tracks {
  readonly mesh: Mesh;
  private geo = new BufferGeometry();
  private pos = new Float32Array(CAP * 12);
  private col = new Float32Array(CAP * 16);
  private born = new Float64Array(CAP);
  private life = new Float32Array(CAP);
  private alpha = new Float32Array(CAP);
  private next = 0;
  private last = new Map<string, { x: number; y: number }>();
  private lo = CAP; private hi = -1;
  private fadeAt = 0;
  /** marks still showing; slots ever used (the draw range) */
  private live = 0; private used = 0;
  private farm = '';

  constructor(scene: Scene) {
    const idx = new Uint32Array(CAP * 6), nrm = new Float32Array(CAP * 12);
    for (let i = 0; i < CAP; i++) {
      idx.set([i * 4, i * 4 + 2, i * 4 + 1, i * 4 + 1, i * 4 + 2, i * 4 + 3], i * 6);
      for (let k = 0; k < 4; k++) nrm[i * 12 + k * 3 + 1] = 1;
    }
    this.geo.setIndex(new BufferAttribute(idx, 1));
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3));
    this.geo.setAttribute('normal', new BufferAttribute(nrm, 3));
    this.geo.setAttribute('color', new BufferAttribute(this.col, 4));
    const mat = new MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    this.mesh = new Mesh(this.geo, mat);
    this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.renderOrder = 1;
    this.mesh.visible = false;
    this.geo.setDrawRange(0, 0);
    scene.add(this.mesh);
  }

  /** Forget every mark (a new farm, a fresh copy from the host). */
  clear() {
    this.col.fill(0); this.alpha.fill(0); this.last.clear(); this.next = 0; this.live = 0; this.used = 0;
    this.geo.setDrawRange(0, 0);
    const c = this.geo.attributes.color as BufferAttribute; c.clearUpdateRanges(); c.needsUpdate = true;
  }

  /**
   * After a machine has been placed this frame (its drawn pose): lay marks under its tyres.
   * `on` false (battery saver, low graphics step, tests) hides them and lays nothing.
   */
  lay(s: GameState, v: Vehicle, tyres: readonly Tyre[], pos: { x: number; y: number }, dir: { x: number; y: number }, now: number, snow: number) {
    if (s.farmId !== this.farm) { this.farm = s.farmId; this.clear(); }
    // a tool working the soil turns it over (that is the field's own look); parked, nothing moves
    if (v.lowered && v.kind === 'implement') { this.forget(v.id, tyres.length); return; }
    for (let i = 0; i < tyres.length; i++) {
      const t = tyres[i];
      const x = pos.x + dir.x * t.x - dir.y * t.z, y = pos.y + dir.y * t.x + dir.x * t.z;
      const key = v.id * 64 + i + '';
      const l = this.last.get(key);
      if (!l) { this.last.set(key, { x, y }); continue; }
      const dx = x - l.x, dy = y - l.y, d2 = dx * dx + dy * dy;
      if (d2 > JUMP * JUMP) { l.x = x; l.y = y; continue; }
      if (d2 < SEG * SEG) continue;
      const m = markAt(s, (x + l.x) / 2, (y + l.y) / 2, snow);
      if (m) this.quad(l.x, l.y, x, y, t.w, m, now, v.id + i);
      l.x = x; l.y = y;
    }
  }

  private forget(id: number, n: number) { for (let i = 0; i < n; i++) this.last.delete(id * 64 + i + ''); }

  private quad(ax: number, ay: number, bx: number, by: number, w: number, m: Mark, now: number, seed: number) {
    const i = this.next; this.next = (i + 1) % CAP;
    const dx = bx - ax, dy = by - ay, d = Math.sqrt(dx * dx + dy * dy) || 1;
    // a little overlap so the line has no gaps; the width wavers a touch, like a real print
    const ex = dx / d * 0.06, ey = dy / d * 0.06;
    const hw = w * (0.44 + 0.04 * Math.sin(now * 0.013 + seed));
    const nx = -dy / d * hw, ny = dx / d * hw;
    const h = 0.032;
    this.pos.set([ax - ex + nx, h, ay - ey + ny, ax - ex - nx, h, ay - ey - ny, bx + ex + nx, h, by + ey + ny, bx + ex - nx, h, by + ey - ny], i * 12);
    if (this.alpha[i] <= 0) this.live++;
    if (i + 1 > this.used) { this.used = i + 1; this.geo.setDrawRange(0, this.used * 6); }
    this.born[i] = now; this.life[i] = m.life * 1000; this.alpha[i] = m.a;
    for (let k = 0; k < 4; k++) this.col.set([m.col.r, m.col.g, m.col.b, m.a], i * 16 + k * 4);
    if (i < this.lo) this.lo = i;
    if (i > this.hi) this.hi = i;
  }

  /** Once a frame: upload new marks, fade old ones (four times a second). */
  frame(now: number, on: boolean) {
    this.mesh.visible = on;
    if (!on) return;
    if (this.hi >= this.lo) {
      const p = this.geo.attributes.position as BufferAttribute, c = this.geo.attributes.color as BufferAttribute;
      p.clearUpdateRanges(); p.addUpdateRange(this.lo * 12, (this.hi - this.lo + 1) * 12); p.needsUpdate = true;
      c.clearUpdateRanges(); c.addUpdateRange(this.lo * 16, (this.hi - this.lo + 1) * 16); c.needsUpdate = true;
      this.lo = CAP; this.hi = -1;
    }
    // fade twice a second, touching only the marks still showing, and upload only what changed
    if (now < this.fadeAt || this.live === 0) return;
    this.fadeAt = now + 500;
    let lo = CAP, hi = -1;
    for (let i = 0; i < this.used; i++) {
      const a0 = this.alpha[i];
      if (a0 <= 0) continue;
      const age = (now - this.born[i]) / this.life[i];
      if (age < 0.5) continue;               // full for the first half of its life
      // then it fades out
      const a = age >= 1 ? 0 : a0 * (1 - (age - 0.5) * 2);
      if (age >= 1) { this.alpha[i] = 0; this.live--; }
      for (let k = 0; k < 4; k++) this.col[i * 16 + k * 4 + 3] = a;
      if (i < lo) lo = i;
      hi = i;
    }
    if (hi < lo) return;
    const c = this.geo.attributes.color as BufferAttribute;
    c.clearUpdateRanges(); c.addUpdateRange(lo * 16, (hi - lo + 1) * 16); c.needsUpdate = true;
  }

  dispose() { this.geo.dispose(); (this.mesh.material as MeshLambertMaterial).dispose(); this.mesh.removeFromParent(); }
}
