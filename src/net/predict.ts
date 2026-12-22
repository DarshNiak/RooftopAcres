// Local driving for a guest in a live session (M8 fix): the machine you drive runs on your own
// phone every 100 ms, from your wheel and pedals, against your copy of the farm — it never waits
// for the host. Each step is sent as a `pose` command; the host puts it into the shared farm, so
// every copy (yours included, a moment later) does the same field work and stays identical.
// Until then, what you see of your own machine is this local copy (view()).
import type { Command } from '../sim/commands';
import type { Field, Gear, GameState, Vehicle } from '../sim/state';
import { lastStruck, moveDriven, needsPower, POSE_DT, TOOL_OP, toolOf } from '../sim/manual';
import { rectCells, workStrip } from '../sim/fields';
import { cellAllows, workCell } from '../sim/cells';
import type { CropId } from '../data/crops';
import { MACHINES, type OpKind } from '../data/machines';
import { inRect } from '../data/map';
import { flingDir, whoBreaks } from '../sim/wreck';
import { engToPose, type Eng } from '../sim/drivetrain';

interface Pt { x: number; y: number; dx: number; dy: number; sp: number }
interface Rec { vid: number; car: Pt; slip: number; steerA: number; imp?: Pt & { id: number } }
const STEP_MS = POSE_DT * 1000;

export class Predictor {
  private rec: Rec | null = null;
  private prev: Rec | null = null;
  private acc = 0;
  private n = 0;
  private input = { steer: 0, throttle: 0 };
  /** the gear you picked, used at once (the shared farm gets it as a command) */
  private gear: Gear | null = null;
  /** our engine (revs, gear, load…): it runs here with the machine; the farm gets it in each pose */
  private eng: Eng | undefined;
  /** tool switches you pressed, shown (and felt) at once until the shared farm agrees */
  private flags = new Map<number, { lowered?: boolean; on?: boolean; until: number }>();
  private cache: { s: GameState; tick: number; n: number; view: GameState } | null = null;
  private stopped = false;
  /** soil we have just worked, shown at once (the shared farm catches up a moment later) */
  /** cells our tool has gone over that the farm hasn't confirmed yet: field id → (cell → when), and the op */
  private paint = new Map<number, { kind: OpKind; crop?: CropId; at: Map<number, number> }>();

  constructor(private me: string, private send: (c: Command) => void, private now: () => number = () => performance.now()) {}

  /** Is one of our machines being driven locally right now? */
  get active(): boolean { return !!this.rec; }
  get alpha(): number { return Math.min(1, this.acc / STEP_MS); }
  setInput(steer: number, throttle: number) { this.input = { steer, throttle }; }
  setGear(g: Gear) { this.gear = g; }
  /** Leaving the cab: stop sending poses until the farm says we are out. */
  stop() { this.stopped = true; this.input = { steer: 0, throttle: 0 }; this.gear = null; }
  /** Our machine just fell apart on this phone: hold it still (no more poses) while the farm confirms it.
   *  If the farm disagrees after all, driving carries on after a moment. */
  private heldUntil = 0;
  /** A crash we drove into, seen here at once (the shared farm confirms it a round trip later): which machines break, and which way their bits fly. */
  onCrash: ((hits: { id: number; nx: number; ny: number }[]) => void) | null = null;

  /** You pressed lower / power: the tool moves now, not after a round trip. */
  flagTool(s: GameState, vehicle: number, f: { lowered?: boolean; on?: boolean }) {
    const v = s.vehicles.find(x => x.id === vehicle);
    const t = v && toolOf(s, v);
    if (t) this.flags.set(t.id, { ...this.flags.get(t.id), ...f, until: this.now() + 4000 });
  }

  /** Per frame: run our machine at 10 Hz on our own clock. */
  /** Current wheel and pedals (to hand them to the sim when we take the farm over). */
  get inputs() { return this.input; }
  update(s: GameState, ms: number) {
    this.acc += ms;
    let k = 0;
    while (this.acc >= STEP_MS && k < 3) { this.acc -= STEP_MS; this.step(s); k++; }
    if (this.acc > STEP_MS) this.acc = STEP_MS; // after a stall carry on, don't sprint
  }

