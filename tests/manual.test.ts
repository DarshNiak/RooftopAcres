import { describe, expect, it } from 'vitest';
import { onRoad } from '../src/data/map';
import { createFarm, type GameState, type PathPt, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { hashState } from '../src/sim/hash';
import { planLanes } from '../src/sim/lanes';
import { drainEvents, type SimEvent } from '../src/sim/events';
import { trailOf } from '../src/sim/vehicles';
import { emptyCabs, HAND_XP, topSpeed } from '../src/sim/manual';
import { breakdown, ensureCells, fertInfo, ripeCrop, uniform } from '../src/sim/cells';
import { workCells } from '../src/sim/fieldwork';
import { fieldOpXp } from '../src/sim/progression';
import { MACHINES, turnRadius } from '../src/data/machines';
import { planJob } from '../src/sim/jobs';
import type { Command } from '../src/sim/commands';
import { milestoneCoins } from '../src/sim/milestones';
/** money without milestone rewards (checked on their own in progression.test) */
const net = (s: GameState) => s.money - milestoneCoins(s);

const ME = 'yumpri';
const farm = () => {
  const s = createFarm({ farmId: 'f', name: 'T', owner: ME });
  Object.assign(s.fields[1], { state: 'STUBBLE', crop: null, growth: 0 });
  return s;
};
const f1 = (s: GameState) => s.fields.find(f => f.num === 1)!;
const rusty = (s: GameState) => s.vehicles.find(v => v.model === 't_rusty')!;
const plough = (s: GameState) => s.vehicles.find(v => v.model === 'p_small')!;

/** Put the tractor right in front of an implement, facing the same way. */
function backUpTo(t: Vehicle, i: Vehicle) {
  const off = trailOf(t.model, i.model);
  t.pos = { x: i.pos.x + i.dir.x * off, y: i.pos.y + i.dir.y * off };
  t.dir = { ...i.dir };
}

/** A simple "player": steers at a look-ahead point on a path with the wheel and pedals. */
function driver(s: GameState, t: Vehicle, path: PathPt[]) {
  let idx = 0;
  const cmds = (): Command[] => {
    while (idx < path.length - 1) {
      const p = path[idx];
      const d = Math.hypot(p.x - t.pos.x, p.y - t.pos.y);
      if (d < 4.5) { idx++; continue; }
      break;
    }
    const p = path[idx];
    const wx = p.x - t.pos.x, wy = p.y - t.pos.y, l = Math.hypot(wx, wy) || 1;
    const cross = t.dir.x * wy / l - t.dir.y * wx / l, dot = t.dir.x * wx / l + t.dir.y * wy / l;
    const err = Math.atan2(cross, dot);
    const steer = Math.max(-100, Math.min(100, err * 260));
    const last = idx === path.length - 1;
    const raised = (s.vehicles.find(v => v.id === t.implement)?.lowered ?? false) === false;
    const throttle = last && l < 3 ? -100 : Math.abs(err) > 0.9 ? 60 : raised ? 65 : 100; // headland turns with the tool up are taken gently
    const out: Command[] = [{ type: 'drive', by: ME, vehicle: t.id, steer, throttle }];
    const down = (path[idx].low ?? 0) === 1;
    const tool = s.vehicles.find(v => v.id === t.implement);
    // heavy work in the low gear (sim/engine.ts): L with the plough down, back to D with it up
    if (tool && tool.lowered !== down) out.push({ type: 'lowerTool', by: ME, vehicle: t.id, down }, { type: 'gear', by: ME, vehicle: t.id, gear: down ? 'L' : 'D' });
    return out;
  };
  return { cmds, done: () => idx >= path.length - 1 };
}

describe('hand driving (§1a.2)', () => {
  it('driving across grass or soil with the tool up is nearly as quick as the road', () => {
    const s = farm(), t = rusty(s);
    t.pos = { x: 460, y: 500 };
    const road = topSpeed(s, t);
    // somewhere off every road
    let spot = { x: 300, y: 600 };
    for (let x = 100; x < 900; x += 7) if (!onRoad(x, 650, 3) && !onRoad(x, 640, 3)) { spot = { x, y: 645 }; break; }
    t.pos = spot;
    expect(topSpeed(s, t)).toBeLessThan(road); // really off the road
    expect(topSpeed(s, t)).toBeGreaterThan(road * 0.88);
    expect(topSpeed(s, t)).toBeLessThanOrEqual(road);
  });

  it('enter, accelerate with momentum, coast and exit', () => {
    const s = farm(), t = rusty(s);
    expect(step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }])).toEqual([null]);
    expect(t.drive?.by).toBe(ME);
    expect(step(s, [{ type: 'enterDrive', by: 'bob', vehicle: t.id }])[0]).toMatch(/yumpri is driving/);
    t.pos = { x: 460, y: 500 }; t.dir = { x: 0, y: 1 }; // on the main road
    step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: 100 }]);
    for (let i = 0; i < 5; i++) step(s);
    const early = t.speed;
    expect(early).toBeGreaterThan(0.5);
    expect(early).toBeLessThan(MACHINES.t_rusty.roadSpeed!); // weight: no instant top speed
    for (let i = 0; i < 80; i++) step(s); // an old crash box: three gear changes on the way up
    expect(t.speed).toBeCloseTo(MACHINES.t_rusty.roadSpeed!, 1);
    step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: 0 }]);
    step(s);
    expect(t.speed).toBeGreaterThan(5); // momentum: coasts, doesn't stop dead
    step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: -100 }]);
    for (let i = 0; i < 40; i++) step(s);
    expect(t.speed).toBeLessThan(0); // brake, then reverse
    expect(step(s, [{ type: 'exitDrive', by: ME, vehicle: t.id }])).toEqual([null]);
    expect(t.drive).toBeUndefined();
    expect(t.mode).toBe('parked');
    expect(t.lastDriver).toBe(ME);
  });

  it('steers like a car: no turning on the spot, wider at speed', () => {
    const s = farm(), t = rusty(s);
    step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
    t.pos = { x: 460, y: 500 }; t.dir = { x: 0, y: 1 };
    const d0 = { ...t.dir };
    step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 100, throttle: 0 }]);
    for (let i = 0; i < 20; i++) step(s);
    expect(t.dir).toEqual(d0); // standing still: wheels turn, the tractor doesn't
    step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 100, throttle: 40 }]);
    for (let i = 0; i < 30; i++) step(s);
    expect(t.dir.x).toBeLessThan(-0.1); // steering right while heading south turns west (y down)
  });

  it('soft collisions: stops at a building, bump event, never inside', () => {
    const s = farm(), t = rusty(s);
    step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
    drainEvents();
    // drive north straight at the shed (484..508, 652..666)
    t.pos = { x: 496, y: 690 }; t.dir = { x: 0, y: -1 };
    step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: 100 }]);
    let bumps = 0;
    for (let i = 0; i < 150; i++) { step(s); bumps += drainEvents().filter(e => e.k === 'bump').length; }
    expect(bumps).toBeGreaterThan(0);
    expect(t.pos.y).toBeGreaterThan(666);
  });

  it('hitch and unhitch an implement by backing up to it', () => {
    const s = farm(), t = rusty(s), p = plough(s);
    step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
    expect(step(s, [{ type: 'hitch', by: ME, vehicle: t.id }])[0]).toMatch(/Back up/);
    backUpTo(t, p);
    expect(step(s, [{ type: 'hitch', by: ME, vehicle: t.id }])).toEqual([null]);
    expect(t.implement).toBe(p.id);
    expect(p.attachedTo).toBe(t.id);
    expect(step(s, [{ type: 'hitch', by: ME, vehicle: t.id }])).toEqual([null]);
    expect(t.implement).toBeUndefined();
  });

  it('ploughs Field 1 by hand in 2–3 minutes: Perfect, hand-driven XP bonus', () => {
    const s = farm(), t = rusty(s), p = plough(s), f = f1(s);
    step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
    backUpTo(t, p);
    step(s, [{ type: 'hitch', by: ME, vehicle: t.id }]);
    // start at the field corner (the drive there is a road trip)
    const plan = planLanes(f.rect, MACHINES.p_small.width!, trailOf(t.model, p.model), { x: f.rect.x - 6, y: f.rect.y - 6 });
    t.pos = { ...plan.entry }; t.dir = { x: plan.path[0].x - plan.entry.x, y: plan.path[0].y - plan.entry.y };
    const l = Math.hypot(t.dir.x, t.dir.y); t.dir = { x: t.dir.x / l, y: t.dir.y / l };
    step(s);
    drainEvents();
    const money0 = net(s), xp0 = s.progression.xp + 0;
    const d = driver(s, t, plan.path);
    const events: SimEvent[] = [];
    let ticks = 0;
    while (!events.some(e => e.k === 'fieldDone') && ticks < 6000) { step(s, d.cmds()); events.push(...drainEvents()); ticks++; }

    expect(f.state).toBe('PLOUGHED');
    expect(uniform(f, 'PLOUGHED')).toBe(true);
    const secs = ticks / 10;
    expect(secs).toBeGreaterThan(60);
    expect(secs).toBeLessThan(190); // about 3 minutes: Old Rusty's crash box loses a little at each lane start
    const done = events.find(e => e.k === 'fieldDone')!;
    expect(done).toMatchObject({ k: 'fieldDone', hand: true, perfect: true });
    expect(f.perfect).toBe(true);
    const area = f.rect.w * f.rect.h;
    expect(done.k === 'fieldDone' && done.xp).toBe(Math.floor(fieldOpXp(area, true) * HAND_XP));
    expect(s.progression.xp + 0).toBeGreaterThan(xp0);
    // fuel is paid square metre by square metre (a part of a coin may still be owed)
    expect(Math.abs(net(s) - (money0 - area * 0.02))).toBeLessThan(1);
    expect(s.jobs).toHaveLength(0); // hand work is no job: just the field and the machine
  }, 20000);

  it('unhitching mid-field and coming back: the same tractor can hitch its plough again', () => {
    const s = farm(), t = rusty(s), p = plough(s), f = f1(s);
    step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
    backUpTo(t, p);
    step(s, [{ type: 'hitch', by: ME, vehicle: t.id }]);
    const plan = planLanes(f.rect, MACHINES.p_small.width!, trailOf(t.model, p.model), { x: f.rect.x - 6, y: f.rect.y - 6 });
    t.pos = { ...plan.entry }; t.dir = { x: 1, y: 0 };
    const d = driver(s, t, plan.path);
    for (let i = 0; i < 300; i++) step(s, d.cmds());
    expect(breakdown(f).find(b => b.state === 'PLOUGHED')!.share).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: 0 }]);
    expect(step(s, [{ type: 'hitch', by: ME, vehicle: t.id }])).toEqual([null]); // unhitch, still driving
    expect(t.implement).toBeUndefined();
    t.pos = { x: t.pos.x + 30, y: t.pos.y + 20 }; // off somewhere (e.g. towed out of a mud hole)
    step(s);
    backUpTo(t, p);
    expect(step(s, [{ type: 'hitch', by: ME, vehicle: t.id }])[0]).toBe(null);
    expect(t.implement).toBe(p.id);
  }, 20000);

  it('plough part of a field by hand: only that part is ploughed; a hired driver does only the rest, priced for the rest', () => {
    const s = farm(), t = rusty(s), p = plough(s), f = f1(s);
    step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
    backUpTo(t, p);
    step(s, [{ type: 'hitch', by: ME, vehicle: t.id }]);
    const plan = planLanes(f.rect, MACHINES.p_small.width!, trailOf(t.model, p.model), { x: f.rect.x - 6, y: f.rect.y - 6 });
    t.pos = { ...plan.entry }; t.dir = { x: 1, y: 0 };
    const d = driver(s, t, plan.path);
    for (let i = 0; i < 700; i++) step(s, d.cmds());
    const ploughed = breakdown(f).find(b => b.state === 'PLOUGHED')!.share;
    expect(ploughed).toBeGreaterThan(0.15);
    expect(ploughed).toBeLessThan(0.85);
    expect(breakdown(f).find(b => b.state === 'STUBBLE')!.share).toBeCloseTo(1 - ploughed, 5);
    step(s, [{ type: 'exitDrive', by: ME, vehicle: t.id }]);
    expect(p.lowered).toBe(false);
    expect(s.jobs).toHaveLength(0);
    // the cells stay as they are: nothing grows back, nothing is undone
    for (let i = 0; i < 600; i++) step(s);
    expect(breakdown(f).find(b => b.state === 'PLOUGHED')!.share).toBeCloseTo(ploughed, 5);
    // a hired driver: priced for the stubble that's left, skips lanes already done
    const rest = planJob(s, 'plough', f.id);
    expect(rest.ok).toBe(true);
    expect(rest.area).toBeCloseTo(f.rect.w * f.rect.h * (1 - ploughed), 0);
    expect(rest.runCost).toBe(Math.round(rest.area * 0.02));
    const fresh = planLanes(f.rect, MACHINES.p_small.width!, trailOf(t.model, p.model), t.pos, turnRadius(t.model));
    expect(step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: f.id }])).toEqual([null]);
    const hired = s.jobs[0];
    while (hired.phase === 'route' || hired.phase === 'drop' || hired.phase === 'hitch') step(s);
    const lanesLeft = hired.work.filter((q, i) => q.low === 1 && (hired.work[i - 1]?.low ?? 0) === 0).length;
    expect(lanesLeft).toBeLessThan(fresh.lanes);
    for (let i = 0; i < 20000 && s.jobs.length; i++) step(s);
    expect(uniform(f, 'PLOUGHED')).toBe(true);
  }, 30000);

  it('plough half, sow that half: only that half grows, and the combine cuts only what is ripe', () => {
    const s = farm(), f = f1(s);
    ensureCells(f);
    const { cols, rows } = { cols: f.rect.w, rows: f.rect.h };
    const west: number[] = [];
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols / 2; k++) west.push(r * cols + k);
    // the west half ploughed (as if by hand), then a hired driver sows: only the ploughed half takes seed
    workCells(s, f, west, 'plough', { by: ME, pay: true, xp: 0 });
    expect(breakdown(f).map(b => [b.state, b.share])).toEqual([['PLOUGHED', 0.5], ['STUBBLE', 0.5]]);
    const plan = planJob(s, 'sow', f.id, 'wheat');
    expect(plan.area).toBe(f.rect.w * f.rect.h / 2);
    expect(step(s, [{ type: 'startJob', by: ME, kind: 'sow', fieldId: f.id, crop: 'wheat' }])).toEqual([null]);
    for (let i = 0; i < 20000 && s.jobs.length; i++) step(s);
    const sown = breakdown(f);
    expect(sown.find(b => b.state === 'STUBBLE')!.share).toBe(0.5);
    expect(sown.filter(b => b.crop === 'wheat').reduce((a, b) => a + b.share, 0)).toBe(0.5);
    // grow: the wheat half ripens, the stubble half stays stubble
    for (let i = 0; i < 4 * 7200 && !breakdown(f).some(b => b.state === 'READY' && b.share === 0.5); i++) step(s);
    expect(breakdown(f).map(b => [b.state, b.share]).sort()).toEqual([['READY', 0.5], ['STUBBLE', 0.5]]);
    // harvest: only the ripe half is cut, its grain = the cells' grain
    const ripe = ripeCrop(f);
    expect(ripe.crop).toBe('wheat');
    expect(ripe.cells).toBe(f.rect.w * f.rect.h / 2);
    expect(step(s, [{ type: 'hireContractor', by: ME, fieldId: f.id }])).toEqual([null]);
    for (let i = 0; i < 20000 && s.jobs.length; i++) step(s);
    expect(uniform(f, 'STUBBLE')).toBe(true);
    const fee = 0.25;
    expect(Math.abs((s.storage.wheat ?? 0) - ripe.litres * (1 - fee))).toBeLessThan(2);
  }, 30000);

  it('fertiliser on half the field: that half gives 30% more grain, the card numbers add up', () => {
    const s = farm(), f = f1(s);
    ensureCells(f);
    const all = f.cells!.map((_, i) => i), cols = f.rect.w;
    const west = all.filter(i => i % cols < cols / 2), east = all.filter(i => i % cols >= cols / 2);
    workCells(s, f, all, 'plough', { by: ME, pay: false, xp: 0 });
    workCells(s, f, all, 'sow', { by: ME, pay: false, xp: 0, crop: 'wheat' });
    expect(fertInfo(f).share).toBe(0);
    const before = fertInfo(f).missedL;
    expect(before).toBeGreaterThan(0);
    workCells(s, f, west, 'fertilise', { by: ME, pay: false, xp: 0 });
    const fi = fertInfo(f);
    expect(fi.share).toBe(0.5);
    expect(Math.abs(fi.extraL + fi.missedL - before)).toBeLessThan(0.01);
    expect(breakdown(f).map(b => b.fert)).toEqual([0.5]); // one wheat part, half of it fertilised
    for (let i = 0; i < 6 * 7200 && !uniform(f, 'READY'); i++) step(s);
    expect(uniform(f, 'READY')).toBe(true);
    const h = s.vehicles.find(v => v.model === 'h_starter')!;
    const w = workCells(s, f, west, 'harvest', { by: ME, pay: false, xp: 0, harvester: h });
    const e = workCells(s, f, east, 'harvest', { by: ME, pay: false, xp: 0, harvester: h });
    expect(w.litres / e.litres).toBeCloseTo(1.3, 5);
    expect(w.fertL).toBeCloseTo(w.litres - e.litres, 5);
    expect(e.fertL).toBe(0);
  }, 30000);

  it('Stop on a hired job keeps what it did; the next driver is priced for the rest', () => {
    const s = farm(), f = f1(s);
    expect(step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: f.id }])).toEqual([null]);
    const job = s.jobs[0];
    for (let i = 0; i < 20000 && job.covered < job.total * 0.3; i++) step(s);
    step(s, [{ type: 'cancelJob', by: ME, jobId: job.id }]);
    expect(s.jobs).toHaveLength(0);
    const done = breakdown(f).find(b => b.state === 'PLOUGHED')!.share;
    expect(done).toBeGreaterThan(0.2);
    expect(rusty(s).mode).toBe('parked');
    expect(planJob(s, 'plough', f.id).area).toBeCloseTo(f.rect.w * f.rect.h * (1 - done), 0);
  }, 30000);

  it('hand driving is deterministic (same inputs → same state)', () => {
    const run = () => {
      const s = farm(), t = rusty(s);
      step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
      for (let i = 0; i < 400; i++) {
        const c: Command[] = i % 37 === 0 ? [{ type: 'drive', by: ME, vehicle: t.id, steer: ((i * 53) % 200) - 100, throttle: ((i * 29) % 160) - 60 }] : [];
        step(s, c);
      }
      drainEvents();
      return hashState(s);
    };
    expect(run()).toBe(run());
  });
});

