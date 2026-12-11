// Presence (§17, M7): the farm remembers who worked it, so friends who play apart can
// feel each other. The sim turns its own events into a compact journal, samples where
// farmers drove (for the "while you were away" ghost replay), and keeps notes, gifts,
// thanks, keepsakes and the shared weekly farm goal. Deterministic: the only clock it
// knows is the wall time the client hands in with `hello` (an input like any other).
import { teamWeek } from './team';
import { MACHINES } from '../data/machines';
import { GOODS, type GoodId } from '../data/goods';
import { emit, type SimEvent } from './events';
import { book } from './economy';
import { addXp } from './progression';
import { store } from './market';
import type { FarmerId, GameState, Vehicle } from './state';
import { playMinute, rollWeek, tAdd, titleEvents, type FarmerTitle, type WeekStats } from './titles';

export const LOG_MAX = 1500;
export const TRACK_POINTS_MAX = 6000;
/** a path sample every this many ticks (3 s) */
export const SAMPLE_TICKS = 30;
export const NOTE_MAX = 12, NOTE_LEN = 80, GIFTS_MAX = 10;
export const DAY_MS = 86_400_000;

export const KEEPSAKES = ['mug', 'cap', 'guitar', 'football', 'bat', 'kite', 'headphones', 'teddy', 'book', 'camera'] as const;
export type Keepsake = typeof KEEPSAKES[number];
export const KEEPSAKE_NAME: Record<Keepsake, string> = {
  mug: '☕ Mug', cap: '🧢 Cap', guitar: '🎸 Guitar', football: '⚽ Football', bat: '🏏 Cricket bat',
  kite: '🪁 Kite', headphones: '🎧 Headphones', teddy: '🧸 Teddy', book: '📕 Book', camera: '📷 Camera',
};

export type PKind = 'work' | 'harvest' | 'sale' | 'deliver' | 'buy' | 'sellMachine' | 'animal' | 'crew' | 'book' | 'milestone' | 'chest'
  | 'slept' | 'thanks' | 'note' | 'noteDone' | 'gift' | 'opened' | 'keepsake' | 'join' | 'weekGoal' | 'team' | 'titles';
/** One journal line. `w` = wall-clock ms (from the last hello), `who` = the farmer it's about. */
export interface PEntry { id: number; t: number; day: number; w: number; who: FarmerId; k: PKind; d: Record<string, any> }
/** Where a machine went: points as [x·2, y·2, …] (half-metre grid), one every SAMPLE_TICKS. */
export interface Track { v: number; m: string; who: FarmerId; hired?: boolean; t0: number; t1: number; w0: number; pts: number[] }
export interface Note { id: number; by: FarmerId; text: string; field?: number; claimedBy?: FarmerId; done?: boolean; day: number; w: number }
export interface Gift { id: number; from: FarmerId; to: FarmerId; good?: GoodId; litres?: number; flower?: boolean; day: number; w: number }
export interface WeekGoal { week: number; kind: 'sell' | 'work'; target: number; got: Record<FarmerId, number>; reward: number; done?: boolean }
export interface Presence {
  seq: number; wall: number;
  log: PEntry[]; tracks: Track[];
  /** last journal id each farmer has seen; when each last played (wall ms) */
  seen: Record<FarmerId, number>; played: Record<FarmerId, number>;
  keepsakes: Record<FarmerId, Keepsake>;
  notes: Note[]; gifts: Gift[];
  /** last flower gift per farmer (wall day number) */
  flowers: Record<FarmerId, number>;
  week?: WeekGoal;
  /** weekly fun titles (§17.6, M13): this week's stats so far, and last week's titles */
  wk?: WeekStats;
  titles?: Record<FarmerId, FarmerTitle>;
}

export function emptyPresence(): Presence {
  return { seq: 0, wall: 0, log: [], tracks: [], seen: {}, played: {}, keepsakes: {}, notes: [], gifts: [], flowers: {} };
}
const P = (s: GameState) => (s.presence ??= emptyPresence());
const farmers = (s: GameState) => [s.owner, ...s.members];
const fieldNum = (s: GameState, id: number) => s.fields.find(f => f.id === id)?.num ?? 0;
const fieldHa = (s: GameState, id: number) => { const f = s.fields.find(f => f.id === id); return f ? f.rect.w * f.rect.h / 10000 : 0; };
const wallDay = (w: number) => Math.floor(w / DAY_MS);
/** Monday-based week number of a wall time (same rule as the daily hooks). */
export const wallWeek = (w: number) => Math.floor((wallDay(w) + 3) / 7);

export function log(s: GameState, who: FarmerId, k: PKind, d: Record<string, any> = {}): PEntry {
  const p = P(s);
  const e: PEntry = { id: ++p.seq, t: s.tick, day: s.clock.day, w: p.wall, who, k, d };
  p.log.push(e);
  if (p.log.length > LOG_MAX) p.log.splice(0, p.log.length - LOG_MAX);
  return e;
}

