// Transient simulation events for rendering, audio and UI ("juice").
// Not part of GameState and never saved: the sim only pushes, the client drains.
import type { Id } from './state';

export type SimEvent =
  | { k: 'cells'; fieldId: Id; cells: number[] }
  | { k: 'jobStart'; jobId: Id; fieldId: Id; tractor: Id }
  | { k: 'hitch'; tractor: Id; implement: Id }
  | { k: 'lower'; vehicle: Id; down: boolean }
  | { k: 'fieldDone'; fieldId: Id; kind: string; perfect: boolean; by: string }
  | { k: 'jobDone'; jobId: Id; fieldId: Id; tractor: Id }
  | { k: 'error'; by: string; text: string };

export const simEvents: SimEvent[] = [];
export function emit(e: SimEvent) { simEvents.push(e); }
export function drainEvents(): SimEvent[] { return simEvents.splice(0); }
