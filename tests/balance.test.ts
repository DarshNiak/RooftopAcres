// Balance bot (PRD §29.3): a scripted "sensible player" plays a brand-new farm and we check the
// economy against the targets in §9.7, within ±40%. Long, so it is opt-in:
//   npm run test:balance            (BALANCE=1 vitest run tests/balance.test.ts)
// Add BALANCE_HOURS=150 to play on to the agri-empire target too (default: 30 h of play).
//
// How the bot plays — chosen once to be a sensible, slightly cautious player, NOT tuned to pass:
// - It acts only through commands (step(s, [cmd])), so it pays every cost and meets every rule a
//   player does. It never sends hello / newDay / catchUp (real-world time), so a run is repeatable.
// - Clock: one tick is 100 ms of active play; 36 000 ticks = 1 hour. Default speed and crop pace.
// - It looks at the farm every 5 s of play. Each idle field it owns gets its next job: harvest
//   (its own harvester once it has one, else Bill the contractor), else sow the best-paying crop
//   it can sow there (price × yield per growing day, less seed), else cultivate, else plough.
//   Every job is with a hired driver (it never hand-drives, so it pays wages a player could save).
// - It sells all grain as soon as it's in the silo (no waiting for good prices), keeping feed for
//   its animals. It ignores the order board, daily tasks, deliveries and chests (more coins a
//   player would earn), and it never takes a loan.
// - Spending, one purchase per look, always keeping a cash reserve (2 000 or 5% of what the farm
//   is worth, whichever is more — enough for the next few jobs):
//   1. a 4 m cultivator (the cheap first upgrade the guide points to)
//   2. another tractor + cultivator when 2+ fields sit waiting for one (and it has fewer than one
//      tractor per 3 fields); a 6 m seeder when 2+ cultivated fields wait to be sown (one seeder per 4 fields)
//   3. a bigger harvester than the old starter combine, once it has 6 fields
//   4. the cheapest field it doesn't own (land is what earns)
//   5. at 250k a chicken coop with hens (fed and collected daily, eggs sold), at 700k a grain mill on auto.
//
// What-if knobs for trying balance changes without touching the game (no effect unless set):
//   BALANCE_PRICE=1.5  crop sale prices × 1.5      BALANCE_LAND=0.6  field prices × 0.6
//
// "Net worth" = cash − loan + land + machines at resale + house (the bank's farm value plus cash).
import { describe, expect, it } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { planJob } from '../src/sim/jobs';
import { farmValue } from '../src/sim/economy';
import { CROPS, SEEDER_CROPS, type CropId } from '../src/data/crops';
import { MACHINES } from '../src/data/machines';
import { GOODS } from '../src/data/goods';
import type { Command } from '../src/sim/commands';

const ME = 'bot';
const HOUR = 36_000, MIN = 600;
const LOOK = 50;                       // ticks between looks (5 s of play)
const FEED_KEEP = 3000;                // litres of grain kept for the animals once there are some

const owned = (s: GameState, kind: string) => s.vehicles.filter(v => !MACHINES[v.model].npc && MACHINES[v.model].kind === kind);
const ownsTool = (s: GameState, id: string) => s.vehicles.some(v => v.model === id);
export function netWorth(s: GameState): number {
  const v = farmValue(s);
  return s.money - s.loan + v.land + v.machines + v.house;
}
const salesSoFar = (s: GameState) => (s.finance?.days ?? []).reduce((n, d) => n + Math.max(0, d.cats.sales ?? 0), 0);

interface Marks { firstSale?: number; firstSaleCoins?: number; firstBuy?: number; firstBuyWhat?: string;
  harvester?: number; harvesterWorth?: number; worth250k?: number; worth700k?: number; worth10M?: number;
  pen?: number; plant?: number; worstNegDays: number; fields: number[] }