/** Turn this step's sim events into journal lines (and weekly-goal progress). */
export function record(s: GameState, events: SimEvent[], from = 0, offline = false) {
  titleEvents(s, events, from);
  for (let i = from; i < events.length; i++) {
    const e = events[i];
    switch (e.k) {
      case 'fieldDone': {
        const fin = e.fin ?? e.by;
        if (e.kind === 'harvest') {
          // the harvest line is already there (harvested comes first): add who finished it
          const h = [...P(s).log].reverse().find(x => x.k === 'harvest' && x.d.field === fieldNum(s, e.fieldId) && x.t === s.tick);
          if (h && fin !== e.by) { h.d.started = e.by; h.who = fin; }
        } else {
          log(s, fin, 'work', { field: fieldNum(s, e.fieldId), op: e.kind, perfect: e.perfect || undefined, hand: e.hand || undefined, started: fin !== e.by ? e.by : undefined, offline: offline || undefined });
        }
        weekAdd(s, fin, 'work', fieldHa(s, e.fieldId));
        break;
      }
      case 'harvested':
        log(s, e.by, 'harvest', { field: fieldNum(s, e.fieldId), good: e.good, litres: Math.round(e.litres), perfect: e.perfect || undefined, offline: offline || undefined });
        break;
      case 'sold':
        log(s, e.by, 'sale', { good: e.good, litres: Math.round(e.litres), coins: e.coins, offline: offline || undefined });
        weekAdd(s, e.by, 'sell', e.litres);
        break;
      case 'delivered':
        log(s, e.by, 'deliver', { drop: e.drop, good: e.good, litres: Math.round(e.litres), coins: e.coins + e.tip, stars: e.stars });
        weekAdd(s, e.by, 'sell', e.litres);
        break;
      case 'bought': {
        const name = e.what === 'field' ? `Field ${fieldNum(s, e.id)}` : MACHINES[s.vehicles.find(v => v.id === e.id)?.model ?? '']?.name ?? 'a machine';
        log(s, e.by, 'buy', { what: e.what, name });
        break;
      }
      case 'soldMachine': log(s, e.by, 'sellMachine', { name: MACHINES[e.model]?.name ?? e.model, coins: e.coins }); break;
      case 'book': log(s, e.by, 'book', { id: e.id }); break;
      case 'crewHired': log(s, e.by, 'crew', { what: 'hire', worker: e.worker }); break;
      case 'crewLeft': log(s, e.by, 'crew', { what: 'leave', worker: e.worker }); break;
      case 'crewDid': log(s, e.by, 'crew', { what: e.what, worker: e.worker, field: e.field, coins: e.coins, good: e.good, n: e.n, offline: offline || undefined }); break;
      case 'penBuilt': log(s, e.by, 'animal', { what: 'pen', animal: e.animal }); break;
      case 'animalsBought': log(s, e.by, 'animal', { what: 'buy', animal: e.animal, n: e.n }); break;
      case 'collected': log(s, e.by, 'animal', { what: 'collect', animal: e.animal, product: e.product, n: e.n }); break;
      case 'animalNamed': log(s, e.by, 'animal', { what: 'name', animal: e.animal, name: e.name }); break;
      case 'milestone': log(s, e.by, 'milestone', { id: e.id, title: e.title }); break;
      case 'chest': log(s, e.by, 'chest', { coins: e.coins }); break;
      case 'member': log(s, e.user, 'join', { by: e.by }); break;
      case 'away': {
        const m = e.summary;
        if (m.ready.length || m.jobs.length || m.sold) log(s, e.by, 'slept', { days: m.days, ready: m.ready, sold: m.sold });
        break;
      }
    }
  }
}

/** Who is behind a moving machine: the driver in the cab, or whoever hired the job. */
function mover(s: GameState, v: Vehicle): { who: FarmerId; hired?: boolean } | null {
  if (v.drive) return { who: v.drive.by };
  const j = s.jobs.find(j => j.tractor === v.id && j.phase !== 'manual');
  return j ? { who: j.startedBy, hired: true } : null;
}

