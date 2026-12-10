// Hand-drive controls (§7.4a / §1a.2). Phone: a round steering wheel you rotate,
// accelerate + brake pedals, and big buttons for hitch, raise/lower and equipment
// on/off. PC: W/S (or ↑/↓) pedals, A/D (or ←/→) steer, Q hitch, E raise/lower,
// R equipment, F exit, C camera.
import type { Command } from '../sim/commands';
import type { GameState, Vehicle } from '../sim/state';
import { MACHINES, OP_VERB } from '../data/machines';
import { CROP_LIST, CROPS, type CropId } from '../data/crops';
import { hitchable, needsPower, toolOf } from '../sim/manual';
import { fmt } from '../render/world';
import { DROP_NAME, dropAt, nearSilo, trailerOf } from '../sim/deliveries';
import { GOODS, GOOD_IDS, type GoodId } from '../data/goods';

export interface DriveActions {
  command(c: Command): Promise<string | null>;
  exit(): void;
  toggleCamera(): void;
  toast(text: string): void;
}

const h = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

/** Full lock is this many degrees of wheel turn either way. */
const LOCK = 160;

export class DriveUI {
  readonly root = h('div', 'drive');
  private wheel = h('div', 'wheel', '<div class="rim"><i></i><b></b></div>');
  private gas = h('button', 'pedal gas', '<span>▲</span>');
  private brake = h('button', 'pedal brake', '<span>▼</span>');
  private bHitch = h('button', 'dbtn', '🔗<small>Hitch</small>') as HTMLButtonElement;
  private bLower = h('button', 'dbtn', '⬇<small>Lower</small>') as HTMLButtonElement;
  private bPower = h('button', 'dbtn', '⚙<small>On</small>') as HTMLButtonElement;
  private bSeed = h('button', 'dbtn seed', '🌱<small>Wheat</small>') as HTMLButtonElement;
  private bLoad = h('button', 'dbtn', '📦<small>Load</small>') as HTMLButtonElement;
  private bDeliver = h('button', 'dbtn', '🤝<small>Deliver</small>') as HTMLButtonElement;
  private speedo = h('div', 'speedo');
  private status = h('div', 'dstatus');
  private hint = h('div', 'dhint');
  private id = -1;
  // controls state
  private wheelDeg = 0;
  private grab: { id: number; a: number } | null = null;
  private gasOn = 0; private brakeOn = 0;
  private keys = new Set<string>();
  private keySteer = 0;
  private sent = { steer: 0, throttle: 0, at: 0 };
  private lastHtml = '';

  constructor(private state: () => GameState, private me: string, private act: DriveActions) {
    const top = h('div', 'dtop');
    const exit = h('button', 'dexit', '🚪 Exit') as HTMLButtonElement;
    exit.addEventListener('click', () => act.exit());
    const cam = h('button', 'icon-btn dcam', '🎥') as HTMLButtonElement;
    cam.setAttribute('aria-label', 'Camera');
    cam.addEventListener('click', () => act.toggleCamera());
    top.append(exit, this.status, cam);
    const tools = h('div', 'dtools');
    tools.append(this.bLoad, this.bDeliver, this.bSeed, this.bPower, this.bLower, this.bHitch);
    const pedals = h('div', 'pedals');
    pedals.append(this.brake, this.gas);
    const keys = h('div', 'dkeys', '<kbd>W</kbd><kbd>S</kbd> drive · brake/reverse<br><kbd>A</kbd><kbd>D</kbd> steer<br><kbd>Q</kbd> hitch · <kbd>E</kbd> raise/lower<br><kbd>R</kbd> equipment on/off · <kbd>T</kbd> seed<br><kbd>L</kbd> load · <kbd>G</kbd> deliver<br><kbd>C</kbd> camera · <kbd>F</kbd> exit');
    this.root.append(top, keys, this.hint, this.speedo, this.wheel, tools, pedals);
    // nothing in the drive layer pans the map
    this.root.addEventListener('pointerdown', e => { if (e.target !== this.root) e.stopPropagation(); });

    // ---- steering wheel: you rotate it around its centre (not drag sideways)
    const wheel = this.wheel;
    const angleAt = (e: PointerEvent) => {
      const r = wheel.getBoundingClientRect();
      return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI;
    };
    wheel.addEventListener('pointerdown', e => {
      wheel.setPointerCapture(e.pointerId);
      this.grab = { id: e.pointerId, a: angleAt(e) };
      wheel.classList.add('held');
    });
    wheel.addEventListener('pointermove', e => {
      if (!this.grab || this.grab.id !== e.pointerId) return;
      const a = angleAt(e);
      let d = a - this.grab.a;
      if (d > 180) d -= 360; else if (d < -180) d += 360;
      this.grab.a = a;
      this.wheelDeg = Math.max(-LOCK, Math.min(LOCK, this.wheelDeg + d));
    });
    const release = (e: PointerEvent) => { if (this.grab?.id === e.pointerId) { this.grab = null; wheel.classList.remove('held'); } };
    wheel.addEventListener('pointerup', release);
    wheel.addEventListener('pointercancel', release);

    // ---- pedals: hold to press; how far up the pedal you press sets how hard
    const pedal = (el: HTMLElement, set: (v: number) => void) => {
      let pid = -1;
      const val = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return Math.max(0.35, Math.min(1, 1.15 - (e.clientY - r.top) / r.height * 0.8)); };
      el.addEventListener('pointerdown', e => { pid = e.pointerId; el.setPointerCapture(e.pointerId); el.classList.add('down'); set(val(e)); });
      el.addEventListener('pointermove', e => { if (e.pointerId === pid) set(val(e)); });
      const up = (e: PointerEvent) => { if (e.pointerId !== pid) return; pid = -1; el.classList.remove('down'); set(0); };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    };
    pedal(this.gas, v => { this.gasOn = v; });
    pedal(this.brake, v => { this.brakeOn = v; });

