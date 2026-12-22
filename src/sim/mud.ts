// Mud holes (SnowRunner-style, kept simple): a few soft patches on the grass between the fields.
// Drive in heavy or slow and the machine sinks; once it's down it's a dead hole: gas only
// spins the wheels. Another machine with a tow rope pulls it out (a friend in the stuck cab can
// help with gas), or a neighbour does it for a fee. Hired drivers know where the holes are and
// never get stuck: mud only touches machines a farmer is driving by hand.
// Deterministic: positions come from the farm id, wet holes from the shared weather (§3.4).
import { FIELDS, MAP_SIZE, PASTURES, POIS, inRect, onRoad } from '../data/map';
import { MACHINES } from '../data/machines';
import { book } from './economy';
import { emit } from './events';
import { sceneryHit } from './collide';
import { fieldGate } from './nav';
import { ETA, G, LOW_GEAR, massOf } from './physics';
import { LOW_TORQUE } from './engine';
import { weatherOn } from './weather';
import { byId, pullImplement } from './vehicles';
import type { FarmerId, GameState, Vehicle } from './state';

const sq = (n: number) => n * n;

/** A mud hole: centre, radius, whether it only opens after rain, and a seed for its outline. */
export interface MudPatch { x: number; y: number; r: number; wet: boolean; seed: number }

/** Rolling drag in the mud, as a share of the rig's weight (deep, sticky ground). */
export const MUD_DRAG = 0.25;
/** Slower than this in a hole and the machine starts to sink (m/s). */
export const SINK_SPEED = 1.0;
/** Seconds from rolling in to stuck when crawling. */
const SINK_TIME = 2.5;
/** How hard the hole holds a stuck rig, as a share of its weight: the pull it takes to free it. */
export const MUD_HOLD = 0.25;
/** Seconds of a strong enough pull to get a stuck machine up out of the mud. */
const FREE_TIME = 2.5;
/** While the rope is tight and pulling, the tow goes no faster than this (m/s). */
export const TOW_SPEED = 1.5;
/** Rope reach: how close the two machines must be to tie it on (m, centre to centre). */
export const TOW_REACH = 14;
/** What a neighbour charges to come and pull you out. */
export const TOW_FEE = 2500;

const PERMANENT = 8, WET = 4;
let cache: { farm: string; list: MudPatch[] } | null = null;

/** Every mud hole on this farm's map (wet ones included), from the farm id. */
export function allMud(farmId: string): MudPatch[] {
  if (cache?.farm === farmId) return cache.list;
  let h = 2166136261;
  for (let i = 0; i < farmId.length; i++) h = Math.imul(h ^ farmId.charCodeAt(i), 16777619) >>> 0;
  h ^= 0x6d756421; // "mud!"
  const rnd = () => { h = (h + 0x6d2b79f5) >>> 0; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const gates = FIELDS.map(f => fieldGate(f.rect));
  const list: MudPatch[] = [];
  for (let tries = 0; tries < 3000 && list.length < PERMANENT + WET; tries++) {
    // on the grass just outside a field edge: where you cut across from one field to the next
    const f = FIELDS[Math.floor(rnd() * FIELDS.length)].rect;
    const r = 4.5 + rnd() * 2.5, off = r + 1.5 + rnd() * 4, side = Math.floor(rnd() * 4), u = 0.15 + rnd() * 0.7;
    const x = side === 0 ? f.x - off : side === 1 ? f.x + f.w + off : f.x + f.w * u;
    const y = side === 2 ? f.y - off : side === 3 ? f.y + f.h + off : f.y + f.h * u;
    if (x < 40 || y < 50 || x > MAP_SIZE - 40 || y > MAP_SIZE - 40) continue;
    if (onRoad(x, y, r + 3)) continue;
    if (FIELDS.some(o => inRect(x, y, o.rect, r + 0.5))) continue;
    if (POIS.some(p => inRect(x, y, p.rect, r + 6)) || PASTURES.some(p => inRect(x, y, p.rect, r + 3))) continue;
    if (gates.some(g => sq(g.x - x) + sq(g.y - y) < sq(r + 10))) continue;
    if (sceneryHit(x, y, r + 1)) continue;
    if (list.some(p => sq(p.x - x) + sq(p.y - y) < 60 * 60)) continue;
    list.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, r: Math.round(r * 10) / 10, wet: list.length >= PERMANENT, seed: Math.floor(rnd() * 1e6) });
  }
  cache = { farm: farmId, list };
  return list;
}