function play(hours: number) {
  const s = createFarm({ farmId: 'balance', name: 'Bot Farm', owner: ME });
  const land = Number(process.env.BALANCE_LAND) || 1;
  if (land !== 1) for (const f of s.fields) f.price = Math.round(f.price * land / 100) * 100;
  const m: Marks = { worstNegDays: 0, fields: [] };
  const t0 = s.tick;
  const now = () => s.tick - t0;
  const act = (c: Command) => { const r = step(s, [c])[0]; drainEvents(); return r; };
  const salesBase = salesSoFar(s);
  let negDays = 0, lastDay = s.clock.day, eggsDay = -1;

  const reserve = () => Math.max(2000, netWorth(s) * 0.05);
  const canSpend = (price: number) => s.money - price >= reserve();
  const buy = (c: Command, what: string): boolean => {
    if (act(c) !== null) return false;
    if (m.firstBuy === undefined) { m.firstBuy = now(); m.firstBuyWhat = what; }
    return true;
  };

  function bestCrop(fieldId: number): CropId | null {
    let best: CropId | null = null, score = -Infinity;
    for (const c of SEEDER_CROPS) {
      if (c === 'grass') continue;
      const d = CROPS[c];
      const p = planJob(s, 'sow', fieldId, c);
      if (!p.ok || p.cost > s.money - 1000) continue;
      const v = (d.yield * d.price) / d.growthDays - d.seedCost * 1000;
      if (v > score) { score = v; best = c; }
    }
    return best;
  }

  function work() {
    for (const f of s.fields) {
      if (!f.owned || s.jobs.some(j => j.fieldId === f.id)) continue;
      if (f.state === 'READY') {
        if (owned(s, 'harvester').length && act({ type: 'startJob', by: ME, kind: 'harvest', fieldId: f.id }) === null) continue;
        act({ type: 'hireContractor', by: ME, fieldId: f.id });
        continue;
      }
      const crop = bestCrop(f.id);
      if (crop && act({ type: 'startJob', by: ME, kind: 'sow', fieldId: f.id, crop }) === null) continue;
      for (const kind of ['cultivate', 'plough'] as const) {
        const p = planJob(s, kind, f.id);
        if (p.ok && p.cost <= s.money - 1000 && act({ type: 'startJob', by: ME, kind, fieldId: f.id }) === null) break;
      }
    }
  }

  function sellGrain() {
    const keep = s.animals?.pens.some(p => p.count) ? FEED_KEEP : 0;
    for (const [g, l] of Object.entries(s.storage) as [string, number][]) {
      const crop = CROPS[g as CropId];
      if (!crop || l < 200) continue;
      const amount = Math.floor(l - (g === 'wheat' || g === 'barley' ? keep : 0));
      if (amount >= 200) act({ type: 'sell', by: ME, good: g as never, litres: amount });
    }
  }

  function spend() {
    const fields = s.fields.filter(f => f.owned).length;
    if (!ownsTool(s, 'c_small')) { if (canSpend(MACHINES.c_small.price)) buy({ type: 'buyMachine', by: ME, model: 'c_small' }, 'Cultivator 4 m'); return; }
    const waiting = s.fields.filter(f => f.owned && !s.jobs.some(j => j.fieldId === f.id) && ['STUBBLE', 'PLOUGHED', 'CULTIVATED'].includes(f.state)).length;
    if (waiting >= 2 && owned(s, 'tractor').length * 3 < fields) {
      const price = MACHINES.t_small.price + MACHINES.c_small.price;
      if (canSpend(price)) { buy({ type: 'buyMachine', by: ME, model: 't_small' }, 'tractor'); buy({ type: 'buyMachine', by: ME, model: 'c_small' }, 'cultivator'); }
      return;                                    // saving for it
    }
    const unsown = s.fields.filter(f => f.owned && !s.jobs.some(j => j.fieldId === f.id) && ['PLOUGHED', 'CULTIVATED'].includes(f.state)).length;
    const seeders = s.vehicles.filter(v => MACHINES[v.model].tool === 'seeder').length;
    if (unsown >= 2 && seeders * 4 < fields) {
      if (canSpend(MACHINES.s_mid.price)) buy({ type: 'buyMachine', by: ME, model: 's_mid' }, 'seeder');
      return;                                    // saving for it
    }
    // every farm starts with the old 3 500 L combine; a bigger one pays once there are 6 fields to cut
    if (!s.vehicles.some(v => v.kind === 'harvester' && v.model !== 'h_starter' && !MACHINES[v.model].npc) && fields >= 6) {
      if (canSpend(MACHINES.h_small.price) && buy({ type: 'buyMachine', by: ME, model: 'h_small' }, 'harvester')) { m.harvester = now(); m.harvesterWorth = netWorth(s); }
      return;                                    // saving for it
    }
    const field = s.fields.filter(f => !f.owned).sort((a, b) => a.price - b.price)[0];
    if (field && canSpend(field.price)) { buy({ type: 'buyField', by: ME, fieldId: field.id }, `field ${field.num}`); return; }
    const worth = netWorth(s);
    if (worth >= 250_000 && !s.animals?.pens.length && canSpend(9000 + 60 * 20)) {
      if (buy({ type: 'buyPen', by: ME, animal: 'chicken' }, 'chicken coop')) { m.pen = now(); act({ type: 'buyAnimals', by: ME, animal: 'chicken', n: 20 }); }
      return;
    }
    if (worth >= 700_000 && !s.production?.plants.length && canSpend(48_000)) {
      if (buy({ type: 'buildPlant', by: ME, plant: 'mill' }, 'grain mill')) { m.plant = now(); act({ type: 'setAuto', by: ME, plant: 'mill', auto: true }); }
    }
  }

  function animals() {
    if (!s.animals?.pens.some(p => p.count) || eggsDay === s.clock.day) return;
    eggsDay = s.clock.day;
    act({ type: 'feedPen', by: ME, animal: 'chicken' });
    act({ type: 'collectPens', by: ME });
    act({ type: 'sellProduct', by: ME, product: 'egg' });
  }

  while (now() < hours * HOUR) {
    step(s); drainEvents();
    if (now() % LOOK) continue;
    work(); sellGrain(); spend(); animals();
    // milestones
    const sales = salesSoFar(s) - salesBase;
    if (m.firstSale === undefined && sales > 0 && !s.trucks.length) { m.firstSale = now(); m.firstSaleCoins = sales; }
    const w = netWorth(s);
    if (m.worth250k === undefined && w >= 250_000) m.worth250k = now();
    if (m.worth700k === undefined && w >= 700_000) m.worth700k = now();
    if (m.worth10M === undefined && w >= 10_000_000) m.worth10M = now();
    if (s.clock.day !== lastDay) {
      lastDay = s.clock.day;
      negDays = s.money < 0 ? negDays + 1 : 0;
      m.worstNegDays = Math.max(m.worstNegDays, negDays);
      if (s.clock.day % 5 === 0) m.fields.push(s.fields.filter(f => f.owned).length);
    }
    if (process.env.BALANCE_TRACE && now() % (HOUR / 2) === 0) {
      const d = s.finance?.days ?? [];
      const tot: Record<string, number> = {};
      for (const x of d) for (const [c, v] of Object.entries(x.cats)) tot[c] = (tot[c] ?? 0) + (v as number);
      console.log(`t=${hrs(now())} day ${s.clock.day} cash ${Math.round(s.money)} worth ${k(netWorth(s))} jobs ${s.jobs.map(j => j.kind + j.fieldId).join(',')} fields ${s.fields.filter(f => f.owned).map(f => f.num + ':' + f.state + ':' + (f.crop ?? '')).join(' ')} store ${JSON.stringify(s.storage)} cats ${JSON.stringify(Object.fromEntries(Object.entries(tot).map(([c, v]) => [c, Math.round(v)])))}`);
    }
  }
  return { s, m, worth: netWorth(s) };
}