/** Sample where farmers' machines are (ghost replay). Called every tick; samples every 3 s. */
export function sampleTracks(s: GameState) {
  if (s.tick % SAMPLE_TICKS) return;
  const p = P(s);
  for (const v of s.vehicles) {
    if (v.kind === 'implement' || v.kind === 'trailer' || MACHINES[v.model]?.npc && !s.jobs.some(j => j.tractor === v.id)) continue;
    const sp = v.speed < 0 ? -v.speed : v.speed;
    if (sp < 0.3) continue;
    const m = mover(s, v);
    if (!m) continue;
    let tr = p.tracks.find(t => t.v === v.id && t.who === m.who && t.t1 >= s.tick - SAMPLE_TICKS * 3);
    if (!tr) { tr = { v: v.id, m: v.model, who: m.who, hired: m.hired, t0: s.tick, t1: s.tick, w0: p.wall, pts: [] }; p.tracks.push(tr); }
    tr.pts.push(Math.round(v.pos.x * 2), Math.round(v.pos.y * 2));
    tr.t1 = s.tick;
  }
  let total = 0;
  for (const t of p.tracks) total += t.pts.length / 2;
  while (total > TRACK_POINTS_MAX && p.tracks.length) total -= p.tracks.shift()!.pts.length / 2;
}

// ------------------------------------------------------------------ weekly farm goal (§1a.6)

/** This week's shared goal, sized to the farm: odd weeks sell grain, even weeks work land. */
export function newWeekGoal(s: GameState, week: number): WeekGoal {
  const ha = s.fields.filter(f => f.owned).reduce((a, f) => a + f.rect.w * f.rect.h / 10000, 0);
  const kind: WeekGoal['kind'] = week % 2 ? 'sell' : 'work';
  const target = kind === 'sell'
    ? Math.max(4000, Math.round(ha * 12000 / 1000) * 1000) // about two harvests of every field
    : Math.max(1, Math.round(ha * 6 * 10) / 10);         // every field worked about six times
  const reward = Math.max(1000, Math.round(ha * 2500 / 100) * 100);
  return { week, kind, target, got: {}, reward };
}

function weekAdd(s: GameState, who: FarmerId, kind: WeekGoal['kind'], n: number) {
  const g = P(s).week;
  if (!g || g.done || g.kind !== kind || !(n > 0)) return;
  g.got[who] = Math.round(((g.got[who] ?? 0) + n) * 100) / 100;
  let sum = 0;
  for (const k in g.got) sum += g.got[k];
  if (sum < g.target) return;
  g.done = true;
  s.money += g.reward;
  book(s, 'goals', g.reward);
  addXp(s, Math.round(g.reward / 20));
  const who2 = Object.keys(g.got);
  log(s, who, 'weekGoal', { reward: g.reward, kind: g.kind, target: g.target, farmers: who2 });
  emit({ k: 'weekGoal', reward: g.reward, farmers: who2 });
}

export const weekProgress = (g: WeekGoal) => { let sum = 0; for (const k in g.got) sum += g.got[k]; return Math.min(sum, g.target); };

// ------------------------------------------------------------------ commands

/** hello: the client says who is here and what time it is (journal times, "played today", weekly goal). */
export function hello(s: GameState, by: FarmerId, now: number, tz?: number): string | null {
  if (!(now > 0) || !Number.isFinite(now)) return 'Bad time';
  const p = P(s);
  if (now > p.wall) { rollWeek(s, p.wall, now); p.wall = now; }
  if (typeof tz === 'number' && Number.isFinite(tz) && tz >= -900 && tz <= 900) playMinute(s, by, now, tz);
  p.played[by] = now;
  const week = wallWeek(p.wall);
  if (!p.week || p.week.week < week) p.week = newWeekGoal(s, week);
  teamWeek(s);
  return null;
}

/** seen: this farmer has looked at the journal up to entry `upTo`. */
export function seen(s: GameState, by: FarmerId, upTo: number): string | null {
  const p = P(s);
  p.seen[by] = Math.max(p.seen[by] ?? 0, Math.min(upTo, p.seq));
  return null;
}

export function thanks(s: GameState, by: FarmerId, ref: number): string | null {
  const p = P(s);
  const e = p.log.find(x => x.id === ref);
  if (!e) return 'That line is too old to thank';
  if (e.who === by) return 'That was you!';
  if (!farmers(s).includes(e.who)) return 'They are no longer on this farm';
  if (p.log.some(x => x.k === 'thanks' && x.who === by && x.d.ref === ref)) return 'Already thanked 🙏';
  log(s, by, 'thanks', { ref, to: e.who, what: e.k, field: e.d.field, op: e.d.op, text: e.d.text });
  return null;
}

export function setKeepsake(s: GameState, by: FarmerId, item: string): string | null {
  if (!(KEEPSAKES as readonly string[]).includes(item)) return 'Unknown keepsake';
  const p = P(s);
  if (p.keepsakes[by] === item) return null;
  p.keepsakes[by] = item as Keepsake;
  log(s, by, 'keepsake', { item });
  return null;
}

