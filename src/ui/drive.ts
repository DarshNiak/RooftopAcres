// Hand-drive controls (§7.4a / §1a.2, restyled in M5.1A). Phone: a steering wheel you
// rotate, gas and brake pedals, round buttons for hitch, raise/lower, equipment on/off,
// seed, load and deliver, cruise control, and an eye button that hides the farm HUD.
// PC: W/S (or ↑/↓) pedals, A/D (or ←/→) steer, X cruise, Q hitch, E raise/lower,
// R equipment, T seed, L load, G deliver, C camera, H hide the on-screen controls, F exit.
import { hudHidden, onHudHidden, setHudHidden } from './hudhide';
import { DriveLayout } from './drivelayout';
import type { Command } from '../sim/commands';
import type { GameState, Gear, Vehicle } from '../sim/state';
import { GEARS, heavyTool } from '../sim/engine';
import { gearLabel, specOf } from '../sim/drivetrain';
import { FERT_PRICE, MACHINES, OP_VERB, pivotOffset, turnRadius } from '../data/machines';
import { pipeTarget } from '../sim/grain';
import { TOW_FEE, towable, towStrongEnough } from '../sim/mud';
import { CROP_LIST, CROPS, PLANTER_CROPS, SEEDER_CROPS, type CropId } from '../data/crops';
import { hitchable, needsPower, TOOL_OP, toolOf, toolWorking, topSpeed } from '../sim/manual';
import { doneShare } from '../sim/fieldwork';
import { fmt } from '../render/world';
import { DROP_NAME, dropAt, nearSilo, trailerOf } from '../sim/deliveries';
import { GOODS, GOOD_IDS, type GoodId } from '../data/goods';
import { cruiseStep, newCruise, quantise, toggleCruise, type CruiseState } from './cruise';
import { straightLine } from './autosteer';

/** one tool button on the headset's table edge */
export interface XRDriveButton { key: string; icon: string; label: string; on: boolean; ready: boolean; off: boolean; press(): void }
/** the cab as the headset shows it */
export interface XRDriveView {
  name: string; kmh: number; gear: Gear; gearShown: string; reverse: boolean; cruise: number | null; straight: boolean; holding: boolean;
  status: string; hint: string; buttons: XRDriveButton[];
  setGear(g: Gear): void; toggleCruise(): void; toggleLine(): void; exit(): void;
}

export interface DriveActions {
  command(c: Command): Promise<string | null>;
  exit(): void;
  toggleCamera(): void;
  toast(text: string): void;
}

import { applySettings, settings } from '../audio/core';
import { bump } from './haptics';
export const h = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

/** Wheel turn options, lock to lock (a real tractor is about 720°); the setting lives in ⚙️ Sound & settings. */
export const STEER_LOCKS = [90, 180, 360, 720];
/** Full lock is this many degrees of wheel turn either way (half of the lock-to-lock setting). */
const lockDeg = () => (STEER_LOCKS.includes(settings.steerLock) ? settings.steerLock : 360) / 2;
/** The gauge reads 0…GAUGE km/h over a 240° sweep (the pickup's reads to 120). */
const GAUGE = 40, GAUGE_ROAD = 120;
const gaugeOf = (model: string) => (MACHINES[model]?.kind === 'pickup' ? GAUGE_ROAD : GAUGE);

