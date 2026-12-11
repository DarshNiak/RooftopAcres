// "While you were away" ghost replay (§17.1): friends' machines drive their routes again,
// sped up to fit ~15 s, as see-through ghosts in each farmer's colour with name tags, while
// the journal lines tick past in a caption. Purely visual — the farm itself doesn't move.
import { Color, Mesh, MeshLambertMaterial, type Object3D } from 'three';
import type { GameState } from '../sim/state';
import { SAMPLE_TICKS, type PEntry, type Track } from '../sim/presence';
import { colourFor } from '../account/profiles';
import type { WorldRenderer } from '../render/world';
import { VehicleObj } from '../render/vehicles3d';
import { lineOf } from './journal';
import { TEST_MODE } from '../config';

export const MAX_GHOST_FARMERS = 4;
const esc = (s: string) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export interface ReplayPlan { tracks: Track[]; entries: PEntry[]; farmers: string[]; extra: number }

/** What friends did since I last looked: their drive tracks and journal lines (null if nothing to show). */
export function replayPlan(s: GameState, me: string, news: PEntry[]): ReplayPlan | null {
  const p = s.presence;
  const seenId = p.seen[me] ?? 0;
  const seenT = seenId ? p.log.find(e => e.id === seenId)?.t ?? 0 : 0;
  const friends = p.tracks.filter(t => t.who !== me && t.t1 > seenT && t.pts.length >= 4);
  if (!friends.length) return null;
  // most active farmers first; at most four drive, the rest are summarised
  const by = new Map<string, number>();
  for (const t of friends) by.set(t.who, (by.get(t.who) ?? 0) + t.pts.length);
  const farmers = [...by.keys()].sort((a, b) => by.get(b)! - by.get(a)!);
  const shown = farmers.slice(0, MAX_GHOST_FARMERS);
  return { tracks: friends.filter(t => shown.includes(t.who)), entries: news, farmers: shown, extra: farmers.length - shown.length };
}

/** Play time is only the ticks when someone was driving: gaps between sessions are cut out. */
function timeline(tracks: Track[]) {
  const iv = tracks.map(t => [t.t0, t.t1] as [number, number]).sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [a, b] of iv) {
    const m = merged[merged.length - 1];
    if (m && a <= m[1] + SAMPLE_TICKS * 2) m[1] = Math.max(m[1], b); else merged.push([a, b]);
  }
  const total = merged.reduce((n, [a, b]) => n + (b - a), 0) || 1;
  /** fraction 0..1 of the replay → tick */
  const tickAt = (u: number) => {
    let left = u * total;
    for (const [a, b] of merged) { if (left <= b - a) return a + left; left -= b - a; }
    return merged[merged.length - 1][1];
  };
  /** tick → fraction (ticks between sessions snap to the next session) */
  const uAt = (t: number) => {
    let done = 0;
    for (const [a, b] of merged) { if (t <= b) return (done + Math.max(0, t - a)) / total; done += b - a; }
    return 1;
  };
  return { tickAt, uAt, total };
}

/** Position and heading of a track at a tick (between samples), or null when it isn't running. */
function poseAt(t: Track, tick: number): { x: number; y: number; dx: number; dy: number } | null {
  if (tick < t.t0 || tick > t.t1) return null;
  const n = t.pts.length / 2;
  const f = Math.min(n - 1, (tick - t.t0) / SAMPLE_TICKS), i = Math.floor(f), k = f - i;
  const j = Math.min(n - 1, i + 1);
  const x0 = t.pts[i * 2] / 2, y0 = t.pts[i * 2 + 1] / 2, x1 = t.pts[j * 2] / 2, y1 = t.pts[j * 2 + 1] / 2;
  let dx = x1 - x0, dy = y1 - y0;
  if (dx * dx + dy * dy < 1e-4 && i > 0) { dx = x0 - t.pts[i * 2 - 2] / 2; dy = y0 - t.pts[i * 2 - 1] / 2; }
  const l = Math.hypot(dx, dy) || 1;
  return { x: x0 + (x1 - x0) * k, y: y0 + (y1 - y0) * k, dx: dx / l, dy: dy / l };
}

export class Replay {
  readonly root = document.createElement('div');
  private ghosts = new Map<Track, { obj: VehicleObj; tag: HTMLElement; dir: { x: number; y: number } | null }>();
  private mats = new Map<string, MeshLambertMaterial>();
  private u = 0;
  private dur: number;
  private tl: ReturnType<typeof timeline>;
  private cap: HTMLElement;
  private nextLine = 0;
  private lines: { u: number; html: string }[];
  private camWas: { x: number; y: number; zoom: number; follow: number | null };
  private done = false;

