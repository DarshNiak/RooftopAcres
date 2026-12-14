// Team jobs (§1a.7, M8): one special job a week that the farm does together, live.
// - Each real-time week brings one: the Giant Harvest, the Mill Contract or a Sowing Bee.
// - Prep runs all week and needs nobody else: fill the co-op seed store, plough the
//   neighbour's fields for the bee… Prep work counts toward each farmer's share.
// - The finale is open Thursday to Sunday and only while at least half of the farm's
//   farmers are online together (at least 2): harvest / sow the team fields or drive
//   the contract to the mill.
// - Bigger team, bigger reward: +10% for each farmer beyond two; the best rewards — a
//   trophy on the porch, and after two trophies the Co-op Gold machines — only come from here.
// Online farmers reach the sim only through the host's `online` command, so this stays
// deterministic. Nothing ordinary is locked behind it.
import { CROPS, type CropId } from '../data/crops';
import { MACHINES, type OpKind } from '../data/machines';
import { type GoodId, GOODS } from '../data/goods';
import { book, freeSpot } from './economy';
import { emit, type SimEvent } from './events';
import { addXp } from './progression';
import { log, wallWeek, DAY_MS } from './presence';
import { seasonOf, type Field, type FarmerId, type GameState } from './state';
import { leaveCabOf } from './manual';

export type TeamKind = 'harvest' | 'contract' | 'bee';
export type Role = 'combine' | 'trailer' | 'plough' | 'seeder' | 'stock';
export const ROLE_NAME: Record<Role, string> = { combine: '🌾 Combine', trailer: '🚛 Grain trailer', plough: '🚜 Plough', seeder: '🌱 Seeder', stock: '📦 Seed store' };
export const TEAM_NAME: Record<TeamKind, { name: string; icon: string; blurb: string }> = {
  harvest: { name: 'The Giant Harvest', icon: '🌾', blurb: 'The neighbours’ big fields are ripe and they need a team: harvest them together.' },
  contract: { name: 'The Mill Contract', icon: '🚛', blurb: 'Riverside Mill wants a mountain of grain this weekend: drive it there together.' },
  bee: { name: 'The Sowing Bee', icon: '🌱', blurb: 'Plough the neighbours’ fields during the week, then sow them together.' },
};
/** Thursday … Sunday of each week (0 = Monday). */
export const OPEN_FROM_DOW = 3;
/** Trophies before the Co-op Gold machines appear in the shop. */
export const GOLD_TROPHIES = 2;

export interface TeamJob {
  week: number; kind: TeamKind;
  /** fields lent by the neighbours for this job (field ids) */
  parcels: number[];
  /** ops before the finale (prep, solo ok) and the finale op (live only) */
  prep: OpKind[]; finale?: OpKind; crop?: CropId;
  /** contract: litres to deliver to the mill (prep: seed store / sacks count too) */
  target: number; got: number;
  /** co-op seed store (prep for every kind): litres asked and given */
  store: number; stored: number;
  /** share points per farmer (≈ m² worked, litres delivered/stored ÷ 10) */
  share: Record<FarmerId, number>;
  prepShare: Record<FarmerId, number>;
  roles: Record<FarmerId, Role[]>;
  /** farmers who worked the finale live */
  live: FarmerId[];
  reward: number;
  done?: boolean; paid?: number;
  /** "plan a farm night" (§1a.7): slot → farmers who can make it (slot = day*2 + evening) */
  votes: Record<number, FarmerId[]>;
}
export interface Trophy { week: number; kind: TeamKind; name: string; farmers: FarmerId[]; day: number }

const DOW = (wall: number) => (Math.floor(wall / DAY_MS) + 3) % 7;
const farmers = (s: GameState) => [s.owner, ...s.members];