// line icons (24 × 24, drawn with currentColor)
const svg = (d: string, extra = '') => `<svg viewBox="0 0 24 24" class="ico" aria-hidden="true" ${extra}>${d}</svg>`;
export const ICON = {
  hitch: svg('<path d="M9 15l6-6"/><path d="M11 6l1-1a4 4 0 0 1 6 6l-1 1"/><path d="M13 18l-1 1a4 4 0 0 1-6-6l1-1"/>'),
  lower: svg('<path d="M12 3v11"/><path d="M7 9.5l5 5 5-5"/><path d="M4 20h16"/>'),
  raise: svg('<path d="M12 20V9"/><path d="M7 13.5l5-5 5 5"/><path d="M4 4h16"/>'),
  power: svg('<path d="M12 3v8"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/>'),
  seed: svg('<path d="M12 21v-8"/><path d="M12 13C12 8 8.5 5.5 4 5.5c0 4.5 3.5 7.5 8 7.5z"/><path d="M12 15c0-4 3-6.5 7.5-6.5 0 3.5-2.5 6.5-7.5 6.5z"/>'),
  load: svg('<path d="M3.5 14h17l-1.5 6h-14z"/><path d="M12 3v8"/><path d="M8 7.5l4 4 4-4"/>'),
  deliver: svg('<path d="M5 21V3.5"/><path d="M5 4h12l-2.5 4 2.5 4H5"/>'),
  exit: svg('<path d="M13.5 4H6v16h7.5"/><path d="M10 12h10"/><path d="M17 9l3 3-3 3"/>'),
  cam: svg('<rect x="3" y="7" width="12.5" height="10" rx="2.2"/><path d="M15.5 11l5-3v8l-5-3"/>'),
  eye: svg('<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: svg('<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M3.5 3.5l17 17"/>'),
  cruise: svg('<path d="M4 16.5a8 8 0 1 1 16 0"/><path d="M12 16.5l4.2-5"/><circle cx="12" cy="16.5" r="1.3"/>'),
  auto: svg('<circle cx="12" cy="7" r="3.2"/><path d="M5.5 20.5c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5"/><path d="M16 4.5l2.5-2"/>'),
  pipe: svg('<path d="M4 20V11h6"/><path d="M10 8l8-4 1.5 3-8 4z"/><path d="M19 9.5v2M17 12v2.5M20.5 13v2"/>'),
  tip: svg('<path d="M3 17h13l3-7H6z"/><circle cx="7" cy="19.5" r="1.5"/><circle cx="14" cy="19.5" r="1.5"/><path d="M19 10l2-4"/><path d="M20 13.5h1.5M20.5 16h1"/>'),
  fill: svg('<path d="M4 4h16l-6 8v7l-4 2v-9z"/>'),
  rope: svg('<path d="M3 15c3-6 6 6 9 0s6 6 9 0"/><circle cx="3" cy="15" r="1.6"/><circle cx="21" cy="15" r="1.6"/>'),
  phone: svg('<path d="M6.5 3.5l3 3-2 2.5a12 12 0 0 0 7.5 7.5l2.5-2 3 3-2.5 3C10 20 4 14 3.5 6z"/>'),
  line: svg('<path d="M8 21L10.5 3M16 21L13.5 3"/><path d="M12 6v2.5M12 11.5v2.5M12 17v2.5"/>'),
  wheel: svg('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.5"/><path d="M3.5 12h6M14.5 12h6M12 14.5v6"/>'),
};

/** Steering wheel: leather rim with grip notches, three spokes, a metal hub with the leaf badge. */
function wheelSvg(): string {
  const notches = Array.from({ length: 28 }, (_, i) => {
    const a = (i / 28) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    return `<line x1="${(100 + c * 76).toFixed(1)}" y1="${(100 + s * 76).toFixed(1)}" x2="${(100 + c * 92).toFixed(1)}" y2="${(100 + s * 92).toFixed(1)}"/>`;
  }).join('');
  const spoke = (deg: number) => `<path transform="rotate(${deg} 100 100)" d="M88 100 L80 176 Q100 182 120 176 L112 100 Z"/>`;
  return `<svg viewBox="0 0 200 200" aria-hidden="true">
    <defs>
      <radialGradient id="ra-rim" cx="50%" cy="35%" r="65%"><stop offset="0" stop-color="#6A615A"/><stop offset=".7" stop-color="#34302C"/><stop offset="1" stop-color="#1E1B18"/></radialGradient>
      <linearGradient id="ra-hub" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F4F6F7"/><stop offset=".55" stop-color="#B9C0C6"/><stop offset="1" stop-color="#7C858C"/></linearGradient>
      <linearGradient id="ra-spoke" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4C4540"/><stop offset="1" stop-color="#2A2622"/></linearGradient>
    </defs>
    <g class="rot">
      <circle cx="100" cy="100" r="84" fill="none" stroke="#151210" stroke-width="27" opacity=".55" transform="translate(0 3)"/>
      <g fill="url(#ra-spoke)" stroke="#1B1815" stroke-width="2">${spoke(0)}${spoke(122)}${spoke(238)}</g>
      <circle cx="100" cy="100" r="84" fill="none" stroke="url(#ra-rim)" stroke-width="22"/>
      <g stroke="rgba(0,0,0,.42)" stroke-width="2.2" stroke-linecap="round">${notches}</g>
      <path d="M38 64 A76 76 0 0 1 162 64" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="4" stroke-linecap="round"/>
      <rect x="93" y="7" width="14" height="18" rx="4" fill="#F2B632" stroke="#8A5A0A" stroke-width="2"/>
      <circle cx="100" cy="100" r="31" fill="url(#ra-hub)" stroke="#2A2622" stroke-width="3"/>
      <circle cx="100" cy="100" r="21" fill="#3E7A2F" stroke="#24461B" stroke-width="2"/>
      <path d="M100 86c-8 6-10 15-4 22 2 2 5 3 8 2 6-8 4-17-4-24z" fill="#9BD77A"/><path d="M99 110c1-7 2-13 4-19" stroke="#24461B" stroke-width="1.6" fill="none"/>
    </g>
  </svg>`;
}

/** Round gauge: ticks every 5 km/h (every 10 on a road vehicle's), a needle, the number in the middle. */
function gaugeSvg(max = GAUGE): string {
  const step = max > 60 ? 10 : 5;
  const tick = (k: number) => {
    const a = (-210 + (k / max) * 240) * Math.PI / 180, big = k % (step * 2) === 0;
    const r0 = big ? 33 : 36, c = Math.cos(a), s = Math.sin(a);
    return `<line x1="${(50 + c * r0).toFixed(1)}" y1="${(50 + s * r0).toFixed(1)}" x2="${(50 + c * 41).toFixed(1)}" y2="${(50 + s * 41).toFixed(1)}" stroke-width="${big ? 2.6 : 1.4}"/>`;
  };
  const ticks = Array.from({ length: max / step + 1 }, (_, i) => tick(i * step)).join('');
  return `<svg viewBox="0 0 100 100" aria-hidden="true">
    <circle cx="50" cy="50" r="47" fill="rgba(24,20,17,.78)" stroke="rgba(255,255,255,.18)" stroke-width="2"/>
    <path d="M${(50 + Math.cos(-210 * Math.PI / 180) * 41).toFixed(1)} ${(50 + Math.sin(-210 * Math.PI / 180) * 41).toFixed(1)} A41 41 0 1 1 ${(50 + Math.cos(30 * Math.PI / 180) * 41).toFixed(1)} ${(50 + Math.sin(30 * Math.PI / 180) * 41).toFixed(1)}" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="6"/>
    <path class="arc" d="M${(50 + Math.cos(-210 * Math.PI / 180) * 41).toFixed(1)} ${(50 + Math.sin(-210 * Math.PI / 180) * 41).toFixed(1)} A41 41 0 1 1 ${(50 + Math.cos(30 * Math.PI / 180) * 41).toFixed(1)} ${(50 + Math.sin(30 * Math.PI / 180) * 41).toFixed(1)}" fill="none" stroke="#7CD657" stroke-width="6" stroke-linecap="round" pathLength="240" stroke-dasharray="0 240"/>
    ${revArc('rpmbg', 'rgba(255,255,255,.1)')}${revArc('rpm', '#CFE3F2')}
    <g stroke="#FFF4DE" stroke-linecap="round">${ticks}</g>
    <g class="needle"><path d="M50 50 L50 15" stroke="#F06B5A" stroke-width="3" stroke-linecap="round"/></g>
    <circle cx="50" cy="50" r="5" fill="#F06B5A" stroke="#2A2622" stroke-width="1.5"/>
  </svg><i class="gr"></i><b>0</b><small>km/h</small><em></em>`;
}
/** The rev counter: a thin inner arc, as long as the revs are high, coloured by how hard the engine works. */
function revArc(cls: string, stroke: string): string {
  const p = (deg: number) => `${(50 + Math.cos(deg * Math.PI / 180) * 28).toFixed(1)} ${(50 + Math.sin(deg * Math.PI / 180) * 28).toFixed(1)}`;
  return `<path class="${cls}" d="M${p(-210)} A28 28 0 1 1 ${p(30)}" fill="none" stroke="${stroke}" stroke-width="3.5" stroke-linecap="round" pathLength="240"${cls === 'rpm' ? ' stroke-dasharray="0 240"' : ''}/>`;
}
/** Rev-counter colour by load: cool when cruising, warm working hard, red when it lugs. */
function loadColour(load: number, lug: number): string {
  if (lug > 0.5) return '#F0584A';
  return load > 0.85 ? '#F2A33A' : load > 0.55 ? '#F2D36B' : '#CFE3F2';
}

/** Big round game button: icon + label. */
export const gbtn = (cls: string, icon: string, label: string) => h('button', `gbtn ${cls}`, `<span class="face">${icon}</span><small>${label}</small>`) as HTMLButtonElement;

type HideMode = 'none' | 'controls';

const GEAR_NAME: Record<Gear, string> = { D: 'drive', N: 'neutral', R: 'reverse', L: 'low' };
const GEAR_TOAST: Record<Gear, string> = { D: 'Drive ⏩ — the road gears', N: 'Neutral — the gas only revs the engine', R: 'Reverse ⏪', L: 'Low range 🐢 — the field gears: strong pull for ploughing' };
/** …in the pickup: D is two-wheel drive on the high range (2H), L is four-wheel drive on the low range (4L). */
const PICKUP_TOAST: Partial<Record<Gear, string>> = { D: 'Drive ⏩ — 2H: rear-wheel drive, six automatic gears', L: '4L 🐢 — four-wheel drive, low range: soft ground, mud, a full tub (40 km/h at most)' };

export class DriveUI {
  readonly root = h('div', 'drive');
  private wheel = h('div', 'wheel', wheelSvg());
  private gas = h('button', 'pedal gas', '<i class="led"></i><span>GAS</span>');
  private brake = h('button', 'pedal brake', '<i class="led"></i><span>BRAKE</span>');
  private bCruise = gbtn('cruise small', ICON.cruise, 'Cruise');
  /** straight-line assist on/off (also in ⚙️ settings); lit while it holds a row */
  private bLine = gbtn('cruise small line', ICON.line, 'Straight');
  private holding = false;
  /** the row the assist holds (world x/y, edge to edge), for the guide line on the field */
  row: { a: { x: number; y: number }; b: { x: number; y: number } } | null = null;
  /** gearbox: D drive, N neutral (the gas only revs), R the gas reverses, L low (slow and strong, for the plough); the brake only brakes */
  private bGear = h('div', 'gearbox', GEARS.map(g => `<button type="button" data-g="${g}"><b>${g}</b><small>${GEAR_NAME[g]}</small></button>`).join(''));
  private gear: Gear = 'D';
  private bHitch = gbtn('', ICON.hitch, 'Hitch');
  private bLower = gbtn('', ICON.lower, 'Lower');
  private bPower = gbtn('', ICON.power, 'On');
  private bSeed = gbtn('seed', ICON.seed, 'Wheat');
  private bAuto = gbtn('auto', ICON.auto, 'Auto');
  private bLoad = gbtn('', ICON.load, 'Load');
  private bDeliver = gbtn('', ICON.deliver, 'Deliver');
  private bPipe = gbtn('', ICON.pipe, 'Unload');
  private bTip = gbtn('', ICON.tip, 'Tip');
  private bFill = gbtn('', ICON.fill, 'Fill');
  private bTow = gbtn('', ICON.rope, 'Tow');
  private bCall = gbtn('', ICON.phone, 'Neighbour');
  private bHide = h('button', 'gbtn top dhide', `<span class="face">${ICON.eye}</span>`) as HTMLButtonElement;
  private bLayout = h('button', 'gbtn top dlay', `<span class="face">✥</span><small>Layout</small>`) as HTMLButtonElement;
  /** the player's own placement and size of the wheel, pedals and buttons (✥ in the cab, or ⚙️ settings) */
  readonly layout: DriveLayout;
  private preview = false;
  private speedo = h('div', 'speedo', gaugeSvg());
  private status = h('div', 'dstatus');
  private hint = h('div', 'dhint');
  private mini = h('div', 'dmini', '<kbd>H</kbd> show controls · <kbd>X</kbd> cruise');
  private id = -1;
  // controls state
  private wheelDeg = 0;
  private grab: { id: number; a: number } | null = null;
  /** the wheel is at full lock (a haptic knock fired; re-armed once turned back a little) */
  private atLock = false;
  private gasOn = 0; private brakeOn = 0;
  /** the headset's controllers (render/xr.ts): left stick steers, the triggers are the pedals */
  readonly pad = { steer: 0, gas: 0, brake: 0 };
  private keys = new Set<string>();
  private keySteer = 0;
  private vHeld = false;
  private sent = { steer: 0, throttle: 0, at: 0 };
  /** cruise control: target speed (m/s) or null; while you hold the gas it lets you drive, then holds the new speed */
  private cc: CruiseState = newCruise();
  private get cruise() { return this.cc.target; }
  private hide: HideMode = 'none';
  // what the dash last showed (DOM writes only on change)
  private lastHtml = ''; private lastKmh = -1; private lastCruise = ''; private lastEng = ''; private lugHintAt = -1e9;
  /** what the speedometer reads to (km/h): built for the machine you're in */
  private gaugeMax = GAUGE;
  private wheelShown = '';
  private get wheelRot() { return this.wheel.querySelector('.rot')!; }

  constructor(private state: () => GameState, private me: string, private act: DriveActions) {
    const top = h('div', 'dtop');
    const exit = h('button', 'gbtn top dexit', `<span class="face">${ICON.exit}</span><small>Exit</small>`) as HTMLButtonElement;
    exit.setAttribute('aria-label', 'Exit');
    exit.addEventListener('click', () => act.exit());
    const cam = h('button', 'gbtn top dcam', `<span class="face">${ICON.cam}</span>`) as HTMLButtonElement;
    cam.setAttribute('aria-label', 'Camera');
    cam.addEventListener('click', () => act.toggleCamera());
    this.bHide.setAttribute('aria-label', 'Hide controls');
    this.bHide.addEventListener('click', () => this.toggleHide());
    this.bLayout.setAttribute('aria-label', 'Arrange controls');
    this.bLayout.addEventListener('click', () => this.arrange());
    top.append(exit, this.bLayout, this.status, this.bHide, cam);
    const tools = h('div', 'dtools');
    tools.append(this.bAuto, this.bTow, this.bCall, this.bPipe, this.bTip, this.bFill, this.bLoad, this.bDeliver, this.bSeed, this.bPower, this.bLower, this.bHitch);
    const pedals = h('div', 'pedals');
    pedals.append(this.bGear, this.bCruise, this.bLine, this.brake, this.gas);
    const keys = h('div', 'dkeys', '<kbd>W</kbd><kbd>S</kbd> drive · brake/reverse<br><kbd>A</kbd><kbd>D</kbd> steer · <kbd>X</kbd> cruise · <kbd>Z</kbd> straight line<br><kbd>Q</kbd> hitch · <kbd>E</kbd> raise/lower<br><kbd>R</kbd> equipment on/off · <kbd>T</kbd> seed<br><kbd>L</kbd> load · <kbd>G</kbd> deliver · <kbd>U</kbd> unload / tip / fill<br><kbd>V</kbd> D/R · <kbd>1</kbd>–<kbd>4</kbd> D N R L · <kbd>C</kbd> camera · <kbd>H</kbd> hide controls · <kbd>F</kbd> exit');
    this.root.append(top, keys, this.mini, this.hint, this.speedo, this.wheel, tools, pedals);
    this.layout = new DriveLayout(this.root, [
      { key: 'wheel', el: this.wheel, name: '🎡 Steering wheel' },
      { key: 'gas', el: this.gas, name: '🟩 Gas pedal' },
      { key: 'brake', el: this.brake, name: '🟥 Brake pedal' },
      { key: 'gear', el: this.bGear, name: '⚙️ Gearbox' },
      { key: 'cruise', el: this.bCruise, name: '⏩ Cruise' },
      { key: 'line', el: this.bLine, name: '📏 Straight line' },
      { key: 'tools', el: tools, name: '🧰 Tool buttons' },
      { key: 'speedo', el: this.speedo, name: '⏱️ Speedometer' },
    ], t => act.toast(t));
    try { if (localStorage.getItem('ra.driveHide') === 'controls') this.hide = 'controls'; } catch { /* private mode */ }
    onHudHidden(() => { if (this.active) this.applyHide(); });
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
      const LOCK = lockDeg();
      this.wheelDeg = Math.max(-LOCK, Math.min(LOCK, this.wheelDeg + d));
      // the end stop: a firm knock under your thumb when the wheel reaches full lock either way
      const off = LOCK - Math.abs(this.wheelDeg);
      if (off <= 0.5 && !this.atLock) { this.atLock = true; bump(true); }
      else if (off > 10) this.atLock = false;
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
    this.bPipe.addEventListener('click', () => this.doPipe());
    this.bTow.addEventListener('click', () => { const v = this.v(); if (v && this.active) void this.cmd({ type: 'tow', by: this.me, vehicle: this.id, on: !v.tow }); });
    this.bCall.addEventListener('click', () => {
      if (!this.active) return;
      if (!this.bCall.dataset.sure) { this.bCall.dataset.sure = '1'; this.label(this.bCall, `Sure? ${fmt(TOW_FEE)}`); setTimeout(() => { delete this.bCall.dataset.sure; this.lastHtml = ''; }, 4000); return; }
      delete this.bCall.dataset.sure;
      void this.cmd({ type: 'callTow', by: this.me, vehicle: this.id });
    });
    this.bTip.addEventListener('click', () => { if (this.active) void this.cmd({ type: 'tipTrailer', by: this.me, vehicle: this.id }); });
    this.bFill.addEventListener('click', () => { if (this.active) void this.cmd({ type: 'refill', by: this.me, vehicle: this.id }); });
    this.bDeliver.addEventListener('click', () => { if (this.active) void this.cmd({ type: 'deliver', by: this.me, vehicle: this.id }); });
    this.bAuto.addEventListener('click', async () => {
      if (!this.active) return;
      const r = await this.cmd({ type: 'autoDrive', by: this.me, vehicle: this.id });
      if (!r) this.act.toast('🧑‍🌾 A hired driver takes it from here');
    });
    this.bCruise.addEventListener('click', () => this.toggleCruise());
    this.bLine.addEventListener('click', () => this.toggleLine());
    this.bGear.querySelectorAll<HTMLButtonElement>('[data-g]').forEach(b => b.addEventListener('click', () => this.setGear(b.dataset.g as Gear)));

    window.addEventListener('keydown', this.keydown);
    window.addEventListener('keyup', this.keyup);
    window.addEventListener('blur', () => { this.keys.clear(); this.gasOn = 0; this.brakeOn = 0; });
  }

  get active() { return this.id >= 0; }
  get vehicleId() { return this.id; }

  open(id: number) {
    this.id = id;
    this.wheelDeg = 0; this.keySteer = 0; this.gasOn = 0; this.brakeOn = 0; this.keys.clear();
    this.pad.steer = this.pad.gas = this.pad.brake = 0;
    this.sent = { steer: 0, throttle: 0, at: 0 };
    this.cc = newCruise();
    this.gear = 'D'; this.paintGear();
    this.lastHtml = ''; this.lastKmh = -1; this.lastCruise = ''; this.lastEng = '';
    const gm = gaugeOf(this.v()?.model ?? '');
    if (gm !== this.gaugeMax) { this.gaugeMax = gm; this.speedo.innerHTML = gaugeSvg(gm); }
    if (this.preview) this.layout.stop();
    this.root.classList.add('open');
    document.body.classList.add('driving');
    this.applyHide();
    this.layout.apply();
    // once: point out the ✥ Layout button
    try {
      if (!localStorage.getItem('ra.layoutHint') && document.body.classList.contains('touch')) {
        localStorage.setItem('ra.layoutHint', '1');
        setTimeout(() => { if (this.active) this.act.toast('✥ New: tap Layout (top left) to move and resize these controls'); }, 2500);
      }
    } catch { /* private mode */ }
  }
  close() {
    this.layout.stop();
    this.id = -1;
    this.root.classList.remove('open');
    this.closePicker();
    document.body.classList.remove('driving', 'drive-noctl');
  }

  /** Arrange the controls. In the cab it works on the real controls; outside one, a stand-in cab shows them to arrange. */
  arrange() {
    if (this.layout.editing) return;
    this.keys.clear(); this.gasOn = 0; this.brakeOn = 0; this.grab = null;
    document.body.classList.remove('drive-noctl');
    if (!this.active) {
      this.preview = true;
      this.root.classList.add('open', 'preview');
      document.body.classList.add('driving');
      this.status.innerHTML = '<b>Arranging the controls</b>';
    }
    this.layout.start(() => {
      if (this.preview) {
        this.preview = false;
        this.root.classList.remove('preview');
        if (!this.active) { this.root.classList.remove('open'); document.body.classList.remove('driving'); }
      }
      if (this.active) this.applyHide();
      this.act.toast(this.layout.custom ? '✥ Controls saved on this device' : '✥ Controls in their usual places');
    });
  }
  /** Phone: hide the farm HUD for a clear view (the same eye as the farm view's). Laptop: hide the on-screen wheel, pedals and buttons (keys still work). */
  private toggleHide() {
    if (document.body.classList.contains('touch')) { setHudHidden(!hudHidden()); return; }
    this.hide = this.hide === 'controls' ? 'none' : 'controls';
    try { localStorage.setItem('ra.driveHide', this.hide); } catch { /* private mode */ }
    this.applyHide();
  }
  private applyHide() {
    const touch = document.body.classList.contains('touch');
    document.body.classList.toggle('drive-noctl', !touch && this.hide === 'controls');
    const on = touch ? hudHidden() : this.hide === 'controls';
    this.bHide.querySelector('.face')!.innerHTML = on ? ICON.eyeOff : ICON.eye;
    this.bHide.classList.toggle('on', on);
  }
  /** V: flip between D and R (as the old lever did). */
  private shift() { this.setGear(this.gear === 'R' ? 'D' : 'R'); }
  /** Change gear. Cruise holds only in D and L, so it switches off in N and R (and between gears). */
  private setGear(g: Gear) {
    if (!this.active || g === this.gear) return;
    this.gear = g;
    this.cc = newCruise();
    this.paintGear();
    void this.act.command({ type: 'gear', by: this.me, vehicle: this.id, gear: g });
    const pk = MACHINES[this.v()?.model ?? '']?.kind === 'pickup';
    this.act.toast((pk && PICKUP_TOAST[g]) || GEAR_TOAST[g]);
  }
  private paintGear() {
    this.bGear.querySelectorAll<HTMLElement>('[data-g]').forEach(b => b.classList.toggle('on', b.dataset.g === this.gear));
    this.bGear.dataset.gear = this.gear;
    this.lastCruise = '';
  }

  private toggleCruise() {
    const v = this.v(); if (!v) return;
    if (this.gear === 'R' || this.gear === 'N') { this.act.toast(this.gear === 'R' ? 'No cruise in reverse' : 'No cruise in neutral'); return; }
    this.cc = toggleCruise(this.cc, v.speed, topSpeed(this.state(), v));
    this.act.toast(this.cc.target === null ? 'Cruise off' : `Cruise on · ${Math.round(this.cc.target * 3.6)} km/h — steer and enjoy 🌾`);
  }

  private v(): Vehicle | undefined { return this.state().vehicles.find(v => v.id === this.id); }
  private async cmd(c: Command) { const r = await this.act.command(c); if (r) this.act.toast(r); return r; }
  private doHitch() { if (this.active) void this.cmd({ type: 'hitch', by: this.me, vehicle: this.id }); }
  private doLower() {
    const v = this.v(); if (!v) return;
    const t = toolOf(this.state(), v);
    const down = !t?.lowered;
    void this.cmd({ type: 'lowerTool', by: this.me, vehicle: this.id, down }).then(r => {
      // a plough or cultivator needs the low gear: say so before the engine finds out
      const v2 = this.v();
      if (!r && down && v2 && heavyTool(this.state(), v2) && this.gear === 'D') this.act.toast('🐢 Heavy work — L (low range) pulls best; in D the engine may lug');
    });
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
    const planter = !!t && MACHINES[t.model].tool === 'planter';
    const list = CROP_LIST.filter(c => c.id !== 'grass' && (planter ? PLANTER_CROPS : SEEDER_CROPS).includes(c.id));
    const i = Math.max(0, list.findIndex(c => c.id === (t?.seed ?? (planter ? 'potato' : 'wheat'))));
    void this.cmd({ type: 'pickSeed', by: this.me, vehicle: this.id, crop: list[(i + 1) % list.length].id as CropId });
  }

  /** What the trailer could take from the silo: what's already in it, else every good we have (most first). */
  private loadGoods(): GoodId[] {
    const s = this.state(), v = this.v();
    const tr = v && trailerOf(s, v);
    const inIt = tr?.tank?.litres ? tr.tank.good : undefined;
    if (inIt) return (s.storage[inIt] ?? 0) > 0 ? [inIt] : [];
    return GOOD_IDS.filter(g => (s.storage[g] ?? 0) >= 1).sort((a, b) => s.storage[b]! - s.storage[a]!);
  }
  private loadGood(): GoodId | undefined { return this.loadGoods()[0]; }
  /** The "which grain?" picker shown above the Load button when the silo holds more than one. */
  private picker = h('div', 'loadpick');
  /** Swing the combine's pipe out (or fold it back). */
  private doPipe() {
    const v = this.v(); if (!v || !this.active) return;
    void this.cmd({ type: 'pipe', by: this.me, vehicle: this.id, on: !v.pipe });
  }
  private doLoad() {
    const goods = this.loadGoods();
    if (!goods.length) { this.act.toast('The silo is empty — harvest something first 🌾'); return; }
    if (goods.length === 1) { this.load(goods[0]); return; }
    if (this.picker.isConnected) { this.closePicker(); return; }
    const s = this.state();
    const want = new Set((s.orders ?? []).map(o => o.good));
    this.picker.innerHTML = `<p>Which to load?</p>${goods.map(g => `<button type="button" data-g="${g}"><span class="dot" style="background:${GOODS[g].colour}"></span><b>${GOODS[g].name}</b><small>${fmt(s.storage[g] ?? 0)} L${want.has(g) ? ' · 📋 order' : ''}</small></button>`).join('')}<button type="button" class="cancel">Cancel</button>`;
    this.picker.querySelectorAll<HTMLButtonElement>('[data-g]').forEach(b => b.addEventListener('click', () => { this.closePicker(); this.load(b.dataset.g as GoodId); }));
    this.picker.querySelector('.cancel')!.addEventListener('click', () => this.closePicker());
    this.root.append(this.picker);
  }
  private closePicker() { this.picker.remove(); }
  private load(g: GoodId) { void this.cmd({ type: 'loadTrailer', by: this.me, vehicle: this.id, good: g }); }

  private keydown = (e: KeyboardEvent) => {
    if (this.layout.editing) { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); this.layout.stop(); } return; }
    if (!this.active || (e.target as HTMLElement)?.closest?.('input, textarea')) return;
    const k = e.key.toLowerCase();
    if (e.repeat) { if ('wasd'.includes(k) || k.startsWith('arrow')) e.preventDefault(); return; }
    if (k === 'q') this.doHitch();
    else if (k === 'e') this.doLower();
    else if (k === 'r') this.doPower();
    else if (k === 't') this.doSeed();
    else if (k === 'l') this.doLoad();
    else if (k === 'g') void this.cmd({ type: 'deliver', by: this.me, vehicle: this.id });
    else if (k === 'u') (this.bPipe.style.display !== 'none' ? this.bPipe : this.bTip.style.display !== 'none' ? this.bTip : this.bFill).click();
    else if (k === 'f') this.act.exit();
    else if (k === 'c') this.act.toggleCamera();
    else if (k === 'x') this.toggleCruise();
    else if (k === 'z') this.toggleLine();
    else if (k === 'h') this.toggleHide();
    else if (k >= '1' && k <= '4') this.setGear(GEARS[+k - 1]);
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
    if (k.has('v') && !this.vHeld) { this.vHeld = true; this.shift(); } else if (!k.has('v')) this.vHeld = false;
    const left = k.has('a') || k.has('arrowleft'), right = k.has('d') || k.has('arrowright');
    const fwd = k.has('w') || k.has('arrowup'), back = k.has('s') || k.has('arrowdown') || k.has(' ');
    // keyboard steering ramps in and self-centres; the on-screen wheel springs back when let go
    if (left !== right) this.keySteer = Math.max(-1, Math.min(1, this.keySteer + (right ? 1 : -1) * dt * 2.2));
    else this.keySteer += (0 - this.keySteer) * Math.min(1, dt * 6);
    if (!this.grab) this.wheelDeg += (0 - this.wheelDeg) * Math.min(1, dt * 5);
    const LOCK = lockDeg();
    const hand = Math.max(-1, Math.min(1, this.wheelDeg / LOCK + this.keySteer + this.pad.steer));
    // straight-line assist (autosteer.ts): on a field with the tool working and the wheel let go, hold the row
    const as = this.assist(s, v, hand);
    const steer = as ?? hand;
    const shownDeg = (steer * LOCK).toFixed(1);
    if (shownDeg !== this.wheelShown) { this.wheelShown = shownDeg; this.wheelRot.setAttribute('transform', `rotate(${shownDeg} 100 100)`); }
    // the gear decides where the gas goes; the on-screen brake only brakes, while S / space keep their "brake, then reverse"
    const gasIn = Math.max(this.gasOn, this.pad.gas, fwd ? 1 : 0), reverse = this.gear === 'R';
    const kbBack = back ? 1 : 0, padBrake = Math.max(this.brakeOn, this.pad.brake);
    const gas = reverse ? 0 : gasIn, brk = Math.max(padBrake, kbBack);
    const stopCmd = v.speed > 0.3 ? -padBrake : v.speed < -0.3 ? padBrake : 0;
    const manual = brk > 0 ? (kbBack > 0 ? -kbBack : stopCmd) : reverse && gasIn > 0 ? -gasIn : gas > 0 ? gas : 0;
    // cruise control (cruise.ts): brake cancels; gas drives you faster and the new speed is held when you let go
    const cr = cruiseStep(this.cc, v.speed, topSpeed(s, v), gas, brk, manual);
    this.cc = cr.next;
    if (cr.cancelled) this.act.toast('Cruise off');
    this.gas.classList.toggle('down', gasIn > 0); this.brake.classList.toggle('down', brk > 0);
    // the assist sends whole percent (finer than the hand wheel's steps of 5) so it can hold a row to a few cm
    const qs = as !== null ? Math.round(steer * 100) : quantise(steer), qt = quantise(cr.throttle);
    const now = performance.now();
    if ((qs !== this.sent.steer || qt !== this.sent.throttle) && now - this.sent.at > 90) {
      this.sent = { steer: qs, throttle: qt, at: now };
      void this.act.command({ type: 'drive', by: this.me, vehicle: this.id, steer: qs, throttle: qt });
    }
    this.dash(s, v);
  }

  /** The straight-line assist's steer this frame, or null (steer by hand). */
  private assist(s: GameState, v: Vehicle, hand: number): number | null {
    const was = this.holding;
    this.holding = false; this.row = null;
    if (settings.straight === false || !toolWorking(s, v)) return null;
    const f = s.fields.find(f => f.owned && v.pos.x >= f.rect.x - 3 && v.pos.x <= f.rect.x + f.rect.w + 3 && v.pos.y >= f.rect.y - 3 && v.pos.y <= f.rect.y + f.rect.h + 3);
    const t = toolOf(s, v);
    if (!f || !t) return null;
    const o = straightLine({ pos: v.pos, dir: v.dir, speed: v.speed, pivot: pivotOffset(v.model), turnR: turnRadius(v.model), rect: f.rect,
      width: MACHINES[t.model].width ?? 3, wheel: hand, holding: was });
    this.holding = o.holding; this.row = o.row ?? null;
    return o.steer;
  }

  private toggleLine() {
    settings.straight = settings.straight === false; applySettings();
    this.act.toast(settings.straight ? '📏 Straight-line assist on — let go of the wheel on a row' : 'Straight-line assist off');
  }

  /** Speedometer, job progress, buttons that fit what you're towing, and a hint. */
  private dash(s: GameState, v: Vehicle) {
    const m = MACHINES[v.model];
    const kmh = Math.round(Math.abs(v.speed) * 3.6);
    const t = toolOf(s, v);
    const td = t ? MACHINES[t.model] : undefined;
    const impl = v.implement !== undefined ? s.vehicles.find(x => x.id === v.implement) : undefined;
    const near = !impl && v.kind === 'tractor' ? hitchable(s, v) : undefined;
    const f = s.fields.find(f => t && t.pos.x >= f.rect.x && t.pos.x < f.rect.x + f.rect.w && t.pos.y >= f.rect.y && t.pos.y < f.rect.y + f.rect.h);
    // working a field by hand (v0.44): how much of it is done for what this tool does
    const op = td?.tool ? TOOL_OP[td.tool] : undefined;
    const job = f && f.cells && op && t?.lowered ? { kind: op } : undefined;
    const pct = job && f ? Math.floor(doneShare(f, job.kind) * 100) : 0;
    const tank = v.tank && (m.tank ?? 0) < 1e8 ? Math.min(100, v.tank.litres / m.tank! * 100) : -1;
    const powered = td && needsPower(td.tool);
    const tr = trailerOf(s, v);
    const load = tr?.tank && tr.tank.litres > 0 && tr.tank.good ? tr.tank : undefined;
    const atDrop = tr ? dropAt(tr.pos.x, tr.pos.y) ?? dropAt(v.pos.x, v.pos.y) : undefined;
    const canLoad = !!tr && !tr.loading && nearSilo(v) && !!this.loadGood() && (tr.tank?.litres ?? 0) < (MACHINES[tr.model].capacity ?? 0);
    const order = load ? (s.orders ?? []).find(o => o.good === load.good && load.litres >= o.litres) : undefined;
    // grain volume: the combine's pipe, tipping a trailer into the silo, the seed / fertiliser hopper
    const hasGrain = v.kind === 'harvester' && !m.npc && (v.tank?.litres ?? 0) > 0;
    const pipeTo = hasGrain ? pipeTarget(s, v) : undefined;
    const pouring = !!v.pipe && v.pipe.to !== undefined;
    const tipping = !!tr?.tipping;
    const canTip = !!tr && !!load && !tr.loading && !tipping && (nearSilo(v) || nearSilo(tr)) && GOODS[load.good!].store === 'silo';
    const hop = impl && MACHINES[impl.model].hopper ? impl : undefined;
    const hopCap = hop ? MACHINES[hop.model].hopper! : 0, hopL = hop ? (hop.tank?.litres ?? hopCap) : 0;
    const fert = hop && MACHINES[hop.model].tool === 'spreader';
    const canFill = !!hop && hopL < hopCap - 0.5 && (nearSilo(v) || nearSilo(hop));
    // mud (sim/mud.ts): stuck for good till towed; or a stuck machine close enough to tie a rope to
    const stuck = !!v.mud?.stuck;
    const towTo = !stuck && !v.tow && (v.kind === 'tractor' || v.kind === 'harvester') ? towable(s, v) : undefined;
    const towT = v.tow ? s.vehicles.find(x => x.id === v.tow!.to) : undefined;
    const towOk = towT ? towStrongEnough(s, v, towT) : false;
    // hint: the next useful thing to do
    let hint = '';
    if (stuck) hint = 'Stuck in the mud! 🪢 Bring another tractor and tow it out — or call a neighbour';
    else if (towT && towT.mud) hint = !towOk ? `Too heavy for the ${m.name} — try Low gear, a bigger tractor, unhitching its trailer, or a friend at its wheel` : towT.mud.stuck ? 'Drive gently away — the rope lifts it out of the mud' : 'Towing it out of the mud… 🪢';
    else if (towTo) hint = `Tap Tow to tie a rope to the stuck ${MACHINES[towTo.model].name}`;
    else if (pouring) hint = v.pipe!.to ? 'Unloading into the trailer… 🌾' : 'Unloading into the silo… 🌾';
    else if (v.pipe && hasGrain) hint = 'Pipe out — pull up beside a trailer or drive to the silo';
    else if (tipping) hint = 'Tipping into the silo… 🌾';
    else if (hop && hopL <= 0) hint = `Out of ${fert ? 'fertiliser' : 'seed'} — drive to the silo in the yard and tap Fill`;
    else if (canFill && !t?.lowered) hint = `Tap Fill to top up the ${fert ? 'fertiliser' : 'seed'}${fert ? ` (${FERT_PRICE} coins a litre)` : ''}`;
    else if (v.kind === 'tractor' && !impl) hint = near ? `Tap 🔗 to hitch the ${MACHINES[near.model].name}` : 'Back up to a tool to hitch it — or 🔗 Hitch from the tractor card';
    else if (t && !t.lowered && f) hint = `Lower the ${td!.tool === 'harvester' ? 'header' : td!.tool} ⬇ to start on Field ${f.num}`;
    else if (t && t.lowered && powered && !t.on) hint = `Switch the ${td!.tool === 'harvester' ? 'header' : td!.tool} on ⚙`;
    else if (t && !f && !t.lowered) hint = 'Drive to one of our fields';
    else if (tank >= 100) hint = pipeTo ? 'Tank full — tap Unload' : 'Tank full — pull up beside a trailer or drive to the silo, then tap Unload';
    else if (pipeTo && (!t?.lowered || !f)) hint = `Tap Unload to pour into the ${pipeTo === 'silo' ? 'silo' : 'trailer'}`;
    else if (tr && load && canTip && !atDrop) hint = 'Tap Tip to put it in the silo — or drive to the Mill, the Co-op or town to sell';
    else if (tr && load && atDrop) hint = `Stop and tap 🤝 to deliver to ${DROP_NAME[atDrop]}`;
    else if (tr && load) hint = order ? `${order.who} at ${DROP_NAME[order.drop]} wants this — drive there!` : 'Drive it to the Mill, the Co-op or town to sell';
    else if (tr && canLoad) hint = 'Stop and tap 📦 to load from the silo';
    else if (tr) hint = 'Drive to the silo by the barn to load grain';
    const status = job ? `${OP_VERB[job.kind][0].toUpperCase() + OP_VERB[job.kind].slice(1)} F${f?.num} · ${pct}%`
      : load ? `🛻 ${fmt(load.litres)} L ${GOODS[load.good!].name.toLowerCase()}${tr!.trip ? ` · ${'★'.repeat(tr!.trip.bumps === 0 ? 3 : tr!.trip.bumps <= 2 ? 2 : 1)}` : ''}`
      : `${m.name}${impl ? ' + ' + MACHINES[impl.model].name : ''}`;
    this.gauge(v, kmh);
    // too heavy for the road range (a full trailer on soft ground): the engine lugs and the rig won't get going — say why
    // (a plough or cultivator in D has its own warning when the strain builds)
    const en = v.drive?.eng;
    if (en && en.range === 'D' && en.lug > 0.6 && !heavyTool(this.state(), v) && performance.now() - this.lugHintAt > 20000) {
      this.lugHintAt = performance.now();
      this.act.toast(v.kind === 'pickup' ? '🛞 The rear wheels can’t get a grip — shift to L (4L: four-wheel drive, low range)'
        : '🐢 Too heavy to get going in D — shift to L (low range): it pulls far harder');
    }
    // fill bars: the combine's grain tank, the trailer's load (and its weight), the hopper
    const bars: string[] = [];
    const bar = (cls: string, l: number, cap: number, label: string) =>
      bars.push(`<span class="fill ${cls}"><span class="bar"><span style="width:${Math.min(100, Math.max(0, l / cap * 100)).toFixed(1)}%"></span></span><small>${label}</small></span>`);
    if (tank >= 0) bar('tank', v.tank!.litres, m.tank!, `🌾 ${fmt(v.tank!.litres)} / ${fmt(m.tank!)} L`);
    if (tr) {
      const cap = MACHINES[tr.model].capacity ?? 1, l = tr.tank?.litres ?? 0;
      bar('tank', l, cap, `🛻 ${fmt(l)} / ${fmt(cap)} L${l > 0 ? ` · +${(l * 0.75 / 1000).toFixed(1)} t` : ''}`);
    }
    if (hop) bar(fert ? 'fert' : 'seed', hopL, hopCap, `${fert ? '🧪' : '🌱'} ${fmt(Math.round(hopL))} / ${fmt(hopCap)} L ${fert ? 'fertiliser' : 'seed'}`);
    const html = `${status}|${hint}|${bars.join('')}|${t?.lowered}|${t?.on}|${!!near}|${!!impl}|${t?.seed}|${pct}|${canLoad}|${!!(load && atDrop)}|${!!f}|${!!pipeTo}|${!!v.pipe}|${canTip}|${canFill}|${stuck}|${!!towTo}|${!!v.tow}|${towOk}`;
    if (html === this.lastHtml) return;
    this.lastHtml = html;
    this.status.innerHTML = `<b>${status}</b>${job ? `<span class="bar"><span style="width:${pct}%"></span></span>` : ''}${bars.join('')}`;
    this.hint.textContent = hint;
    this.hint.classList.toggle('show', !!hint);
    // buttons
    this.bHitch.style.display = v.kind === 'tractor' ? '' : 'none';
    this.label(this.bHitch, impl ? 'Unhitch' : 'Hitch');
    this.bHitch.classList.toggle('ready', !!near);
    this.bHitch.disabled = !impl && !near;
    this.bLower.style.display = t ? '' : 'none';
    this.bLower.querySelector('.face')!.innerHTML = t?.lowered ? ICON.raise : ICON.lower;
    this.label(this.bLower, t?.lowered ? 'Raise' : 'Lower');
    this.bLower.classList.toggle('on', !!t?.lowered);
    this.bPower.style.display = powered ? '' : 'none';
    this.label(this.bPower, t?.on ? 'On' : 'Off');
    this.bPower.classList.toggle('on', !!t?.on);
    this.bAuto.style.display = t && td?.tool !== 'trailer' && (f || job) ? '' : 'none';
    this.bSeed.style.display = td?.tool === 'seeder' || td?.tool === 'planter' ? '' : 'none';
    this.bTow.style.display = towTo || v.tow ? '' : 'none';
    this.bTow.classList.toggle('ready', !!towTo);
    this.bTow.classList.toggle('on', !!v.tow);
    this.label(this.bTow, v.tow ? 'Untie' : 'Tow');
    this.bCall.style.display = stuck ? '' : 'none';
    if (!this.bCall.dataset.sure) this.label(this.bCall, `Call · ${fmt(TOW_FEE)}`);
    this.bPipe.style.display = hasGrain && (pipeTo || v.pipe) ? '' : 'none';
    this.bPipe.classList.toggle('on', !!v.pipe);
    this.bPipe.classList.toggle('ready', !!pipeTo && !v.pipe);
    this.label(this.bPipe, v.pipe ? 'Stop' : 'Unload');
    this.bTip.style.display = canTip || tipping ? '' : 'none';
    this.bTip.classList.toggle('ready', canTip);
    this.bTip.disabled = tipping;
    this.bFill.style.display = canFill ? '' : 'none';
    this.bFill.classList.toggle('ready', canFill && hopL <= 0);
    this.bLoad.style.display = canLoad ? '' : 'none';
    if (!canLoad && this.picker.isConnected) this.closePicker();
    this.bLoad.classList.toggle('ready', canLoad);
    this.bDeliver.style.display = load && atDrop ? '' : 'none';
    this.bDeliver.classList.toggle('ready', !!(load && atDrop));
    this.label(this.bSeed, CROPS[t?.seed ?? 'wheat'].name);
  }
  /** What the headset's table edge shows (render/xr.ts): the same read-outs and buttons as the screen, as data. */
  xrView(): XRDriveView | null {
    const v = this.v();
    if (!this.active || !v) return null;
    const tools: [HTMLButtonElement, string, () => void][] = [
      [this.bHitch, '🔗', () => this.doHitch()], [this.bLower, this.bLower.classList.contains('on') ? '⬆️' : '⬇️', () => this.doLower()],
      [this.bPower, '⚙️', () => this.doPower()], [this.bSeed, '🌱', () => this.doSeed()], [this.bAuto, '🧑‍🌾', () => this.bAuto.click()],
      // the headset has no grain picker yet: load what the silo holds most of
      [this.bLoad, '📦', () => { const g = this.loadGood(); if (g) this.load(g); }], [this.bDeliver, '🤝', () => this.bDeliver.click()],
      [this.bPipe, '🌾', () => this.doPipe()], [this.bTip, '⤵️', () => this.bTip.click()], [this.bFill, '🧪', () => this.bFill.click()],
      [this.bTow, '🪢', () => this.bTow.click()], [this.bCall, '📞', () => this.bCall.click()],
    ];
    const buttons: XRDriveButton[] = tools.filter(([b]) => b.style.display !== 'none').map(([b, icon, press]) => ({
      key: b.querySelector('small')!.textContent || '', icon, label: b.querySelector('small')!.textContent || '',
      on: b.classList.contains('on'), ready: b.classList.contains('ready'), off: b.disabled, press,
    }));
    return {
      name: MACHINES[v.model].name, kmh: Math.round(Math.abs(v.speed) * 3.6), gear: this.gear,
      gearShown: this.speedo.querySelector('.gr')?.textContent || this.gear, reverse: v.speed < -0.1,
      cruise: this.cruise === null ? null : Math.round(this.cruise * 3.6), straight: settings.straight !== false, holding: this.holding,
      status: this.status.textContent || '', hint: this.hint.classList.contains('show') ? this.hint.textContent || '' : '',
      buttons,
      setGear: g => this.setGear(g), toggleCruise: () => this.toggleCruise(), toggleLine: () => this.toggleLine(), exit: () => this.act.exit(),
    };
  }
  private label(b: HTMLElement, text: string) { b.querySelector('small')!.textContent = text; }

  /** Needle, arc, number, reverse / cruise read-out, rev counter and gear: touched only when they change. */
  private gauge(v: Vehicle, kmh: number) {
    // the real engine (sim/drivetrain.ts): revs on the inner arc, coloured by load; the gear it's in ("D3", "L5")
    const e = v.drive?.eng, sp = specOf(v.model);
    const rev = e ? Math.max(0, Math.min(1, e.rpm / (sp.hi * 1.05))) : 0;
    const col = e ? loadColour(e.load, e.lug) : '';
    const gr = e ? gearLabel(e, this.gear, sp.hydro) : this.gear;
    const eng = `${Math.round(rev * 120)}|${col}|${gr}`;
    if (eng !== this.lastEng) {
      this.lastEng = eng;
      const arc = this.speedo.querySelector<SVGPathElement>('.rpm')!;
      arc.setAttribute('stroke-dasharray', `${(rev * 240).toFixed(1)} 240`);
      if (col) arc.setAttribute('stroke', col);
      this.speedo.querySelector('.gr')!.textContent = gr;
      this.speedo.classList.toggle('lug', !!e && e.lug > 0.5);
    }
    const cr = this.cruise !== null ? `${Math.round(this.cruise * 3.6)}` : v.speed < -0.1 ? 'R' : '';
    if (kmh === this.lastKmh && cr === this.lastCruise) return;
    this.lastKmh = kmh; this.lastCruise = cr;
    const f = Math.min(1, kmh / this.gaugeMax);
    this.speedo.querySelector('.needle')!.setAttribute('transform', `rotate(${(-120 + f * 240).toFixed(1)} 50 50)`);
    this.speedo.querySelector('.arc')!.setAttribute('stroke-dasharray', `${(f * 240).toFixed(1)} 240`);
    this.speedo.querySelector('b')!.textContent = String(kmh);
    const em = this.speedo.querySelector('em')!;
    em.textContent = this.cruise !== null ? `⏵ ${cr}` : cr;
    em.className = this.cruise !== null ? 'cr' : cr ? 'rev' : '';
    this.bCruise.classList.toggle('on', this.cruise !== null);
    this.bLine.classList.toggle('on', settings.straight !== false);
    this.bLine.classList.toggle('hold', this.holding);
  }
}
