// Save migrations (§19.5): ordered list fromVersion → fn. Each data-shape
// change bumps FORMAT_VERSION and adds one step here (with a fixture test).
import { FORMAT_VERSION, addStartingMachines, type GameState } from '../sim/state';
import { initMarket } from '../sim/market';
import { refillOrders } from '../sim/deliveries';
import { MILESTONES, emptyStats } from '../data/milestones';
import { MACHINES } from '../data/machines';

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
};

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
