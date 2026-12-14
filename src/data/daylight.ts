// When the sun is up (§22.7, v0.47): long days and short nights. The game clock is unchanged (24 game
// hours a day); only where the sun is in it. Sunrise 03:45, sunset 22:00 (76 % of the day in daylight),
// with about an hour of dusk and dawn either side, so it is properly dark only ~20 % of the day.
export const SUNRISE = 255;   // 04:15
export const SUNSET = 1275;   // 21:15
/** how far the sun sinks below the horizon at midnight (degrees); deeper = darker sooner */
export const NIGHT_DEPTH = 18;
/** Dark enough for crickets, the moon icon and night music: 22:00 → 03:30. */
export const DARK_FROM = 1320, DARK_TO = 210;
export const isDark = (minute: number) => minute >= DARK_FROM || minute < DARK_TO;
/** Sun elevation (degrees) at a minute of the day: a smooth arc by day, a shallow dip by night — no jumps. */
export function sunElevation(minute: number): number {
  const m = ((minute % 1440) + 1440) % 1440;
  if (m >= SUNRISE && m <= SUNSET) return Math.sin(Math.PI * (m - SUNRISE) / (SUNSET - SUNRISE)) * 58;
  const len = 1440 - (SUNSET - SUNRISE), g = ((m - SUNSET + 1440) % 1440) / len;
  return -Math.sin(Math.PI * g) * NIGHT_DEPTH;
}
