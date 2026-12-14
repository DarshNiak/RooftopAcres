// The neighbour grandpa's guided first steps (Manubapa, Nathubapa or Bhimubapa — one per farm) (§25.2, M13 step 3): the friendly neighbour talks you
// through the first few things in a small speech bubble, with a bouncing arrow at what to tap.
// Progress is per farm and farmer on this device; every step can be skipped and the whole
// guide turned off. It never blocks anything: the farm works the same with or without it.
import type { GameState } from '../sim/state';
import { stats } from '../sim/milestones';
import type { Camera } from '../render/camera';
import { grandpaName } from '../data/grandpa';
import { doneShare } from '../sim/fieldwork';
import type { OpKind } from '../data/machines';

const h = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

export type Flag = 'tractor' | 'friends';
type Target = { k: 'world'; at: (s: GameState) => { x: number; y: number } | null } | { k: 'el'; sel: string } | null;
interface Step {
  id: string;
  say: string;
  /** shown instead while the step is under way (e.g. a hired job is running) */
  busy?: (s: GameState) => string | null;
  done: (s: GameState, flags: Set<string>) => boolean;
  target: Target;
  ok?: string;
}

const field = (num: number) => (s: GameState) => { const f = s.fields.find(f => f.num === num); return f ? { x: f.rect.x + f.rect.w / 2, y: f.rect.y + f.rect.h / 2 } : null; };
/** someone is at it: a hired driver on the field, or part of it already done by hand (v0.44 fields go patch by patch) */
const jobOn = (s: GameState, num: number, kind?: OpKind) => { const f = s.fields.find(f => f.num === num); return !!f && (s.jobs.some(j => j.fieldId === f.id && (!kind || j.kind === kind)) || (!!kind && kind !== 'harvest' && doneShare(f, kind) > 0)); };

/** share of a field done for an op (reads only) */
const worked = (s: GameState, num: number, kind: OpKind) => { const f = s.fields.find(f => f.num === num); return f ? doneShare(f, kind) : 0; };

export const GUIDE: Step[] = [
  {
    id: 'tractor', target: { k: 'world', at: s => s.vehicles.find(v => v.model === 't_rusty')?.pos ?? null },
    say: 'Howdy, neighbour! I’m <b>{gp}</b> from the farm next door. That red one’s <b>Old Rusty</b>, your tractor — old, but she works! Give her a tap.',
    done: (_s, f) => f.has('tractor'),
  },
  {
    id: 'harvest', target: { k: 'world', at: field(2) },
    say: 'Crops take a few days to grow, so I’ve lent you a ripe field — <b>Field 2</b>. Your old combine is in the yard: hop in and drive it over the wheat — or tap the field and hire <b>Bill</b>’s crew.',
    busy: s => jobOn(s, 2, 'harvest') ? 'The wheat’s coming in! When the tank fills, pull up by the silo — or beside a trailer — and tap <b>Unload</b> 🌾' : null,
    done: s => stats(s).harvests >= 1,
  },
  {
    id: 'sell', target: { k: 'el', sel: '.tabbar [data-tab=market]' },
    say: 'Grain in the silo! Pop over to the <b>📈 Market</b> and sell some — the trucks do the driving.',
    done: s => stats(s).soldL > 0,
  },
  {
    id: 'plough', target: { k: 'world', at: field(1) },
    say: 'Now <b>Field 1</b> needs ploughing. Tap Old Rusty → <b>🔗 Hitch</b> the plough and drive onto the field (shift to <b>L</b> 🐢 for ploughing — it’s slow and strong). Plough as much as you like — in the cab, <b>🧑‍🌾 Auto</b> hands the rest to a hired driver.',
    busy: s => jobOn(s, 1, 'plough') ? 'That’s the way — nice straight furrows! 🚜' : null,
    // a good part of Field 1 worked counts too: fields go patch by patch now (v0.44)
    done: s => stats(s).tilled >= 1 || worked(s, 1, 'plough') + worked(s, 1, 'sow') >= 0.2,
  },
  {
    id: 'sow', target: { k: 'world', at: field(1) },
    say: 'Lovely soil. Now <b>sow</b> Field 1 — wheat is a fine start. Hitch the seeder and drive over the ploughed ground — only the bits you sow will grow.',
    busy: s => jobOn(s, 1, 'sow') ? 'Seeds going in — they’ll sprout in no time 🌱' : null,
    done: s => stats(s).sown >= 1 || worked(s, 1, 'sow') >= 0.2,
  },
  {
    id: 'friends', target: { k: 'el', sel: '.netpill' }, ok: 'Later',
    say: 'Farming’s better with friends. Tap <b>🌐</b> to add them to the farm — they can drop by any time, even when you’re asleep.',
    done: (_s, f) => f.has('friends'),
  },
  {
    id: 'end', target: null, ok: 'Thanks, {gp}! 👋',
    say: 'That’s the lot! From here it’s your farm — tap the <b>🎯 goal</b> pill to pick something to work towards. I’ll be at the Co-op if you need me.',
    done: () => false,
  },
];

interface Saved { done: string[]; off?: boolean }

export class Guide {
  readonly root = h('div', 'guide');
  private arrow = h('div', 'garrow', '<span>⬇️</span>');
  private flags = new Set<string>();
  private saved: Saved;
  private key: string;
  private shown = '';
  private paused = true;

  /** the step whose target the camera last moved to (only once per step) */
  private framed = '';
  /** this farm's grandpa */
  readonly gp: string;
  private dir = 'down';

