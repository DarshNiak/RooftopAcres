// 🚜 Fleet: every machine on the farm — tractors, harvesters, tools, trailers — where it is right now, who
// has it, and how far away. 📍 shows it on the map; 🧭 Guide puts an arrow by your farmer (or your cab)
// pointing the way, with the distance, until you get there (render/world.ts draws it, main.ts keeps it).
import type { GameState } from '../sim/state';
import { KINDS, distText, machineIcon, machineName, ownMachines, whereIs } from './fleetinfo';
import { Panel, head, type SheetActions } from './sheets';

export { distText, machineName } from './fleetinfo';

export interface FleetActions extends SheetActions {
  /** Where the farmer is (on foot, or their cab), or null when they're just looking at the map. */
  here(): { x: number; y: number } | null;
  /** Point the way to this machine (null: stop). */
  guide(id: number | null): void;
  guiding(): number | null;
}

export function fleetSheet(state: () => GameState, me: string, act: FleetActions, onClose = () => {}): Panel {
  const panel: Panel = new Panel(() => {
    const s = state(), here = act.here(), on = act.guiding();
    const all = ownMachines(s);
    const groups = KINDS.map(([k, title]) => {
      const list = all.filter(v => v.kind === k);
      if (!list.length) return '';
      return `<h3>${title} <small>${list.length}</small></h3><div class="goods fleet">${list.map(v => {
        const d = here ? Math.hypot(v.pos.x - here.x, v.pos.y - here.y) : null;
        const mine = v.drive?.by === me;
        return `<div class="good shopitem ${on === v.id ? 'guiding' : ''}"><span class="mico">${machineIcon(v)}</span>
          <span class="name">${machineName(s, v)}<small>${whereIs(s, v, me)}${d !== null && !mine ? ` · <b>${distText(d)}</b>` : ''}</small></span>
          <button class="small chipbtn" data-show="${v.id}" aria-label="Show on the map">📍</button>
          ${mine ? '<span></span>' : `<button class="small ${on === v.id ? '' : 'primary'}" data-guide="${v.id}">${on === v.id ? '✕ Stop' : '🧭 Guide'}</button>`}</div>`;
      }).join('')}</div>`;
    }).join('');
    return `${head('🚜 Fleet', `${all.length} machine${all.length === 1 ? '' : 's'} on the farm · 🧭 shows the way`)}${groups || '<p class="note">No machines yet — buy one in the 🛒 Shop.</p>'}`;
  }, el => {
    el.querySelectorAll<HTMLElement>('[data-show]').forEach(b => b.addEventListener('click', () => { panel.close(); act.showVehicle(Number(b.dataset.show)); }));
    el.querySelectorAll<HTMLElement>('[data-guide]').forEach(b => b.addEventListener('click', () => {
      const id = Number(b.dataset.guide);
      if (act.guiding() === id) { act.guide(null); panel.refresh(true); return; }
      act.guide(id);
      panel.close();
    }));
  }, onClose);
  return panel;
}