/** Did it rain today or yesterday? Then the low spots are holes too. */
export function wetGround(s: GameState): boolean {
  const w = (d: number) => { const x = weatherOn(s.farmId, d); return x === 'rain' || x === 'drizzle'; };
  return w(s.clock.day) || w(s.clock.day - 1);
}

/** The mud holes that are soft right now. */
export function activeMud(s: GameState): MudPatch[] {
  const all = allMud(s.farmId);
  return wetGround(s) ? all : all.filter(p => !p.wet);
}

/** The hole a point is in, if any. */
export function mudAt(s: GameState, x: number, y: number): MudPatch | undefined {
  for (const p of activeMud(s)) { const dx = x - p.x, dy = y - p.y; if (dx * dx + dy * dy < p.r * p.r) return p; }
  return undefined;
}

/** Is a hand-driven rig (the machine or what it pulls) in a hole? Hired / auto driving never is. */
export function rigInMud(s: GameState, v: Vehicle): MudPatch | undefined {
  if (!v.drive || v.mud?.towed) return undefined;
  const i = byId(s, v.implement);
  return mudAt(s, v.pos.x, v.pos.y) ?? (i ? mudAt(s, i.pos.x, i.pos.y) : undefined);
}

/** Extra drag of the mud on a rig of this mass (N), or 0 out of it. Used by moveDriven (and the guest's prediction). */
export function mudDrag(s: GameState, v: Vehicle, mass: number): number {
  return rigInMud(s, v) ? MUD_DRAG * mass * G : 0;
}

/** Whole rig mass (machine + what it pulls). */
function rigMass(s: GameState, v: Vehicle): number {
  const i = byId(s, v.implement);
  return massOf(v) + (i ? massOf(i) : 0);
}

/** The most a machine can pull at a crawl (N): engine in its gear, but no more than its tyres grip on grass. */
export function pullOf(v: Vehicle): number {
  const d = MACHINES[v.model];
  const low = v.drive?.gear === 'L' ? LOW_TORQUE : 1;
  const engine = (d.hp ?? 0) * 746 * ETA / ((d.roadSpeed ?? 6) * LOW_GEAR) * low;
  const grip = 0.6 * massOf(v) * G;
  return engine < grip ? engine : grip;
}

/** What a stuck rig needs to come out (N). */
export function holdOf(s: GameState, v: Vehicle): number { return MUD_HOLD * rigMass(s, v) * G; }

/** Can this tow pull that machine out? (its driver giving gas the way the rope pulls helps with half its own pull) */
export function towStrongEnough(s: GameState, tower: Vehicle, stuck: Vehicle): boolean {
  // forward gas helps a pull ahead of it, reverse a pull from behind; pushing against the rope doesn't
  const along = (stuck.dir.x * (tower.pos.x - stuck.pos.x) + stuck.dir.y * (tower.pos.y - stuck.pos.y)) * (stuck.drive?.throttle ?? 0);
  const help = along > 0 ? pullOf(stuck) * 0.5 : 0;
  return pullOf(tower) + help >= holdOf(s, stuck);
}

/**
 * Sinking, after the machine has moved this tick (host / single player: tickManual; guests: the
 * pose). In a hole and crawling: it sinks; deep enough and it's stuck for good.
 */