describe('opening a saved farm', () => {
  it('a farm saved mid-drive opens with the cab empty and no name left on the machine', () => {
    const s = createFarm({ farmId: 'f', name: 'T', owner: 'darsh' });
    const t = s.vehicles.find(v => v.model === 't_rusty')!;
    expect(step(s, [{ type: 'enterDrive', by: 'darsh', vehicle: t.id }])[0]).toBeNull();
    drainEvents();
    expect(t.user).toBe('darsh');
    // the save is read back and opened
    const o = JSON.parse(JSON.stringify(s)) as GameState;
    emptyCabs(o);
    const v = o.vehicles.find(v => v.id === t.id)!;
    expect(v.drive).toBeUndefined();
    expect(v.user).toBeUndefined();
    expect(v.lastDriver).toBe('darsh');
    // a machine on a hired job keeps the name of who started it
    const busy = JSON.parse(JSON.stringify(s)) as GameState;
    const b = busy.vehicles.find(v => v.id === t.id)!;
    b.drive = undefined;
    busy.jobs.push({ tractor: b.id, implement: -1, phase: 'work' } as never);
    emptyCabs(busy);
    expect(b.user).toBe('darsh');
  });
});

describe('fields patch by patch: saves and copies (v0.44)', () => {
  it('a format-14 save: a hired job\'s covered part turns into cells, a paused hand job is dropped, the driver finishes the rest', async () => {
    const { migrate } = await import('../src/save/migrate');
    const s = farm(), f = f1(s);
    expect(step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: f.id }])).toEqual([null]);
    for (let i = 0; i < 4000 && !(s.jobs[0]?.phase === 'work' && s.jobs[0].covered > s.jobs[0].total * 0.3); i++) step(s, []);
    const job = s.jobs[0];
    expect(job.phase).toBe('work');
    // what an older build saved: no cells, the field still one word, the job's mask = what it covered
    const old: any = JSON.parse(JSON.stringify(s));
    const covered = job.mask.filter(Boolean).length;
    for (const g of old.fields) { delete g.cells; delete g.plants; delete g.rev; }
    Object.assign(old.fields.find((g: any) => g.num === 1), { state: 'STUBBLE', ploughed: false });
    old.jobs.push({ ...JSON.parse(JSON.stringify(job)), id: 999, fieldId: old.fields.find((g: any) => g.num === 3).id, phase: 'manual' });
    old.formatVersion = 14;
    const m = migrate(old), g = f1(m);
    expect(m.jobs.map(j => j.id)).toEqual([job.id]);
    expect(g.cells!.filter(c => (c & 3) === 2)).toHaveLength(covered);
    // the same farm twice gives the same check
    expect(hashState(migrate(JSON.parse(JSON.stringify(old))))).toBe(hashState(m));
    for (let i = 0; i < 20000 && m.jobs.length; i++) step(m, []);
    expect(m.jobs).toHaveLength(0);
    expect(uniform(g, 'PLOUGHED')).toBe(true);
    expect(g.state).toBe('PLOUGHED');
  });

  it('the farm check (hash) tells a patch apart', () => {
    const s = farm(), f = f1(s);
    ensureCells(f);
    const t: GameState = JSON.parse(JSON.stringify(s));
    expect(hashState(t)).toBe(hashState(s));
    f1(t).cells![5] = 2;
    expect(hashState(t)).not.toBe(hashState(s));
  });
});

describe('never frozen in place', () => {
  it('a machine that ends up overlapping another (or a tree) can still drive out — in either direction', () => {
    for (const thr of [100, -100]) {
      const s = farm(), t = rusty(s);
      const other = s.vehicles.find(v => v.id !== t.id && v.attachedTo === undefined && v.id !== t.implement && !MACHINES[v.model].npc)!;
      // parked right on top of the other tractor (a hand-over, a pose from a laggy phone, a tow…)
      t.pos = { x: other.pos.x + other.dir.x * 1.2, y: other.pos.y + other.dir.y * 1.2 }; t.dir = { ...other.dir };
      t.implement = undefined;
      step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
      const from = { ...t.pos };
      for (let i = 0; i < 40; i++) step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: thr }]);
      drainEvents();
      expect(Math.hypot(t.pos.x - from.x, t.pos.y - from.y), `throttle ${thr}`).toBeGreaterThan(2);
    }
  });
});