/** Farmers needed online together for the finale: half the farm, at least 2. */
export function quorum(s: GameState): number { return Math.max(2, Math.ceil(farmers(s).length / 2)); }
export function onlineCount(s: GameState): number { return (s.online ?? []).filter(u => farmers(s).includes(u)).length; }
/** Is the finale playable right now? */
export function teamLive(s: GameState): boolean {
  const t = s.team;
  return !!t && !t.done && teamOpen(s) && onlineCount(s) >= quorum(s);
}
/** Inside the Thursday–Sunday window of the job's week. */
export function teamOpen(s: GameState): boolean {
  const t = s.team, w = s.presence?.wall ?? 0;
  return !!t && wallWeek(w) === t.week && DOW(w) >= OPEN_FROM_DOW;
}
export function isParcel(s: GameState, f: Field): boolean { return !!s.team && !s.team.done && s.team.parcels.includes(f.id); }
/** May the farm work this field? Its own fields, and the team job's lent fields. */
export function workable(s: GameState, f: Field): boolean { return f.owned || isParcel(s, f); }

/**
 * Can this op run on this field now? Prep ops any time this week; the finale only live and
 * only by the team's own hands (hired drivers and Bill do prep, not the finale).
 */
export function parcelRule(s: GameState, f: Field, kind: OpKind, hired: boolean): string | null {
  const t = s.team;
  if (!t || !isParcel(s, f)) return null;
  if (t.prep.includes(kind)) return null;
  if (kind !== t.finale) return `This team field needs ${t.prep[0] ?? t.finale} first`;
  if (hired) return 'The finale is for the team — hop in and drive it yourselves';
  if (!teamOpen(s)) return `${TEAM_NAME[t.kind].name} opens on Thursday`;
  const need = quorum(s), on = onlineCount(s);
  if (on < need) return `Needs ${need} farmers online together (${on} now)`;
  return null;
}

/** New week: a new team job (deterministic from the week number and the farm). */
export function newTeamJob(s: GameState, week: number): TeamJob {
  const kinds: TeamKind[] = ['harvest', 'contract', 'bee'];
  const kind = kinds[((week % 3) + 3) % 3];
  const ha = Math.max(0.3, s.fields.filter(f => f.owned).reduce((n, f) => n + f.rect.w * f.rect.h, 0) / 10000);
  // the two biggest neighbour fields (by number when equal) are lent for the week
  const free = s.fields.filter(f => !f.owned && !s.jobs.some(j => j.fieldId === f.id))
    .sort((a, b) => b.rect.w * b.rect.h - a.rect.w * a.rect.h || a.num - b.num);
  const n = Math.min(free.length, farmers(s).length >= 4 ? 3 : 2);
  // keep them a sensible size for a few friends: the smaller of the big ones
  const parcels = kind === 'contract' ? [] : free.slice(Math.max(0, free.length - 8)).sort((a, b) => b.rect.w * b.rect.h - a.rect.w * a.rect.h).slice(0, n).map(f => f.id);
  const season = seasonOf(s.clock.day);
  const crop: CropId = season === 2 ? 'barley' : season === 1 ? 'canola' : 'wheat';
  const t: TeamJob = {
    week, kind, parcels, prep: [], target: 0, got: 0,
    store: Math.max(1000, Math.round(ha * 3) * 500), stored: 0,
    share: {}, prepShare: {}, roles: {}, live: [], reward: 0, votes: {},
  };
  if (kind === 'harvest') { t.finale = 'harvest'; t.crop = crop; }
  else if (kind === 'bee') { t.prep = ['plough']; t.finale = 'sow'; t.crop = crop; }
  else t.target = Math.max(6000, Math.round(ha * 10) * 1000);
  const area = parcels.reduce((a, id) => { const f = s.fields.find(x => x.id === id)!; return a + f.rect.w * f.rect.h; }, 0);
  t.reward = Math.round((2000 + area * 0.4 + t.target * 0.15) / 100) * 100;
  for (const id of parcels) {
    const f = s.fields.find(x => x.id === id)!;
    if (kind === 'harvest') Object.assign(f, { state: 'READY', crop: CROPS[crop] ? crop : 'wheat', growth: 1, perfect: false, fertilised: false });
    else Object.assign(f, { state: 'STUBBLE', crop: null, growth: 0 });
    // set up afresh for the week: its cells (if it had any) start again from this state
    f.cells = undefined; f.plants = undefined; f.rev = (f.rev ?? 0) + 1;
  }
  return t;
}