  private lastS: GameState | null = null;
  private step(s: GameState) {
    // a fresh copy of the farm (resync, new host): carry on from where it has our machine
    if (s !== this.lastS) { this.lastS = s; this.rec = this.prev = null; }
    const v = s.vehicles.find(x => x.drive?.by === this.me);
    if (!v) { this.rec = this.prev = null; this.stopped = false; return; }
    if (this.stopped || this.now() < this.heldUntil) return;
    // stuck, or being dragged out on a rope: the farm moves it, so carry on from where the farm has it
    // (else the first pose after the tow would be metres off and refused)
    const held = !!(v.mud?.stuck || v.mud?.towed);
    if (held) this.rec = recOf(v, s.vehicles.find(x => x.id === v.implement), 0, 0);
    if (!this.rec || this.rec.vid !== v.id) { this.rec = recOf(v, s.vehicles.find(x => x.id === v.implement), 0, 0); this.eng = v.drive?.eng && { ...v.drive.eng }; }
    const { car, impl, view } = this.build(s, v);
    this.prev = this.rec;
    const bump = moveDriven(view, car, POSE_DT);
    const struck = lastStruck;
    this.eng = car.drive?.eng;
    this.rec = recOf(car, impl, car.slip ?? 0, car.steerA ?? 0);
    this.paintAhead(view, car);
    // held by the farm: draw it where the farm has it (its own smoothing), not between our steps
    if (held) this.prev = null;
    this.n++;
    const p = [car.pos.x, car.pos.y, car.dir.x, car.dir.y, car.speed, car.slip ?? 0, car.steerA ?? 0, this.input.steer, this.input.throttle, bump];
    p.push(...(impl ? [impl.pos.x, impl.pos.y, impl.dir.x, impl.dir.y] : [0, 0, 0, 0]), struck ?? -1);
    if (this.eng) p.push(...engToPose(this.eng));
    this.send({ type: 'pose', by: this.me, vehicle: v.id, p });
    // the same rule every copy applies to this pose (sim/wreck.ts): show the crash now, not after the round trip
    const other = struck !== null ? view.vehicles.find(x => x.id === struck) : undefined;
    if (other) {
      const hits = whoBreaks(view, car, other, bump);
      if (hits.length) {
        this.onCrash?.(hits.map(x => ({ id: x.id, ...flingDir(x, x === car ? other : car) })));
        if (hits.includes(car)) { this.heldUntil = this.now() + 2500; this.prev = this.rec; }
      }
    }
  }

  /** Mark the cells under our working tool now, the way handWork will once the pose comes back. */
  private paintAhead(view: GameState, car: Vehicle) {
    const now = this.now();
    // forget cells the farm has done by now (or never did: after 3 s they were refused)
    for (const [fid, p] of this.paint) {
      const f = view.fields.find(f => f.id === fid);
      for (const [i, at] of p.at) if (!f?.cells || now - at > 3000 || !cellAllows(f, f.cells[i], p.kind, p.kind === 'sow' ? p.crop : undefined)) p.at.delete(i);
      if (!p.at.size) this.paint.delete(fid);
    }
    const t = toolOf(view, car);
    if (!t?.lowered) return;
    const def = MACHINES[t.model];
    const kind = def.tool ? TOOL_OP[def.tool] : undefined;
    if (!kind || !def.width || (needsPower(def.tool) && !t.on)) return;
    const f = view.fields.find(f => inRect(t.pos.x, t.pos.y, f.rect));
    if (!f?.cells) return; // the farm sets a field up the first time it's worked
    const crop: CropId | undefined = kind === 'sow' ? t.seed ?? (def.tool === 'planter' ? 'potato' : 'wheat') : undefined;
    let p = this.paint.get(f.id);
    if (!p || p.kind !== kind || p.crop !== crop) { p = { kind, crop, at: new Map() }; this.paint.set(f.id, p); }
    const strip = workStrip(t, def, car.speed, POSE_DT);
    for (const i of rectCells(f, strip.c, t.dir, def.width * 1.1, strip.depth)) if (!p.at.has(i) && cellAllows(f, f.cells[i], kind, crop)) p.at.set(i, now);
  }

