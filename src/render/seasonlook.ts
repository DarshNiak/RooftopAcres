// How the season and the day's weather look (M14 step 1): render-only numbers from the game
// clock and the farm's weather (src/sim/weather.ts). Seasons change gently over the first part
// of each season; the weather blends into tomorrow's around midnight. Shared shader uniforms
// let the ground, trees, grass and flowers follow along.
import { seasonOf } from '../sim/state';
import { weatherOn, type Weather } from '../sim/weather';

export interface Look {
  /** snow on the ground and trees 0..1 */ snow: number;
  /** autumn colours 0..1 */ autumn: number;
  /** wildflowers out 0..1 */ bloom: number;
  /** grey sky, weak sun 0..1 */ overcast: number;
  /** rain falling 0..1 */ rain: number;
  /** snow falling 0..1 */ snowfall: number;
  /** fog 0..1 */ fog: number;
  /** wet, duller, darker ground 0..1 (a little on grey days too) */ wet: number;
}

/** Uniforms the patched materials read (updated once a frame). */
export const SEASON_U = { uSnow: { value: 0 }, uAutumn: { value: 0 }, uBloom: { value: 1 }, uWet: { value: 0 } };

type W = [overcast: number, rain: number, snowfall: number, fog: number];
const WX: Record<Weather, W> = {
  sunny: [0, 0, 0, 0], cloudy: [0.55, 0, 0, 0], drizzle: [0.7, 0.35, 0, 0], rain: [0.9, 1, 0, 0], fog: [0.45, 0, 0, 1], snow: [0.7, 0, 1, 0],
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function wx(farmId: string, day: number, minute: number): W {
  const w = WX[weatherOn(farmId, day)].slice() as W;
  // fog lifts by late morning
  w[3] *= minute < 600 ? 1 : clamp01((720 - minute) / 120);
  return w;
}

export function lookOf(farmId: string, day: number, minute: number): Look {
  const season = seasonOf(day);
  const t = (((day - 1) % 24) % 6) + minute / 1440; // days into the season
  const snow = season === 3 ? clamp01(t / 0.6) : season === 0 ? clamp01(1 - t / 0.8) : 0;
  const autumn = season === 2 ? clamp01(t / 1.2) : season === 3 ? clamp01(1 - t / 0.5) : 0;
  const bloom = season === 0 ? clamp01(t / 1.5) : season === 1 ? 1 : season === 2 ? clamp01(1 - t / 2) : 0;
  // today's weather, blended with the next/previous day over the two hours around midnight
  let w = wx(farmId, day, minute);
  const k = minute >= 1380 ? (minute - 1380) / 120 * 0.5 : minute < 60 ? 0.5 - minute / 120 : 0;
  if (k > 0) {
    const o = wx(farmId, minute >= 1380 ? day + 1 : Math.max(1, day - 1), minute);
    w = w.map((v, i) => v + (o[i] - v) * k) as W;
  }
  // showers come and go a little
  const wave = 0.75 + 0.25 * Math.sin(minute / 23) * Math.sin(minute / 61 + 1.3);
  return { snow, autumn, bloom, overcast: w[0], rain: w[1] * wave, snowfall: w[2] * wave, fog: w[3], wet: clamp01(w[1] * 1.2 + w[0] * 0.3) };
}

export function applyLook(l: Look) {
  SEASON_U.uSnow.value = l.snow;
  SEASON_U.uAutumn.value = l.autumn;
  SEASON_U.uBloom.value = l.bloom;
  SEASON_U.uWet.value = l.wet;
}
