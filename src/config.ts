/** Game name: the only place it is defined (plus the menu text that reads it). */
export const GAME_NAME = 'Rooftop Acres';
export const STUDIO = 'RTE — Roof Top Entertainment';
export const VERSION = '0.49.10';
/** Simulation tick length (§3.3): 10 ticks per second. */
export const TICK_MS = 100;
/** `?test`: automated UI tests. Sim, HUD and input run normally; the 3D view is cut to the
 *  bone (no shadows, grass or crop shells, tiny resolution, ≤ 2 frames a second). */
export const TEST_MODE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('test');
export const FEATURES = {
  multiplayer: false,
  audio: false,
};