  /** A field with the cells we have worked ahead of the farm done already (a copy: the farm's own is untouched). */
  private painted(s: GameState, f: Field): Field {
    const p = this.paint.get(f.id);
    if (!p || !f.cells) return f;
    const g: Field = { ...f, cells: f.cells.slice(), plants: (f.plants ?? []).map(x => (x ? { ...x } : null)) };
    let n = 0;
    for (const i of p.at.keys()) if (workCell(s, g, i, p.kind, p.crop) >= 0) n++;
    // a look of its own for the renderer (between the farm's versions)
    g.rev = (f.rev ?? 0) + n / 1e6;
    return g;
  }

  /** Our machine (and what it pulls) where we have driven it, in a copy of the farm's machine list. */
  private build(s: GameState, v: Vehicle) {
    const r = this.rec!;
    const car: Vehicle = { ...v, pos: { x: r.car.x, y: r.car.y }, dir: { x: r.car.dx, y: r.car.dy }, speed: r.car.sp, slip: r.slip, steerA: r.steerA,
      drive: { ...v.drive!, steer: this.input.steer, throttle: this.input.throttle, gear: this.gear ?? v.drive!.gear, eng: this.eng } };
    const src = s.vehicles.find(x => x.id === v.implement);
    const impl: Vehicle | undefined = src && { ...src, ...(r.imp?.id === src.id ? { pos: { x: r.imp.x, y: r.imp.y }, dir: { x: r.imp.dx, y: r.imp.dy }, speed: r.car.sp } : {}) };
    for (const m of [car, impl]) {
      const f = m && this.flags.get(m.id);
      if (!m || !f) continue;
      const src = m === car ? v : s.vehicles.find(x => x.id === m.id)!;
      if (this.now() > f.until || ((f.lowered === undefined || src.lowered === f.lowered) && (f.on === undefined || !!src.on === f.on))) { this.flags.delete(m.id); continue; }
      if (f.lowered !== undefined) m.lowered = f.lowered;
      if (f.on !== undefined) m.on = f.on;
    }
    const fields = this.paint.size ? s.fields.map(f => this.painted(s, f)) : s.fields;
    const view: GameState = { ...s, fields, vehicles: s.vehicles.map(x => x.id === car.id ? car : impl && x.id === impl.id ? impl : x) };
    return { car, impl, view };
  }

  /** The farm as you see it: the shared state with your machine where you are driving it. */
  view(s: GameState): GameState {
    if (!this.rec) return s;
    const c = this.cache;
    if (c && c.s === s && c.tick === s.tick && c.n === this.n) return c.view;
    const v = s.vehicles.find(x => x.id === this.rec!.vid);
    if (!v || v.drive?.by !== this.me) return s;
    const view = this.build(s, v).view;
    this.cache = { s, tick: s.tick, n: this.n, view };
    return view;
  }

  /** For drawing: our machines between their last two local steps. */
  local(id: number): { p: Pt; a: number } | null {
    const r = this.rec, p = this.prev;
    if (!r || !p) return null;
    if (id === r.vid) return { p: p.car, a: this.alpha };
    if (r.imp && id === r.imp.id) return { p: p.imp?.id === id ? p.imp : r.imp, a: this.alpha };
    return null;
  }
}

function recOf(v: Vehicle, impl: Vehicle | undefined, slip: number, steerA: number): Rec {
  return {
    vid: v.id, car: { x: v.pos.x, y: v.pos.y, dx: v.dir.x, dy: v.dir.y, sp: v.speed }, slip: slip || v.slip || 0, steerA: steerA || v.steerA || 0,
    imp: impl ? { id: impl.id, x: impl.pos.x, y: impl.pos.y, dx: impl.dir.x, dy: impl.dir.y, sp: v.speed } : undefined,
  };
}
