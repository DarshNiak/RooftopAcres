// Transient simulation events for rendering, audio and UI ("juice").
// Not part of GameState and never saved: the sim only pushes, the client drains.
import type { Id } from './state';
import type { GoodId } from '../data/goods';
import type { AwaySummary } from './catchup';

export type SimEvent =
  | { k: 'cells'; fieldId: Id; cells: number[] }
  | { k: 'jobStart'; jobId: Id; fieldId: Id; tractor: Id }
  | { k: 'hitch'; tractor: Id; implement: Id; off?: boolean }
  | { k: 'fetch'; tractor: Id; implement: Id }
  | { k: 'power'; vehicle: Id; on: boolean }
  | { k: 'bump'; vehicle: Id; strength: number }
  /** a machine crashed into bits (its driver, if any, is out on foot) / was put back together */
  | { k: 'wreck'; vehicle: Id; driver?: string; by?: string }
  | { k: 'repaired'; vehicle: Id }
  /** the engine started lugging (D with a heavy tool in the soil) */
  | { k: 'strain'; vehicle: Id; by: string }
  /** the engine blew out of the machine; the driver is thrown out coughing */
  | { k: 'engineOut'; vehicle: Id; driver?: string }
  | { k: 'lower'; vehicle: Id; down: boolean }
  | { k: 'fieldDone'; fieldId: Id; kind: string; perfect: boolean; by: string; hand?: boolean; xp?: number; fin?: string }
  | { k: 'jobDone'; jobId: Id; fieldId: Id; tractor: Id }
  | { k: 'error'; by: string; text: string }
  | { k: 'stage'; fieldId: Id; state: string }
  | { k: 'harvested'; fieldId: Id; good: GoodId; litres: number; fee: number; perfect: boolean; by: string }
  | { k: 'full'; vehicle: Id }
  | { k: 'stored'; good: GoodId; litres: number }
  | { k: 'overflow'; good: GoodId; litres: number; coins: number; by: string }
  | { k: 'truck'; good: GoodId; litres: number; coins: number; by: string }
  | { k: 'sold'; good: GoodId; litres: number; coins: number; by: string }
  | { k: 'reputation'; level: number }
  | { k: 'milestone'; id: string; by: string; coins: number; title?: string }
  | { k: 'goal'; by: string; done: boolean; name: string }
  | { k: 'newDay'; day: number }
  // animals (§11, M9)
  | { k: 'penBuilt'; animal: string; by: string }
  | { k: 'animalsBought'; animal: string; n: number; by: string }
  | { k: 'fed'; animal: string; litres: number }
  | { k: 'collected'; animal: string; product: string; n: number; by: string }
  | { k: 'soldProduct'; product: string; n: number; coins: number; by: string }
  | { k: 'book'; id: string; by: string; coins: number }
  | { k: 'crewHired'; worker: string; by: string }
  | { k: 'crewLeft'; worker: string; by: string }
  | { k: 'crewDid'; worker: string; what: string; field?: number; coins?: number; good?: string; n?: number; by: string }
  | { k: 'plantBuilt'; plant: string; by: string }
  | { k: 'made'; plant: string; item: string; n: number }
  | { k: 'soldMade'; item: string; n: number; coins: number; by: string }
  | { k: 'pet'; animal: string; slot: number; by: string }
  | { k: 'animalNamed'; animal: string; slot: number; name: string; by: string }
  | { k: 'bills'; upkeep: number; interest: number }
  | { k: 'bought'; what: 'field' | 'machine'; id: Id; by: string }
  | { k: 'welcomeTractor'; id: Id }
  | { k: 'titles'; got: Record<string, string> }
  | { k: 'soldMachine'; model: string; coins: number; by: string }
  | { k: 'daily'; by: string; streak: number }
  | { k: 'taskDone'; by: string; kind: string; coins: number; xp: number }
  | { k: 'chestReady'; by: string }
  | { k: 'chest'; by: string; coins: number; xp: number; streak: number }
  | { k: 'loaded'; vehicle: Id; good: GoodId; litres: number }
  | { k: 'refilled'; vehicle: Id; litres: number; coins: number; by: string }
  | { k: 'stuck'; vehicle: Id; by: string }
  | { k: 'towRope'; tower: Id; stuck: Id; by: string }
  | { k: 'towedOut'; vehicle: Id; by: string; coins: number; tower?: Id }
  | { k: 'delivered'; by: string; drop: string; good: GoodId; litres: number; coins: number; tip: number; stars: number; order?: string; xp: number }
  | { k: 'hired'; by: string; wage: number }
  | { k: 'away'; by: string; summary: AwaySummary }
  | { k: 'member'; by: string; user: string }
  | { k: 'weekGoal'; reward: number; farmers: string[] }
  // team jobs (§1a.7, M8)
  | { k: 'team'; by: string; what: 'stored'; n: number }
  | { k: 'teamDone'; kind: string; coins: number; farmers: string[]; team: number };

export const simEvents: SimEvent[] = [];
export function emit(e: SimEvent) { simEvents.push(e); }
export function drainEvents(): SimEvent[] { return simEvents.splice(0); }