  constructor(private state: () => GameState, private cam: () => Camera, farmId: string, me: string, parent: HTMLElement, start: boolean, private focus: (x: number, y: number) => void) {
    this.key = `ra.guide.${farmId}.${me}`;
    this.gp = grandpaName(farmId);
    let s: Saved | null = null;
    try { s = JSON.parse(localStorage.getItem(this.key) ?? 'null'); } catch { /* private mode */ }
    // a farm that is past its first minutes (or one this farmer has played before) gets no guide
    this.saved = s ?? (start ? { done: [] } : { done: [], off: true });
    for (const id of this.saved.done) this.flags.add(id);
    this.root.addEventListener('pointerdown', e => e.stopPropagation());
    parent.append(this.root, this.arrow);
    this.store();
  }

  get active() { return !this.saved.off; }
  /** Start showing (after the story / intro). */
  resume() { this.paused = false; }
  flag(f: Flag) { if (!this.flags.has(f)) { this.flags.add(f); } }
  /** Turn the guide back on from the start (☰ → Help). */
  restart() { this.saved = { done: [] }; this.flags.clear(); this.store(); this.shown = ''; this.paused = false; }

  private store() { try { localStorage.setItem(this.key, JSON.stringify(this.saved)); } catch { /* private mode */ } }
  private current(s: GameState): Step | null {
    if (this.saved.off) return null;
    for (const st of GUIDE) {
      if (this.saved.done.includes(st.id)) continue;
      if (st.done(s, this.flags)) { this.saved.done.push(st.id); this.store(); continue; }
      return st;
    }
    return null;
  }
  private finish(id: string) { if (!this.saved.done.includes(id)) this.saved.done.push(id); if (id === 'end') this.saved.off = true; this.store(); }

  /** Per frame: pick the step, show the bubble, point the arrow. */
  update() {
    const s = this.state();
    const st = this.paused ? null : this.current(s);
    const b = document.body;
    const blocked = !st || b.classList.contains('driving') || !!document.querySelector('.panel, .sheet-backdrop.open, .story, .intro, .screen, .levelup');
    if (blocked) { this.root.classList.remove('open'); this.arrow.classList.remove('open'); return; }
    const busy = st.busy?.(s) ?? null;
    const html = (busy ?? st.say).replace('{gp}', this.gp);
    const key = `${st.id}|${html}`;
    if (key !== this.shown) {
      this.shown = key;
      this.root.innerHTML = `<div class="gface">👴</div><div class="gbody"><p>${html}</p>
        <div class="gacts">${st.target?.k === 'world' && !busy ? '<button class="ghost small" data-show>📍 Show me</button>' : ''}${st.ok ? `<button class="primary small" data-ok>${st.ok.replace('{gp}', this.gp)}</button>` : busy ? '' : '<button class="ghost small" data-skip>Skip</button>'}<button class="ghost small" data-off aria-label="Hide the guide">✕</button></div></div>`;
      this.root.querySelector('[data-ok]')?.addEventListener('click', () => this.finish(st.id));
      this.root.querySelector('[data-show]')?.addEventListener('click', () => { const w = st.target?.k === 'world' ? st.target.at(this.state()) : null; if (w) this.focus(w.x, w.y); });
      this.root.querySelector('[data-skip]')?.addEventListener('click', () => this.finish(st.id));
      this.root.querySelector('[data-off]')?.addEventListener('click', () => { this.saved.off = true; this.store(); this.root.classList.remove('open'); this.arrow.classList.remove('open'); });
    }
    this.root.classList.add('open');
    this.root.classList.toggle('up', !!document.querySelector('.card.open'));
    // the arrow: over a spot in the world or a button
    let p: [number, number] | null = null;
    let dir: 'down' | 'up' | 'side' = 'down';
    if (!busy && st.target?.k === 'world') {
      const w = st.target.at(s);
      if (w) p = this.cam().toScreen(w.x, w.y, 4);
    } else if (!busy && st.target?.k === 'el') {
      const el = document.querySelector(st.target.sel);
      const r = el?.getBoundingClientRect();
      const bar = el?.closest('.tabbar')?.getBoundingClientRect();
      if (r && r.width) {
        // a tab in the left column (landscape): point from the right; a button near the top: from below
        dir = r.left < 130 && r.top > 60 && !document.body.classList.contains('portrait') ? 'side' : r.top < 160 ? 'up' : 'down';
        p = dir === 'side' ? [(bar?.right ?? r.right) + 4, r.top + r.height / 2] : dir === 'up' ? [r.left + r.width / 2, r.bottom + 4] : [r.left + r.width / 2, r.top - 4];
      }
    }
    if (dir !== this.dir) { this.dir = dir; this.arrow.className = `garrow ${dir}`; this.arrow.innerHTML = `<span>${dir === 'side' ? '⬅️' : dir === 'up' ? '⬆️' : '⬇️'}</span>`; }
    // a new step whose spot is off screen: glide the camera there once
    const onScreen = (q: [number, number] | null) => !!q && q[0] > 20 && q[1] > 120 && q[0] < window.innerWidth - 20 && q[1] < window.innerHeight - 200;
    if (st.target?.k === 'world' && !busy && this.framed !== st.id) {
      this.framed = st.id;
      const w = st.target.at(s);
      if (w && !onScreen(p)) this.focus(w.x, w.y);
    }
    const vis = !!p && p[0] > 0 && p[1] > 20 && p[0] < window.innerWidth && p[1] < window.innerHeight + 40;
    this.arrow.classList.toggle('open', vis);
    if (vis) this.arrow.style.transform = `translate(${Math.round(p![0])}px, ${Math.round(p![1])}px)`;
  }
}