  constructor(private world: WorldRenderer, plan: ReplayPlan, private me: string, private onEnd: () => void) {
    this.tl = timeline(plan.tracks);
    // ~1 s per minute of friends' driving, 6–15 s (quick in test mode)
    this.dur = TEST_MODE ? 2 : Math.min(15, Math.max(6, this.tl.total / 600));
    this.lines = plan.entries.filter(e => e.k !== 'slept').map(e => ({ u: this.tl.uAt(e.t), html: `${lineOf(e, me).icon} ${lineOf(e, me).html}` })).sort((a, b) => a.u - b.u);
    this.root.className = 'replay';
    document.body.classList.add('replaying');
    this.root.innerHTML = `<div class="replay-title">🌙 While you were away…</div><div class="replay-cap"></div>
      <div class="replay-who">${plan.farmers.map(f => `<span style="--c:${colourFor(f)}">${esc(f)}</span>`).join('')}${plan.extra ? `<span>+${plan.extra}</span>` : ''}</div>
      <button class="primary replay-skip" type="button">Skip ⏭</button>`;
    this.cap = this.root.querySelector('.replay-cap')!;
    this.root.querySelector('.replay-skip')!.addEventListener('click', e => { e.stopPropagation(); this.finish(); });
    this.root.addEventListener('pointerdown', e => e.stopPropagation());
    for (const t of plan.tracks) {
      const obj = new VehicleObj(t.m);
      obj.root.traverse((o: Object3D) => { if ((o as Mesh).isMesh) { (o as Mesh).material = this.mat(t.who); (o as Mesh).castShadow = false; } });
      obj.root.visible = false;
      world.scene.add(obj.root);
      const tag = document.createElement('div');
      tag.className = 'ghosttag';
      tag.style.setProperty('--c', colourFor(t.who));
      tag.textContent = `${t.who}${t.hired ? ' 🧑‍🌾' : ''}`;
      this.root.append(tag);
      this.ghosts.set(t, { obj, tag, dir: null });
    }
    // camera: an overview that fits every route
    const cam = world.cam;
    this.camWas = { x: cam.x, y: cam.y, zoom: cam.zoom, follow: world.follow };
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const t of plan.tracks) for (let i = 0; i < t.pts.length; i += 2) {
      const x = t.pts[i] / 2, y = t.pts[i + 1] / 2;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    world.follow = null;
    cam.x = (x0 + x1) / 2; cam.y = (y0 + y1) / 2;
    cam.zoom = Math.min(2.2, Math.max(0.55, 210 / (Math.max(x1 - x0, y1 - y0, 60) * 1.5)));
    cam.sync();
  }

  private mat(who: string) {
    let m = this.mats.get(who);
    if (!m) { const c = new Color(colourFor(who)); m = new MeshLambertMaterial({ color: c, emissive: c.clone().multiplyScalar(0.35), transparent: true, opacity: 0.62, depthWrite: false }); this.mats.set(who, m); }
    return m;
  }

  /** Advance the replay; call every frame. */
  update(dt: number) {
    if (this.done) return;
    this.u = Math.min(1, this.u + dt / this.dur);
    const tick = this.tl.tickAt(this.u);
    const cam = this.world.cam;
    let cx = 0, cy = 0, n = 0;
    for (const [t, g] of this.ghosts) {
      const p = poseAt(t, tick);
      g.obj.root.visible = !!p;
      g.tag.style.display = p ? '' : 'none';
      if (!p) continue;
      g.obj.root.position.set(p.x, 0.05, p.y);
      g.obj.root.rotation.y = Math.atan2(-p.dy, p.dx);
      const [sx, sy] = cam.toScreen(p.x, p.y, 4.5);
      g.tag.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -100%)`;
      cx += p.x; cy += p.y; n++;
    }
    // drift gently toward whoever is driving
    if (n) { const k = Math.min(1, dt * 0.8); cam.x += (cx / n - cam.x) * k; cam.y += (cy / n - cam.y) * k; cam.sync(); }
    while (this.nextLine < this.lines.length && this.lines[this.nextLine].u <= this.u) {
      this.cap.innerHTML = this.lines[this.nextLine++].html;
      this.cap.classList.remove('pop'); void this.cap.offsetWidth; this.cap.classList.add('pop');
    }
    this.world.dirty = true;
    if (this.u >= 1) this.finish();
  }

  get running() { return !this.done; }

  finish() {
    if (this.done) return;
    this.done = true;
    for (const g of this.ghosts.values()) this.world.scene.remove(g.obj.root);
    for (const m of this.mats.values()) m.dispose();
    const cam = this.world.cam;
    cam.x = this.camWas.x; cam.y = this.camWas.y; cam.zoom = this.camWas.zoom; cam.sync();
    this.world.follow = this.camWas.follow;
    this.world.dirty = true;
    this.root.remove();
    document.body.classList.remove('replaying');
    this.onEnd();
  }
}