export function addNote(s: GameState, by: FarmerId, text: string, field?: number): string | null {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return 'Write something first';
  if (t.length > NOTE_LEN) return `Notes are at most ${NOTE_LEN} characters`;
  if (field !== undefined && !s.fields.some(f => f.num === field)) return 'No such field';
  const p = P(s);
  if (p.notes.filter(n => !n.done).length >= NOTE_MAX) return 'The notice board is full — finish or remove a note';
  const e = log(s, by, 'note', { text: t, field });
  p.notes.push({ id: e.id, by, text: t, field, day: s.clock.day, w: p.wall });
  p.notes = p.notes.slice(-NOTE_MAX * 2);
  return null;
}

export function noteAction(s: GameState, by: FarmerId, id: number, act: 'claim' | 'done' | 'remove'): string | null {
  const p = P(s);
  const n = p.notes.find(n => n.id === id);
  if (!n) return 'That note is gone';
  if (act === 'remove') {
    if (n.by !== by && by !== s.owner) return 'Only its writer or the owner can take a note down';
    p.notes.splice(p.notes.indexOf(n), 1);
    return null;
  }
  if (n.done) return 'Already done';
  if (act === 'claim') {
    if (n.claimedBy && n.claimedBy !== by) return `${n.claimedBy} is already on it`;
    n.claimedBy = n.claimedBy === by ? undefined : by;
    return null;
  }
  n.done = true;
  n.claimedBy ??= by;
  log(s, by, 'noteDone', { text: n.text, field: n.field, to: n.by });
  // the writer thanks whoever did it, automatically (§17.5)
  if (n.by !== by) log(s, n.by, 'thanks', { to: by, what: 'noteDone', text: n.text, auto: true });
  return null;
}

/** Leave a gift crate at the farm gate: goods from storage, or a free flower once a day. */
export function giveGift(s: GameState, by: FarmerId, to: FarmerId, good?: GoodId, litres?: number): string | null {
  const p = P(s);
  if (to === by) return 'A gift for someone else 🙂';
  if (!farmers(s).includes(to)) return `${to} is not on this farm`;
  if (p.gifts.length >= GIFTS_MAX) return 'The gate is full of gifts already';
  if (good === undefined) {
    const today = wallDay(p.wall);
    if (p.flowers[by] === today) return 'One flower a day 🌼 — come back tomorrow';
    p.flowers[by] = today;
    const e = log(s, by, 'gift', { to, flower: true });
  tAdd(s, by, 'gifts', 1);
    p.gifts.push({ id: e.id, from: by, to, flower: true, day: s.clock.day, w: p.wall });
    return null;
  }
  if (!GOODS[good]) return 'Unknown goods';
  const have = s.storage[good] ?? 0;
  const n = Math.floor(litres ?? 0);
  if (!(n > 0)) return 'Choose how much';
  if (n > have) return `Only ${Math.floor(have)} L in storage`;
  s.storage[good] = have - n;
  const e = log(s, by, 'gift', { to, good, litres: n });
  tAdd(s, by, 'gifts', 1);
  p.gifts.push({ id: e.id, from: by, to, good, litres: n, day: s.clock.day, w: p.wall });
  return null;
}

export function openGift(s: GameState, by: FarmerId, id: number): string | null {
  const p = P(s);
  const g = p.gifts.find(g => g.id === id);
  if (!g) return 'That gift is gone';
  if (g.to !== by) return `That crate is for ${g.to}`;
  p.gifts.splice(p.gifts.indexOf(g), 1);
  if (g.good && g.litres) store(s, g.good, g.litres, by);
  log(s, by, 'opened', { from: g.from, good: g.good, litres: g.litres, flower: g.flower });
  return null;
}

/**
 * Hand-offs (§1a.6): the steps of each crop cycle on a field, with who did them —
 * "Vortex ploughed → Hsay sowed → Yumpri harvested". Only cycles with two or more farmers.
 * Keyed by the harvest line's id so the journal can show it right under that line.
 */
export function handoffs(log: PEntry[]): Map<number, { field: number; steps: { who: string; op: string }[] }> {
  const open = new Map<number, { who: string; op: string }[]>();
  const out = new Map<number, { field: number; steps: { who: string; op: string }[] }>();
  for (const e of log) {
    if (e.k !== 'work' && e.k !== 'harvest') continue;
    const f = e.d.field as number;
    const steps = open.get(f) ?? [];
    steps.push({ who: e.who, op: e.k === 'harvest' ? 'harvest' : e.d.op });
    open.set(f, steps);
    if (e.k === 'harvest') {
      if (new Set(steps.map(s => s.who)).size >= 2) out.set(e.id, { field: f, steps });
      open.delete(f);
    }
  }
  return out;
}

/** Journal lines from other farmers this farmer hasn't seen yet (for "while you were away"). */
export function unseen(s: GameState, me: FarmerId): PEntry[] {
  const p = P(s);
  const since = p.seen[me] ?? 0;
  return p.log.filter(e => e.id > since && e.who !== me);
}
