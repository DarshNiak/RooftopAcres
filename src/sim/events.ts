// Transient simulation events for rendering, audio and UI ("juice").
// Not part of GameState and never saved: the sim only pushes, the client drains.
import type { Id } from './state';
import type { GoodId } from '../data/goods';

export type SimEvent =
  | { k: 'cells'; fieldId: Id; cells: number[] }
  | { k: 'jobStart'; jobId: Id; fieldId: Id; tractor: Id }
  | { k: 'hitch'; tractor: Id; implement: Id }
  | { k: 'lower'; vehicle: Id; down: boolean }
  | { k: 'fieldDone'; fieldId: Id; kind: string; perfect: boolean; by: string }
  | { k: 'jobDone'; jobId: Id; fieldId: Id; tractor: Id }
  | { k: 'error'; by: string; text: string }
  | { k: 'stage'; fieldId: Id; state: string }
  | { k: 'harvested'; fieldId: Id; good: GoodId; litres: number; fee: number; perfect: boolean; by: string }
  | { k: 'full'; vehicle: Id }
  | { k: 'stored'; good: GoodId; litres: number }
  | { k: 'overflow'; good: GoodId; litres: number; coins: number; by: string }
  | { k: 'truck'; good: GoodId; litres: number; coins: number; by: string }
  | { k: 'sold'; good: GoodId; litres: number; coins: number; by: string }
  | { k: 'levelUp'; level: number }
  | { k: 'newDay'; day: number };

export const simEvents: SimEvent[] = [];
export function emit(e: SimEvent) { simEvents.push(e); }
export function drainEvents(): SimEvent[] { return simEvents.splice(0); }
