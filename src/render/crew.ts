// Who sits in a machine (v0.48): the farmer driving it, in their colour, or a hired hand in plain overalls.
import { colourFor } from '../account/profiles';
import { MACHINES } from '../data/machines';
import type { GameState, Vehicle } from '../sim/state';

/** Who sits in a machine: a farmer in their colour, or a hired hand (key tells one from another). */
export interface Crew { key: string; colour: string; worker: boolean }
export const farmerCrew = (by: string): Crew => ({ key: `f:${by}`, colour: colourFor(by), worker: false });
const HIRED: Crew = { key: 'hired', colour: '#B59A62', worker: true };
/** Who sits at the wheel: whoever hand-drives it, else a hired hand on a job or fetch run, or the contractor's
 *  and the freight company's own drivers. */
export function crewOf(s: GameState, v: Vehicle): Crew | null {
  if (v.drive) return farmerCrew(v.drive.by);
  if (MACHINES[v.model]?.npc || v.errand || s.jobs.some(j => j.tractor === v.id && j.phase !== 'manual')) return HIRED;
  return null;
}
