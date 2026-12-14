import { describe, expect, it } from 'vitest';
import { onRoad } from '../src/data/map';
import { createFarm, type GameState, type PathPt, type Vehicle } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { hashState } from '../src/sim/hash';
import { planLanes } from '../src/sim/lanes';
import { drainEvents, type SimEvent } from '../src/sim/events';
import { trailOf } from '../src/sim/vehicles';
import { emptyCabs, HAND_XP, topSpeed } from '../src/sim/manual';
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
    for (let i = 0; i < 60; i++) step(s);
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
    while (f.state === 'STUBBLE' && ticks < 6000) { step(s, d.cmds()); events.push(...drainEvents()); ticks++; }

    expect(f.state).toBe('PLOUGHED');
    const secs = ticks / 10;
    expect(secs).toBeGreaterThan(60);
    expect(secs).toBeLessThan(180);
    const done = events.find(e => e.k === 'fieldDone')!;
    expect(done).toMatchObject({ k: 'fieldDone', hand: true, perfect: true });
    expect(f.perfect).toBe(true);
    const area = f.rect.w * f.rect.h;
    expect(done.k === 'fieldDone' && done.xp).toBe(Math.floor(fieldOpXp(area, true) * HAND_XP));
    expect(s.progression.xp + 0).toBeGreaterThan(xp0);
    expect(net(s)).toBe(money0 - Math.round(area * 0.02));
    expect(s.jobs).toHaveLength(0);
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
    expect(s.jobs[0].phase).toBe('manual');
    for (let i = 0; i < 30; i++) step(s, [{ type: 'drive', by: ME, vehicle: t.id, steer: 0, throttle: 0 }]);
    expect(step(s, [{ type: 'hitch', by: ME, vehicle: t.id }])).toEqual([null]); // unhitch, still driving
    expect(t.implement).toBeUndefined();
    t.pos = { x: t.pos.x + 30, y: t.pos.y + 20 }; // off somewhere (e.g. towed out of a mud hole)
    step(s);
    backUpTo(t, p);
    expect(step(s, [{ type: 'hitch', by: ME, vehicle: t.id }])[0]).toBe(null);
    expect(t.implement).toBe(p.id);
  }, 20000);

  it('leaving the cab mid-field pauses the job; a hired driver can carry it on', () => {
    const s = farm(), t = rusty(s), p = plough(s), f = f1(s);
    step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
    backUpTo(t, p);
    step(s, [{ type: 'hitch', by: ME, vehicle: t.id }]);
    const plan = planLanes(f.rect, MACHINES.p_small.width!, trailOf(t.model, p.model), { x: f.rect.x - 6, y: f.rect.y - 6 });
    t.pos = { ...plan.entry }; t.dir = { x: 1, y: 0 };
    const d = driver(s, t, plan.path);
    for (let i = 0; i < 300; i++) step(s, d.cmds());
    const job = s.jobs[0];
    expect(job.phase).toBe('manual');
    const covered = job.covered;
    expect(covered).toBeGreaterThan(0);
    step(s, [{ type: 'exitDrive', by: ME, vehicle: t.id }]);
    expect(p.lowered).toBe(false);
    const money = s.money;
    expect(step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: f.id }])).toEqual([null]);
    expect(s.jobs).toHaveLength(1);
    expect(s.jobs[0].covered).toBe(covered); // progress kept
    expect(money - s.money).toBe(s.jobs[0].cost); // fuel already paid by hand: only the driver's wage
  }, 20000);

  it('Stop while ploughing by hand keeps the work; a hired driver then finishes only what is left', () => {
    const s = farm(), t = rusty(s), p = plough(s), f = f1(s);
    step(s, [{ type: 'enterDrive', by: ME, vehicle: t.id }]);
    backUpTo(t, p);
    step(s, [{ type: 'hitch', by: ME, vehicle: t.id }]);
    const plan = planLanes(f.rect, MACHINES.p_small.width!, trailOf(t.model, p.model), { x: f.rect.x - 6, y: f.rect.y - 6 });
    t.pos = { ...plan.entry }; t.dir = { x: 1, y: 0 };
    const d = driver(s, t, plan.path);
    for (let i = 0; i < 700; i++) step(s, d.cmds());
    const job = s.jobs[0], covered = job.covered;
    expect(covered / job.total).toBeGreaterThan(0.15);
    // Stop from the field card while still in the cab: the tool lifts, nothing is undone
    expect(step(s, [{ type: 'cancelJob', by: ME, jobId: job.id }])).toEqual([null]);
    expect(p.lowered).toBe(false);
    expect(s.jobs[0].covered).toBe(covered);
    step(s, [{ type: 'exitDrive', by: ME, vehicle: t.id }]);
    // and stopping the paused job again doesn't throw it away either
    step(s, [{ type: 'cancelJob', by: ME, jobId: job.id }]);
    expect(s.jobs[0].covered).toBe(covered);
    // auto-drive the rest: priced for the remaining part, skips lanes already done
    const rest = planJob(s, 'plough', f.id);
    expect(rest.resume).toBe(true);
    expect(rest.runCost).toBe(0);
    const fresh = planLanes(f.rect, MACHINES.p_small.width!, trailOf(t.model, p.model), t.pos, turnRadius(t.model));
    const money = s.money;
    expect(step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: f.id }])).toEqual([null]);
    expect(money - s.money).toBe(rest.wage);
    const hired = s.jobs[0];
    let ticks = 0;
    while (hired.phase === 'route' || hired.phase === 'drop' || hired.phase === 'hitch') { step(s); ticks++; }
    const lanesLeft = hired.work.filter((q, i) => q.low === 1 && (hired.work[i - 1]?.low ?? 0) === 0).length;
    expect(lanesLeft).toBeLessThan(fresh.lanes);
    for (let i = 0; i < 20000 && s.jobs.length; i++) step(s);
    expect(f.state).toBe('PLOUGHED');
  }, 30000);

  it('Stop on a hired job keeps its progress for later', () => {
    const s = farm(), f = f1(s);
    expect(step(s, [{ type: 'startJob', by: ME, kind: 'plough', fieldId: f.id }])).toEqual([null]);
    const job = s.jobs[0];
    for (let i = 0; i < 20000 && job.covered < job.total * 0.3; i++) step(s);
    const covered = job.covered;
    step(s, [{ type: 'cancelJob', by: ME, jobId: job.id }]);
    expect(s.jobs).toHaveLength(1);
    expect(s.jobs[0].phase).toBe('manual');
    expect(s.jobs[0].covered).toBe(covered);
    expect(rusty(s).mode).toBe('parked');
    expect(planJob(s, 'plough', f.id).resume).toBe(true);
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
    // …but a hand job left half done (paused) doesn't: an old save with the name stuck on it is cleaned up
    const half = JSON.parse(JSON.stringify(s)) as GameState;
    const h = half.vehicles.find(v => v.id === t.id)!;
    h.drive = undefined;
    half.jobs.push({ tractor: h.id, implement: -1, phase: 'manual' } as never);
    emptyCabs(half);
    expect(h.user).toBeUndefined();
  });
});