export function mudStep(s: GameState, v: Vehicle, dt: number) {
  const m = v.mud;
  if (m?.stuck || m?.towed) return;
  const hole = rigInMud(s, v);
  if (!hole) { if (m) { m.depth -= dt / 1.5; if (m.depth <= 0) v.mud = undefined; } return; }
  const sp = v.speed < 0 ? -v.speed : v.speed;
  const mud = v.mud ??= { depth: 0, stuck: false };
  if (sp < SINK_SPEED) mud.depth += dt / SINK_TIME;
  else mud.depth -= dt / (SINK_TIME * 2);
  if (mud.depth < 0) mud.depth = 0;
  if (mud.depth >= 1) {
    mud.depth = 1; mud.stuck = true;
    v.speed = 0;
    emit({ k: 'stuck', vehicle: v.id, by: v.drive?.by ?? s.owner });
  }
}

/** Tie a tow rope from the machine you drive to a stuck one close by (or take it off). */
export function towToggle(s: GameState, by: FarmerId, id: number, on: boolean): string | null {
  const v = byId(s, id);
  if (!v?.drive || v.drive.by !== by) return 'You’re not driving that';
  if (!on) { v.tow = undefined; return null; }
  if (v.kind !== 'tractor' && v.kind !== 'harvester') return 'Tow with a tractor or a combine';
  if (v.mud?.stuck) return 'You’re stuck yourself';
  const t = towable(s, v);
  if (!t) return 'Drive up close to a stuck machine';
  const d = Math.sqrt(sq(t.pos.x - v.pos.x) + sq(t.pos.y - v.pos.y));
  v.tow = { to: t.id, len: d > 5 ? d : 5 };
  emit({ k: 'towRope', tower: v.id, stuck: t.id, by });
  return null;
}

/** The stuck machine near enough to tie a rope to. */
export function towable(s: GameState, v: Vehicle): Vehicle | undefined {
  let best: Vehicle | undefined, bd = TOW_REACH * TOW_REACH;
  for (const o of s.vehicles) {
    if (o === v || !o.mud?.stuck || o.id === v.implement) continue;
    const d = sq(o.pos.x - v.pos.x) + sq(o.pos.y - v.pos.y);
    if (d < bd) { bd = d; best = o; }
  }
  return best;
}

/**
 * The rope on the machine that pulls, before it moves (moveDriven, also on a guest's phone):
 * where it may get to. Too weak: the rope holds it at its length (the wheels just spin).
 * Strong enough: it may pull, but only slowly. Returns the speed cap, or null for none.
 */
export function towLimit(s: GameState, v: Vehicle): { hold: boolean; cap: number } | null {
  if (!v.tow) return null;
  const t = byId(s, v.tow.to);
  if (!t || !t.mud) return null;
  // still down in the hole: the rope holds you while you strain (towStep lifts it out); then a slow pull
  return towStrongEnough(s, v, t) && !t.mud.stuck ? { hold: false, cap: TOW_SPEED } : { hold: true, cap: 0 };
}

/** After the tower has moved: a tight rope drags the stuck machine up and out. */
export function towStep(s: GameState, v: Vehicle, dt: number) {
  if (!v.tow) return;
  const t = byId(s, v.tow.to);
  if (!t?.mud) { v.tow = undefined; return; }
  const dx = v.pos.x - t.pos.x, dy = v.pos.y - t.pos.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d > TOW_REACH * 2.5) { v.tow = undefined; return; } // the rope came off
  // pulling = the rope is tight and the tower is driving away from the stuck machine
  const away = v.drive ? (v.dir.x * dx + v.dir.y * dy) / (d || 1) * v.drive.throttle : 0;
  if (d < v.tow.len - 0.3 || away <= 0 || !towStrongEnough(s, v, t)) return; // slack, not pulling, or too heavy
  // the rope is tight and strong enough: up out of the mud, then dragged along behind
  const m = t.mud;
  if (m.stuck) {
    m.depth -= dt / FREE_TIME;
    if (m.depth > 0) return;
    m.depth = 0; m.stuck = false; m.towed = true;
  }
  if (d <= v.tow.len) return;
  const k = (d - v.tow.len) / d;
  t.pos = { x: t.pos.x + dx * k, y: t.pos.y + dy * k };
  t.speed = 0;
  pullImplement(s, t);
  // well clear of every hole (not just over the rim, or it rolls straight back in): the rope comes off
  if (clearOfMud(s, t)) {
    t.mud = undefined;
    v.tow = undefined;
    emit({ k: 'towedOut', vehicle: t.id, by: v.drive?.by ?? s.owner, coins: 0, tower: v.id });
  }
}