/** hello / online: start this week's job when the week changes; a missed one just ends. */
export function teamWeek(s: GameState) {
  const wall = s.presence?.wall ?? 0;
  if (!wall) return;
  const week = wallWeek(wall);
  if (s.team && s.team.week >= week) return;
  if (s.team && !s.team.done) log(s, s.owner, 'team', { kind: s.team.kind, missed: true });
  s.team = newTeamJob(s, week);
}

/** online command (host only): who is in the session right now. */
export function setOnline(s: GameState, users: FarmerId[]): string | null {
  const list = [...new Set(users.map(u => String(u).toLowerCase()))].filter(u => farmers(s).includes(u)).slice(0, 6);
  s.online = list;
  // a farmer who dropped out leaves their cab; their machine waits where it stands
  for (const v of s.vehicles) if (v.drive && !list.includes(v.drive.by)) leaveCabOf(s, v);
  for (const v of s.vehicles) if (v.rider && (!list.includes(v.rider) || !v.drive)) v.rider = undefined;
  welcomeTractor(s);
  return null;
}

/**
 * The welcome tractor (M8.6): the first time two farmers are on the farm together and it owns only
 * one tractor, a second Old Rusty rolls up to the yard so both can drive. Given once per farm.
 */
export function welcomeTractor(s: GameState) {
  if (s.helper || s.online.length < 2) return;
  s.helper = true;
  if (s.vehicles.filter(v => v.kind === 'tractor' && !MACHINES[v.model].npc).length >= 2) return;
  const d = MACHINES.t_rusty;
  const p = freeSpot(s, 6);
  const v = {
    id: s.nextId++, model: 't_rusty', kind: d.kind, pos: { ...p }, dir: { x: 1, y: 0 }, speed: 0, mode: 'parked' as const, path: [], pathIdx: 0,
    lowered: false, parkedTick: s.tick, dirt: 0, boughtBy: s.online[0], boughtDay: s.clock.day,
  };
  s.vehicles.push(v);
  emit({ k: 'welcomeTractor', id: v.id });
}

/** Give grain to the co-op seed store (prep: counts for the giver, and toward the contract). */
export function teamStore(s: GameState, by: FarmerId, good: GoodId, litres: number): string | null {
  const t = s.team;
  if (!t || t.done) return 'No team job right now';
  if (!GOODS[good] || GOODS[good].store !== 'silo') return 'The co-op takes grain';
  const have = Math.floor(s.storage[good] ?? 0);
  const want = t.kind === 'contract' ? t.target - t.got + Math.max(0, t.store - t.stored) : t.store - t.stored;
  const n = Math.min(have, Math.floor(litres), Math.max(0, want));
  if (n <= 0) return have <= 0 ? `No ${GOODS[good].name.toLowerCase()} in storage` : 'The seed store is full';
  s.storage[good] = have - n;
  const toStore = Math.min(n, Math.max(0, t.store - t.stored));
  t.stored += toStore;
  if (t.kind === 'contract') t.got = Math.min(t.target, t.got + (n - toStore));
  credit(t, by, n / 10, 'stock', true);
  log(s, by, 'team', { kind: t.kind, stored: n, good });
  emit({ k: 'team', by, what: 'stored', n });
  check(s);
  return null;
}

