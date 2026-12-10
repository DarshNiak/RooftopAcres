// Cruise control (M5.1A): a tiny speed-holding controller on the client. It only
// decides the throttle the hand-drive UI sends with its `drive` command, so the sim
// stays input-driven (lockstep friendly) and the controller is unit-testable.

export interface CruiseState {
  /** target speed (m/s), or null when cruise is off */
  target: number | null;
  /** you are pressing the gas over the cruise: the new speed is held when you let go */
  override: boolean;
}

export const newCruise = (): CruiseState => ({ target: null, override: false });

/** Turn cruise on (hold the current speed, or a relaxed 60% of top speed from a standstill) or off. */
export function toggleCruise(c: CruiseState, speed: number, top: number): CruiseState {
  if (c.target !== null) return newCruise();
  return { target: Math.min(top, speed > 0.8 ? speed : top * 0.6), override: false };
}

/**
 * One control step. `gas` / `brake` are the pedals (0..1), `manual` the throttle they make on
 * their own. Brake cancels cruise; gas overrides it and sets a new speed when released.
 * Returns the throttle to send (−1..1) and the next state.
 */
export function cruiseStep(c: CruiseState, speed: number, top: number, gas: number, brake: number, manual: number): { throttle: number; next: CruiseState; cancelled: boolean } {
  if (c.target === null) return { throttle: manual, next: c, cancelled: false };
  if (brake > 0) return { throttle: manual, next: newCruise(), cancelled: true };
  if (gas > 0) return { throttle: manual, next: { target: c.target, override: true }, cancelled: false };
  const target = c.override ? Math.max(1, Math.min(top, speed)) : c.target;
  // the sim reads throttle as a speed set-point (top × throttle): feed that forward,
  // plus a little extra while below the target so it gets there briskly
  const err = target - speed;
  const throttle = Math.max(0.05, Math.min(1, target / Math.max(0.1, top) + Math.max(0, err) * 0.25));
  return { throttle, next: { target, override: false }, cancelled: false };
}

/** The UI sends steer / throttle in steps of 5 (−100..100). */
export const quantise = (x: number) => Math.round(x * 20) * 5;
