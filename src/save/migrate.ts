// Save migrations (§19.5): ordered list fromVersion → fn. Each data-shape
// change bumps FORMAT_VERSION and adds one step here (with a fixture test).
import { FORMAT_VERSION, addStartingMachines, type GameState } from '../sim/state';
import { initMarket } from '../sim/market';
import { refillOrders } from '../sim/deliveries';
import { MILESTONES, emptyStats } from '../data/milestones';
import { MACHINES, newTank } from '../data/machines';
import { freeSpot } from '../sim/economy';
import { ensureCells, summarize, workCell } from '../sim/cells';
import type { Field, Job } from '../sim/state';

const STEPS: Record<number, (s: any) => void> = {
  // v1 (M0 + careers) → v2 (M1/M2): vehicles & jobs, per-field flags already present
  1: s => {
    s.vehicles = [];
    s.jobs = [];
    addStartingMachines(s as GameState);
  },
  // v2 (M2) → v3 (M3): storage, market prices, freight trucks
  2: s => {
    s.storage = {};
    s.capacity = { silo: 40000, root: 0 };
    s.market = { trend: {}, history: {} };
    s.trucks = [];
    initMarket(s as GameState);
  },
  // v3 (M4.5) → v4 (M5): hand driving fields are all optional; nobody is in a cab after loading
  3: s => {
    for (const v of s.vehicles) delete v.drive;
    s.finance = { days: [], life: { in: 0, out: 0 } };
    s.daily = {};
    s.orders = [];
    refillOrders(s as GameState);
  },
  // v4 (M5) → v5 (M5.9, §1b): no level locks; goals, farm stats and milestones as history
  4: s => {
    for (const f of s.fields) delete f.unlockLevel;
    s.goals = {};
    // rebuild what we can see of the farm's past, so old careers don't replay "firsts"
    const st = emptyStats();
    st.harvests = s.fields.filter((f: any) => f.owned && f.harvest).length;
    st.soldL = s.finance?.life?.in > 0 && st.harvests ? 1 : 0;
    st.machinesBought = s.vehicles.filter((v: any) => v.boughtBy && !MACHINES[v.model]?.npc).length;
    st.fieldsBought = Math.max(0, s.fields.filter((f: any) => f.owned).length - 2);
    s.stats = st;
    s.milestones = MILESTONES.filter(m => m.done(s as GameState, st)).map(m => ({ id: m.id, day: s.clock.day, by: s.owner }));
  },
  // v5 → v6 (M5 fix): coverage cells 2 m → 1 m. Jobs in progress keep their painted area:
  // every old cell becomes the 2 × 2 new cells it covered.
  5: s => {
    for (const j of s.jobs) {
      const f = s.fields.find((f: any) => f.id === j.fieldId);
      if (!f || !Array.isArray(j.mask)) continue;
      const oc = Math.round(f.rect.w / 2), cols = Math.round(f.rect.w), rows = Math.round(f.rect.h);
      const mask: number[] = new Array(cols * rows).fill(0);
      let covered = 0;
      for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
        if (j.mask[(r >> 1) * oc + (k >> 1)]) { mask[r * cols + k] = 1; covered++; }
      }
      j.mask = mask; j.covered = covered; j.total = cols * rows;
      if (typeof j.swept === 'number') j.swept *= 4;
    }
  },
  // v6 → v7 (M7): presence — the journal starts empty; nothing older is invented
  6: s => {
    s.presence = { seq: 0, wall: 0, log: [], tracks: [], seen: {}, played: {}, keepsakes: {}, notes: [], gifts: [], flowers: {} };
  },
  // v7 → v8 (M8): live sessions and team jobs — nobody online yet, no trophies
  7: s => {
    s.online = []; s.netKeys = {}; s.trophies = [];
  },
  // v8 → v9 (M9): animals are optional — a farm without pens has no `animals`
  8: () => {},
  // v9 → v10 (M10): production plants are optional too
  9: () => {},
  // v10 → v11 (M11): hired hands are optional too
  10: () => {},
  // v11 → v12 (M12): strawberries join the market — start a price history for them
  // v12 → v13 (M12): the Farm Book starts empty and fills at the next check
  12: () => {},
  11: s => {
    s.market.trend.strawberry ??= 1;
    s.market.history.strawberry ??= Array.from({ length: 24 }, () => 3200);
  },
  // v13 → v14: grain volume — seed / fertiliser hoppers start full, and every farm owns a combine
  14: cellsStep,
  13: s => {
    for (const v of s.vehicles) if (!v.tank && MACHINES[v.model]?.hopper) v.tank = newTank(v.model);
    if (!s.vehicles.some((v: any) => v.kind === 'harvester' && !MACHINES[v.model]?.npc)) {
      const p = freeSpot(s as GameState, 7);
      s.vehicles.push({
        id: s.nextId++, model: 'h_starter', kind: 'harvester', pos: { ...p }, dir: { x: 1, y: 0 }, speed: 0, mode: 'parked', path: [], pathIdx: 0,
        lowered: false, parkedTick: s.tick, dirt: 0, boughtDay: s.clock.day, tank: { litres: 0 },
      });
    }
  },
};

/** v14 → v15: fields are worked patch by patch (sim/cells.ts). Our fields get their cells from their
 *  state; what a job had already covered takes that job's result; hand jobs (no longer a thing) end. */
function cellsStep(s: any) {
  const RESULT: Record<string, string> = { plough: 'PLOUGHED', cultivate: 'CULTIVATED', harvest: 'STUBBLE' };
  for (const f of s.fields as Field[]) {
    if (!f.owned && !(s.jobs ?? []).some((j: Job) => j.fieldId === f.id)) continue;
    ensureCells(f);
    const job = (s.jobs ?? []).find((j: Job) => j.fieldId === f.id) as Job | undefined;
    if (!job || job.covered <= 0 || job.mask.length !== f.cells!.length) continue;
    // the covered part already looks done (and a harvest's grain is already in the tank): make it so
    const covered: number[] = [];
    for (let i = 0; i < job.mask.length; i++) if (job.mask[i]) covered.push(i);
    const cells = f.cells!;
    if (job.kind === 'sow') { for (const i of covered) workCell(s, f, i, 'sow', job.crop ?? 'wheat', job.startedBy); }
    else if (job.kind === 'fertilise') { for (const i of covered) workCell(s, f, i, 'fertilise', undefined); }
    else if (RESULT[job.kind]) {
      for (const i of covered) {
        const c = cells[i], p = (c >> 4) - 1;
        if (p >= 0 && f.plants?.[p]) f.plants[p]!.n--;
        cells[i] = job.kind === 'plough' ? 2 | 8 : job.kind === 'cultivate' ? 1 : 0;
      }
    }
    summarize(f);
  }
  // hand jobs left paused: their work is in the cells now; hired jobs carry on, skipping what's done
  s.jobs = (s.jobs ?? []).filter((j: Job) => j.phase !== 'manual');
}

export function migrate(state: any): GameState {
  let v = state.formatVersion ?? 1;
  while (v < FORMAT_VERSION) {
    const fn = STEPS[v];
    if (!fn) throw new Error(`No migration from save version ${v}`);
    fn(state);
    v++;
    state.formatVersion = v;
  }
  return state as GameState;
}
