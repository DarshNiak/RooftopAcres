// 🚜 Fleet (ui/fleet.ts): what each machine is and where — plain functions, no page needed.
import { MACHINES, type ToolType } from '../data/machines';
import { POIS, inRect } from '../data/map';
import type { GameState, Vehicle } from '../sim/state';

export const KINDS: [Vehicle['kind'], string][] = [['tractor', '🚜 Tractors'], ['harvester', '🌾 Harvesters'], ['implement', '🛠️ Tools'], ['trailer', '🛻 Trailers'], ['pickup', '🛻 Pickups'], ['utility', '🚚 Other']];
const TOOL_ICON: Partial<Record<ToolType, string>> = {
  plough: '⛏️', cultivator: '🪮', seeder: '🌱', planter: '🌱', potato_planter: '🥔', spreader: '🧪', mower: '✂️', baler: '🧶', forage: '🌿', trailer: '🛻', harvester: '🌾',
};
export function machineIcon(v: Vehicle): string {
  if (v.kind === 'tractor') return '🚜';
  if (v.kind === 'harvester') return '🌾';
  if (v.kind === 'trailer' || v.kind === 'pickup') return '🛻';
  const t = MACHINES[v.model]?.tool;
  return (t && TOOL_ICON[t]) || '🛠️';
}
/** The farm's own machines (not the freight lorry and the like passing through). */
export const ownMachines = (s: GameState) => s.vehicles.filter(v => !MACHINES[v.model]?.npc);
export const machineName = (s: GameState, v: Vehicle) => {
  const name = MACHINES[v.model]?.name ?? v.model;
  // two of the same: number them so they can be told apart
  const same = ownMachines(s).filter(x => x.model === v.model);
  return same.length > 1 ? `${name} #${same.indexOf(v) + 1}` : name;
};

/** Where it is: a field, the farmyard, a place in the valley, or out on the road. */
export function placeOf(s: GameState, x: number, y: number): string {
  const f = s.fields.find(f => inRect(x, y, f.rect, 2));
  if (f) return `Field ${f.num}`;
  const p = POIS.find(p => inRect(x, y, p.rect, 4));
  if (p) return p.kind === 'farmyard' ? 'the farmyard' : p.name;
  return 'out on the road';
}
/** One line on what it's doing and where. */
export function whereIs(s: GameState, v: Vehicle, me: string): string {
  const at = placeOf(s, v.pos.x, v.pos.y);
  const by = (u: string) => (u === me ? 'You are' : `${u} is`);
  if (v.drive) return `🧑‍🌾 ${by(v.drive.by)} driving it · ${at}`;
  if (v.attachedTo) {
    const t = s.vehicles.find(x => x.id === v.attachedTo);
    return `🔗 On ${t ? machineName(s, t) : 'a tractor'} · ${at}`;
  }
  if (v.mud?.stuck) return `🟤 Stuck in mud · ${at}`;
  if (v.errand || v.mode === 'working' || v.mode === 'driving' || v.mode === 'unloading') return `🤖 Hired driver at work · ${at}`;
  return `🅿️ Parked · ${at}`;
}
export const distText = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

