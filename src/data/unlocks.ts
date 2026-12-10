// What each Farm Level unlocks (§15.2): drives the level-up card and the
// always-visible "next unlock" (§1a.5).
import { MACHINES } from './machines';
import { CROP_LIST } from './crops';
import { FIELDS } from './map';

export interface Unlock { kind: 'machine' | 'crop' | 'field' | 'feature'; id: string; name: string; icon: string }

const FEATURES: Record<number, Unlock[]> = {
  2: [{ kind: 'feature', id: 'drivers', name: 'Hired drivers', icon: '🧑‍🌾' }],
};

const ICON: Record<string, string> = { tractor: '🚜', harvester: '🌾', implement: '🛠️', trailer: '🛻', utility: '🚚' };

export function unlocksAt(level: number): Unlock[] {
  const out: Unlock[] = [...(FEATURES[level] ?? [])];
  for (const m of Object.values(MACHINES)) {
    if (m.npc || m.price <= 0 || m.unlock !== level) continue;
    out.push({ kind: 'machine', id: m.id, name: m.name, icon: ICON[m.kind] ?? '🛠️' });
  }
  for (const c of CROP_LIST) if (c.unlock === level && c.id !== 'grass' && level > 1) out.push({ kind: 'crop', id: c.id, name: c.name, icon: '🌱' });
  const fields = FIELDS.filter(f => f.unlockLevel === level && level > 1);
  if (fields.length) out.push({ kind: 'field', id: fields.map(f => f.num).join(','), name: `Field${fields.length > 1 ? 's' : ''} ${fields.map(f => f.num).join(', ')}`, icon: '🗺️' });
  return out;
}

/** The next level (above `level`) that unlocks something, and what. */
export function nextUnlock(level: number): { level: number; items: Unlock[] } | null {
  for (let l = level + 1; l <= 50; l++) { const items = unlocksAt(l); if (items.length) return { level: l, items }; }
  return null;
}