    this.bHitch.addEventListener('click', () => this.doHitch());
    this.bLower.addEventListener('click', () => this.doLower());
    this.bPower.addEventListener('click', () => this.doPower());
    this.bSeed.addEventListener('click', () => this.doSeed());
    this.bLoad.addEventListener('click', () => this.doLoad());
    this.bDeliver.addEventListener('click', () => { if (this.active) void this.cmd({ type: 'deliver', by: this.me, vehicle: this.id }); });

    window.addEventListener('keydown', this.keydown);
    window.addEventListener('keyup', this.keyup);
    window.addEventListener('blur', () => { this.keys.clear(); this.gasOn = 0; this.brakeOn = 0; });
  }

  get active() { return this.id >= 0; }
  get vehicleId() { return this.id; }

  open(id: number) {
    this.id = id;
    this.wheelDeg = 0; this.keySteer = 0; this.gasOn = 0; this.brakeOn = 0; this.keys.clear();
    this.sent = { steer: 0, throttle: 0, at: 0 };
    this.lastHtml = '';
    this.root.classList.add('open');
    document.body.classList.add('driving');
  }
  close() {
    this.id = -1;
    this.root.classList.remove('open');
    document.body.classList.remove('driving');
  }

  private v(): Vehicle | undefined { return this.state().vehicles.find(v => v.id === this.id); }
  private async cmd(c: Command) { const r = await this.act.command(c); if (r) this.act.toast(r); return r; }
  private doHitch() { if (this.active) void this.cmd({ type: 'hitch', by: this.me, vehicle: this.id }); }
  private doLower() {
    const v = this.v(); if (!v) return;
    const t = toolOf(this.state(), v);
    void this.cmd({ type: 'lowerTool', by: this.me, vehicle: this.id, down: !t?.lowered });
  }
  private doPower() {
    const v = this.v(); if (!v) return;
    const t = toolOf(this.state(), v);
    void this.cmd({ type: 'toolPower', by: this.me, vehicle: this.id, on: !t?.on });
  }
  private doSeed() {
    const v = this.v(); if (!v) return;
    const s = this.state();
    const t = toolOf(s, v);
    const list = CROP_LIST.filter(c => c.id !== 'grass' && c.unlock <= s.progression.level && c.id !== 'potato' && c.id !== 'sugarbeet' && c.id !== 'strawberry');
    const i = list.findIndex(c => c.id === (t?.seed ?? 'wheat'));
    void this.cmd({ type: 'pickSeed', by: this.me, vehicle: this.id, crop: list[(i + 1) % list.length].id as CropId });
  }

  /** Load the trailer: the good an order wants (if we have it), else whatever we have most of. */
  private loadGood(): GoodId | undefined {
    const s = this.state();
    const want = (s.orders ?? []).map(o => o.good).find(g => (s.storage[g] ?? 0) > 0);
    if (want) return want;
    let best: GoodId | undefined, n = 0;
    for (const g of GOOD_IDS) if ((s.storage[g] ?? 0) > n) { n = s.storage[g]!; best = g; }
    return best;
  }
  private doLoad() {
    const g = this.loadGood();
    if (!g) { this.act.toast('The silo is empty — harvest something first 🌾'); return; }
    void this.cmd({ type: 'loadTrailer', by: this.me, vehicle: this.id, good: g });
  }

  private keydown = (e: KeyboardEvent) => {
    if (!this.active || (e.target as HTMLElement)?.closest?.('input, textarea')) return;
    const k = e.key.toLowerCase();
    if (e.repeat) { if ('wasd'.includes(k) || k.startsWith('arrow')) e.preventDefault(); return; }
    if (k === 'q') this.doHitch();
    else if (k === 'e') this.doLower();
    else if (k === 'r') this.doPower();
    else if (k === 't') this.doSeed();
    else if (k === 'l') this.doLoad();
    else if (k === 'g') void this.cmd({ type: 'deliver', by: this.me, vehicle: this.id });
    else if (k === 'f') this.act.exit();
    else if (k === 'c') this.act.toggleCamera();
    else this.keys.add(k);
    if (k.startsWith('arrow') || k === ' ') e.preventDefault();
  };
  private keyup = (e: KeyboardEvent) => { this.keys.delete(e.key.toLowerCase()); };

  /** Per frame: smooth controls, send inputs (only when they change), refresh the dash. */
  update(dt: number) {
    if (!this.active) return;
    const s = this.state();
    const v = this.v();
    if (!v || v.drive?.by !== this.me) { this.act.exit(); return; }
    const k = this.keys;
    const left = k.has('a') || k.has('arrowleft'), right = k.has('d') || k.has('arrowright');
    const fwd = k.has('w') || k.has('arrowup'), back = k.has('s') || k.has('arrowdown') || k.has(' ');
    // keyboard steering ramps in and self-centres; the on-screen wheel springs back when let go
    if (left !== right) this.keySteer = Math.max(-1, Math.min(1, this.keySteer + (right ? 1 : -1) * dt * 2.2));
    else this.keySteer += (0 - this.keySteer) * Math.min(1, dt * 6);
    if (!this.grab) this.wheelDeg += (0 - this.wheelDeg) * Math.min(1, dt * 5);
    const steer = Math.max(-1, Math.min(1, this.wheelDeg / LOCK + this.keySteer));
    const shownDeg = steer * LOCK;
    (this.wheel.firstElementChild as HTMLElement).style.transform = `rotate(${shownDeg.toFixed(1)}deg)`;
    const gas = Math.max(this.gasOn, fwd ? 1 : 0), brk = Math.max(this.brakeOn, back ? 1 : 0);
    const throttle = gas > 0 && brk === 0 ? gas : brk > 0 ? -brk : 0;
    this.gas.classList.toggle('down', gas > 0); this.brake.classList.toggle('down', brk > 0);
    const qs = Math.round(steer * 20) * 5, qt = Math.round(throttle * 20) * 5;
    const now = performance.now();
    if ((qs !== this.sent.steer || qt !== this.sent.throttle) && now - this.sent.at > 90) {
      this.sent = { steer: qs, throttle: qt, at: now };
      void this.act.command({ type: 'drive', by: this.me, vehicle: this.id, steer: qs, throttle: qt });
    }
    this.dash(s, v);
  }

  /** Speedometer, job progress, buttons that fit what you're towing, and a hint. */
  private dash(s: GameState, v: Vehicle) {
    const m = MACHINES[v.model];
    const kmh = Math.round(Math.abs(v.speed) * 3.6);
    const t = toolOf(s, v);
    const td = t ? MACHINES[t.model] : undefined;
    const impl = v.implement !== undefined ? s.vehicles.find(x => x.id === v.implement) : undefined;
    const near = !impl && v.kind === 'tractor' ? hitchable(s, v) : undefined;
    const job = s.jobs.find(j => j.tractor === v.id && j.phase === 'manual');
    const f = job ? s.fields.find(f => f.id === job.fieldId) : s.fields.find(f => t && t.pos.x >= f.rect.x && t.pos.x < f.rect.x + f.rect.w && t.pos.y >= f.rect.y && t.pos.y < f.rect.y + f.rect.h);
    const pct = job ? Math.min(100, Math.floor(job.covered / job.total * 100)) : 0;
    const tank = v.tank && (m.tank ?? 0) < 1e8 ? Math.min(100, v.tank.litres / m.tank! * 100) : -1;
    const powered = td && needsPower(td.tool);
    const tr = trailerOf(s, v);
    const load = tr?.tank && tr.tank.litres > 0 && tr.tank.good ? tr.tank : undefined;
    const atDrop = tr ? dropAt(tr.pos.x, tr.pos.y) ?? dropAt(v.pos.x, v.pos.y) : undefined;
    const canLoad = !!tr && nearSilo(v) && !!this.loadGood() && (tr.tank?.litres ?? 0) < (MACHINES[tr.model].capacity ?? 0);
    const order = load ? (s.orders ?? []).find(o => o.good === load.good && load.litres >= o.litres) : undefined;
    // hint: the next useful thing to do
    let hint = '';
    if (v.mode === 'unloading') hint = 'Unloading into the silo… 🌾';
    else if (v.kind === 'tractor' && !impl) hint = near ? `Tap 🔗 to hitch the ${MACHINES[near.model].name}` : 'Back up to an implement to hitch it';
    else if (t && !t.lowered && f) hint = `Lower the ${td!.tool === 'harvester' ? 'header' : td!.tool} ⬇ to start on Field ${f.num}`;
    else if (t && t.lowered && powered && !t.on) hint = `Switch the ${td!.tool === 'harvester' ? 'header' : td!.tool} on ⚙`;
    else if (t && !f && !t.lowered) hint = 'Drive to one of our fields';
    else if (tank >= 100) hint = 'Tank full — drive to the silo by the barn to unload';
    else if (tr && load && atDrop) hint = `Stop and tap 🤝 to deliver to ${DROP_NAME[atDrop]}`;
    else if (tr && load) hint = order ? `${order.who} at ${DROP_NAME[order.drop]} wants this — drive there!` : 'Drive it to the Mill, the Co-op or town to sell';
    else if (tr && canLoad) hint = 'Stop and tap 📦 to load from the silo';
    else if (tr) hint = 'Drive to the silo by the barn to load grain';
    const status = job ? `${OP_VERB[job.kind][0].toUpperCase() + OP_VERB[job.kind].slice(1)} F${f?.num} · ${pct}%`
      : load ? `🛻 ${fmt(load.litres)} L ${GOODS[load.good!].name.toLowerCase()}${tr!.trip ? ` · ${'★'.repeat(tr!.trip.bumps === 0 ? 3 : tr!.trip.bumps <= 2 ? 2 : 1)}` : ''}`
      : `${m.name}${impl ? ' + ' + MACHINES[impl.model].name : ''}`;
    const html = `${status}|${hint}|${kmh}|${tank | 0}|${t?.lowered}|${t?.on}|${!!near}|${!!impl}|${t?.seed}|${pct}|${canLoad}|${!!(load && atDrop)}`;
    if (html === this.lastHtml) return;
    this.lastHtml = html;
    this.status.innerHTML = `<b>${status}</b>${job ? `<span class="bar"><span style="width:${pct}%"></span></span>` : ''}${tank >= 0 ? `<span class="bar tank"><span style="width:${tank}%"></span></span><small>${fmt(v.tank!.litres)} L</small>` : ''}`;
    this.hint.textContent = hint;
    this.hint.classList.toggle('show', !!hint);
    this.speedo.innerHTML = `<b>${kmh}</b><small>km/h${v.speed < -0.1 ? ' · R' : ''}</small>`;
    // buttons
    this.bHitch.style.display = v.kind === 'tractor' ? '' : 'none';
    this.bHitch.innerHTML = impl ? '🔗<small>Unhitch</small>' : '🔗<small>Hitch</small>';
    this.bHitch.classList.toggle('ready', !!near);
    this.bHitch.disabled = !impl && !near;
    this.bLower.style.display = t ? '' : 'none';
    this.bLower.innerHTML = t?.lowered ? '⬆<small>Raise</small>' : '⬇<small>Lower</small>';
    this.bLower.classList.toggle('on', !!t?.lowered);
    this.bPower.style.display = powered ? '' : 'none';
    this.bPower.innerHTML = t?.on ? '⚙<small>On</small>' : '⚙<small>Off</small>';
    this.bPower.classList.toggle('on', !!t?.on);
    this.bSeed.style.display = td?.tool === 'seeder' ? '' : 'none';
    this.bLoad.style.display = canLoad ? '' : 'none';
    this.bLoad.classList.toggle('ready', canLoad);
    this.bDeliver.style.display = load && atDrop ? '' : 'none';
    this.bDeliver.classList.toggle('ready', !!(load && atDrop));
    this.bSeed.innerHTML = `🌱<small>${CROPS[t?.seed ?? 'wheat'].name}</small>`;
  }
}