/** Plan a farm night: tick the slots you can make (slot = day of the window × 2 + evening). */
export function teamVote(s: GameState, by: FarmerId, slot: number, on: boolean): string | null {
  const t = s.team;
  if (!t || t.done) return 'No team job right now';
  if (!(slot >= 0 && slot < 8) || slot % 1) return 'Pick a time';
  const list = t.votes[slot] ?? [];
  const has = list.includes(by);
  if (on && !has) list.push(by);
  if (!on && has) list.splice(list.indexOf(by), 1);
  t.votes[slot] = list;
  return null;
}
/** The time most farmers can make (ties → the earliest). */
export function bestSlot(t: TeamJob): number | null {
  let best: number | null = null, n = 0;
  for (let i = 0; i < 8; i++) { const k = t.votes[i]?.length ?? 0; if (k > n) { n = k; best = i; } }
  return best;
}

function credit(t: TeamJob, by: FarmerId, pts: number, role: Role, prep: boolean) {
  t.share[by] = (t.share[by] ?? 0) + pts;
  if (prep) t.prepShare[by] = (t.prepShare[by] ?? 0) + pts;
  const r = (t.roles[by] ??= []);
  if (!r.includes(role)) r.push(role);
}

/** Turn this step's events into team-job progress (called from step(), like the journal). */
export function teamRecord(s: GameState, events: SimEvent[], from = 0) {
  const t = s.team;
  if (!t || t.done) return;
  const live = teamLive(s);
  for (let i = from; i < events.length; i++) {
    const e = events[i];
    if (e.k === 'cells' && t.parcels.includes(e.fieldId)) {
      const job = s.jobs.find(j => j.fieldId === e.fieldId);
      if (!job) continue;
      const v = s.vehicles.find(x => x.id === job.tractor);
      const who = v?.drive?.by ?? job.by;
      const finale = job.kind === t.finale;
      const role: Role = job.kind === 'harvest' ? 'combine' : job.kind === 'sow' ? 'seeder' : 'plough';
      credit(t, who, e.cells.length * 0.1, role, !finale);
      if (finale && live && !t.live.includes(who)) t.live.push(who);
    } else if (e.k === 'delivered' && t.kind === 'contract' && e.drop === 'mill') {
      // the contract counts deliveries made while the team is online together
      if (!live) continue;
      t.got = Math.min(t.target, t.got + e.litres);
      credit(t, e.by, e.litres / 10, 'trailer', false);
      if (!t.live.includes(e.by)) t.live.push(e.by);
    } else if (e.k === 'harvested' && t.parcels.includes(e.fieldId)) {
      // the grain from the team fields goes to the farm's silo as usual (already stored)
    }
  }
  check(s);
}

/** Finished? Pay everyone, put up the trophy. */
function check(s: GameState) {
  const t = s.team!;
  if (t.done) return;
  const fieldsDone = t.parcels.length > 0 && t.parcels.every(id => {
    const f = s.fields.find(x => x.id === id)!;
    return t.finale === 'harvest' ? f.state === 'STUBBLE' : t.finale === 'sow' ? f.state === 'SOWN' : false;
  });
  const done = t.kind === 'contract' ? t.got >= t.target : fieldsDone;
  if (!done) return;
  t.done = true;
  const team = t.live.length;
  const mult = 1 + 0.1 * Math.max(0, team - 2);
  const storeBonus = Math.round(t.stored * 0.2);
  const pay = Math.round((t.reward * mult + storeBonus) / 10) * 10;
  t.paid = pay;
  s.money += pay;
  book(s, 'team', pay);
  addXp(s, Math.round(pay / 50));
  const who = Object.keys(t.share).sort((a, b) => (t.share[b] ?? 0) - (t.share[a] ?? 0));
  (s.trophies ??= []).push({ week: t.week, kind: t.kind, name: TEAM_NAME[t.kind].name, farmers: who, day: s.clock.day });
  log(s, who[0] ?? s.owner, 'team', { kind: t.kind, done: true, coins: pay, farmers: who, team });
  emit({ k: 'teamDone', kind: t.kind, coins: pay, farmers: who, team });
}

/** Co-op Gold machines: only for farms with enough team trophies. */
export function goldUnlocked(s: GameState): boolean { return (s.trophies?.length ?? 0) >= GOLD_TROPHIES; }
export function isGoldModel(model: string): boolean { return !!MACHINES[model]?.gold; }