const hrs = (t?: number) => t === undefined ? 'never' : t < HOUR ? `${(t / MIN).toFixed(1)} min` : `${(t / HOUR).toFixed(1)} h`;
const k = (n?: number) => n === undefined ? '—' : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : `${Math.round(n / 1000)}k`;

describe.skipIf(!process.env.BALANCE)('balance bot (§29.3)', () => {
  it('a sensible player meets the §9.7 economy targets within ±40%', () => {
    const pk = Number(process.env.BALANCE_PRICE) || 1;
    if (pk !== 1) for (const g of Object.values(GOODS)) if (CROPS[g.id as CropId]) g.base *= pk;
    const hours = Number(process.env.BALANCE_HOURS) || 30;
    const t = performance.now();
    const { s, m, worth } = play(hours);
    // target windows: the §9.7 numbers ±40%
    const rows: [string, string, string, boolean | null][] = [
      ['First harvest sold', '10 min, +2 000 (6–14 min, ≥ 1 200)', `${hrs(m.firstSale)}, +${m.firstSaleCoins ?? 0}`,
        m.firstSale !== undefined && m.firstSale >= 6 * MIN && m.firstSale <= 14 * MIN && (m.firstSaleCoins ?? 0) >= 1200],
      ['First purchase', '25 min (15–35 min)', `${hrs(m.firstBuy)} (${m.firstBuyWhat ?? '—'})`,
        m.firstBuy !== undefined && m.firstBuy >= 15 * MIN && m.firstBuy <= 35 * MIN],
      // the farm owns an old combine from the start (v0.41), so this is shown, not judged
      ['Bigger harvester', 'info (old combine from day 1)', `${hrs(m.harvester)}, ${k(m.harvesterWorth)}`, null],
      ['Worth 250k (livestock stage)', '6–8 h (3.6–11.2 h)', hrs(m.worth250k),
        m.worth250k !== undefined && m.worth250k >= 3.6 * HOUR && m.worth250k <= 11.2 * HOUR],
      ['Worth 700k (production)', '12–18 h (7.2–25.2 h)', hrs(m.worth700k),
        m.worth700k !== undefined && m.worth700k >= 7.2 * HOUR && m.worth700k <= 25.2 * HOUR],
      ['Worth 10M (agri-empire)', '80–150 h (48–210 h)', hours >= 150 ? hrs(m.worth10M) : `not played (${hours} h run)`,
        hours >= 150 ? m.worth10M !== undefined && m.worth10M >= 48 * HOUR && m.worth10M <= 210 * HOUR : null],
      ['Money below 0', 'never more than 3 days running', `worst ${m.worstNegDays} days`, m.worstNegDays <= 3],
    ];
    const pad = (x: string, n: number) => x.padEnd(n);
    console.log(`\nBalance bot: ${hours} h of play in ${((performance.now() - t) / 1000).toFixed(0)} s — day ${s.clock.day}, worth ${k(worth)}, cash ${k(s.money)}, ` +
      `${s.fields.filter(f => f.owned).length} fields, ${s.vehicles.filter(v => !MACHINES[v.model].npc).length} machines; pen ${hrs(m.pen)}, mill ${hrs(m.plant)}`);
    for (const [name, want, got, ok] of rows) console.log(`${ok === null ? '·' : ok ? '✓' : '✗'} ${pad(name, 30)} target ${pad(want, 40)} got ${got}`);
    const failed = rows.filter(r => r[3] === false).map(r => r[0]);
    expect(failed).toEqual([]);
  }, 30 * 60_000);
});