/** Metres of firm ground a towed rig is dragged onto past the rim before the rope comes off. */
export const TOW_CLEAR = 3;

/** Is the rig (machine and what it pulls) all the way out of every hole, with TOW_CLEAR to spare? */
export function clearOfMud(s: GameState, v: Vehicle): boolean {
  const i = byId(s, v.implement);
  const away = (m: Vehicle) => {
    const pad = MACHINES[m.model].length / 2 + TOW_CLEAR;
    for (const p of activeMud(s)) if (sq(m.pos.x - p.x) + sq(m.pos.y - p.y) < sq(p.r + pad)) return false;
    return true;
  };
  return away(v) && (!i || away(i));
}

/**
 * A machine half dragged out whose rope came off (untied, the tower's driver got out, it broke
 * loose or fell apart): still in the hole, it settles back in, stuck (so a rope or a neighbour
 * can free it again); on firm ground it's free. Never left frozen on a rope that isn't there.
 */
export function looseTows(s: GameState) {
  for (const v of s.vehicles) {
    if (!v.mud?.towed || s.vehicles.some(o => o.tow?.to === v.id)) continue;
    const i = byId(s, v.implement);
    if (mudAt(s, v.pos.x, v.pos.y) || (i && mudAt(s, i.pos.x, i.pos.y))) v.mud = { depth: 1, stuck: true };
    else v.mud = undefined;
  }
}

/** A neighbour comes with a big tractor and pulls it out, for a fee (so nobody is stuck for good). */
export function callTow(s: GameState, by: FarmerId, id: number): string | null {
  const v = byId(s, id);
  if (!v?.mud?.stuck) return 'It isn’t stuck';
  // never blocks play (P6): even in the red the neighbour comes; the bill goes on the books
  s.money -= TOW_FEE;
  book(s, 'work', -TOW_FEE);
  const hole = mudAt(s, v.pos.x, v.pos.y) ?? (() => { const i = byId(s, v.implement); return i ? mudAt(s, i.pos.x, i.pos.y) : undefined; })();
  if (hole) {
    // pulled out on the side it is nearest, facing away, with whatever it pulls clear of the hole too
    const i = byId(s, v.implement);
    const out = hole.r + 4 + MACHINES[v.model].length + (i ? MACHINES[i.model].length : 0);
    let nx = v.pos.x - hole.x, ny = v.pos.y - hole.y;
    const l = Math.sqrt(nx * nx + ny * ny);
    if (l > 0.01) { nx /= l; ny /= l; } else { nx = v.dir.x; ny = v.dir.y; }
    // try that way first, then turn round in eighths until the spot is clear of trees and water
    const c = 0.7071067811865476;
    for (let k = 0; k < 8; k++) {
      const px = hole.x + nx * out, py = hole.y + ny * out;
      if (!sceneryHit(px, py, 3)) break;
      const rx = nx * c - ny * c, ry = nx * c + ny * c; nx = rx; ny = ry;
    }
    v.pos = { x: hole.x + nx * out, y: hole.y + ny * out };
    v.dir = { x: nx, y: ny };
    pullImplement(s, v);
  }
  v.mud = undefined;
  v.speed = 0;
  for (const o of s.vehicles) if (o.tow?.to === v.id) o.tow = undefined;
  emit({ k: 'towedOut', vehicle: v.id, by, coins: TOW_FEE });
  return null;
}
