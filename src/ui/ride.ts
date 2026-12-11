// Ride along (M8.6): a second farmer sits beside the driver. The driver steers; the passenger
// works the tool (raise/lower, switch on/off) and watches from the same chase camera.
import type { Command } from '../sim/commands';
import type { GameState } from '../sim/state';
import { MACHINES } from '../data/machines';
import { needsPower, toolOf } from '../sim/manual';
import { ICON, gbtn, h } from './drive';

export interface RideActions {
  command(c: Command): Promise<string | null>;
  exit(): void;
  toggleCamera(): void;
}

export class RideUI {
  readonly root = h('div', 'drive ride');
  private id = -1;
  private status = h('div', 'dstatus');
  private bLower = gbtn('', ICON.lower, 'Lower');
  private bPower = gbtn('', ICON.power, 'On');
  private last = '';

  constructor(private state: () => GameState, private me: string, private act: RideActions) {
    const top = h('div', 'dtop');
    const exit = h('button', 'gbtn top dexit', `<span class="face">${ICON.exit}</span><small>Hop out</small>`) as HTMLButtonElement;
    exit.addEventListener('click', () => act.exit());
    const cam = h('button', 'gbtn top dcam', `<span class="face">${ICON.cam}</span>`) as HTMLButtonElement;
    cam.setAttribute('aria-label', 'Camera');
    cam.addEventListener('click', () => act.toggleCamera());
    top.append(exit, this.status, cam);
    const tools = h('div', 'dtools');
    tools.append(this.bPower, this.bLower);
    this.root.append(top, tools);
    this.bLower.addEventListener('click', () => { const t = this.tool(); if (t) void act.command({ type: 'lowerTool', by: me, vehicle: this.id, down: !t.lowered }); });
    this.bPower.addEventListener('click', () => { const t = this.tool(); if (t) void act.command({ type: 'toolPower', by: me, vehicle: this.id, on: !t.on }); });
  }

  get active() { return this.id >= 0; }
  get vehicleId() { return this.id; }

  private v() { return this.state().vehicles.find(v => v.id === this.id); }
  private tool() { const v = this.v(); return v ? toolOf(this.state(), v) : undefined; }

  open(id: number) {
    this.id = id; this.last = '';
    this.root.classList.add('open');
    document.body.classList.add('driving');
  }
  close() {
    this.id = -1;
    this.root.classList.remove('open');
    document.body.classList.remove('driving', 'drive-clean', 'drive-noctl');
  }

  /** Per frame: leave when the ride is over (driver got out, or someone else took the seat). */
  update() {
    if (!this.active) return;
    const v = this.v();
    if (!v || !v.drive || v.rider !== this.me) { this.act.exit(); return; }
    const t = this.tool();
    const powered = !!t && needsPower(MACHINES[t.model].tool);
    const kmh = Math.round(Math.abs(v.speed) * 3.6);
    const html = `<b>🧑‍🌾 Riding with ${v.drive.by} · ${kmh} km/h</b>${t ? '' : '<small>No tool hitched</small>'}`;
    const key = `${html}|${!!t}|${t?.lowered}|${powered}|${t?.on}`;
    if (key === this.last) return;
    this.last = key;
    this.status.innerHTML = html;
    this.bLower.style.display = t ? '' : 'none';
    this.bLower.querySelector('.face')!.innerHTML = t?.lowered ? ICON.raise : ICON.lower;
    this.bLower.querySelector('small')!.textContent = t?.lowered ? 'Raise' : 'Lower';
    this.bLower.classList.toggle('on', !!t?.lowered);
    this.bPower.style.display = powered ? '' : 'none';
    this.bPower.querySelector('small')!.textContent = t?.on ? 'On' : 'Off';
    this.bPower.classList.toggle('on', !!t?.on);
  }
}
