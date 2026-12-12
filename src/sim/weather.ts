// Weather (§3.2, M14 step 1): one kind per game day, weighted by season and picked from the
// farm id and the day number, so it needs no saved state and every phone on the farm sees the
// same sky. Weather never blocks work; rain days grow crops 10% faster; snow only in winter.
import { seasonOf } from './state';

export type Weather = 'sunny' | 'cloudy' | 'drizzle' | 'rain' | 'fog' | 'snow';

export const WEATHER: Record<Weather, { icon: string; name: string }> = {
  sunny: { icon: '☀', name: 'Sunny' },
  cloudy: { icon: '⛅', name: 'Cloudy' },
  drizzle: { icon: '🌦', name: 'Light rain' },
  rain: { icon: '🌧', name: 'Rain' },
  fog: { icon: '🌫', name: 'Foggy morning' },
  snow: { icon: '🌨', name: 'Snow' },
};

// chance (in hundredths) of each kind per season: spring, summer, autumn, winter
const ODDS: [Weather, number][][] = [
  [['sunny', 40], ['cloudy', 25], ['drizzle', 15], ['rain', 10], ['fog', 10]],
  [['sunny', 60], ['cloudy', 20], ['drizzle', 8], ['rain', 7], ['fog', 5]],
  [['sunny', 30], ['cloudy', 28], ['drizzle', 15], ['rain', 15], ['fog', 12]],
  [['sunny', 28], ['cloudy', 30], ['snow', 32], ['fog', 10]],
];

/** The weather on a game day of this farm. Day 1 is always sunny (a friendly first look). */
export function weatherOn(farmId: string, day: number): Weather {
  if (day <= 1) return 'sunny';
  let h = 2166136261;
  for (let i = 0; i < farmId.length; i++) h = Math.imul(h ^ farmId.charCodeAt(i), 16777619) >>> 0;
  h = Math.imul(h ^ day, 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  let roll = h % 100;
  for (const [w, p] of ODDS[seasonOf(day)]) { if (roll < p) return w; roll -= p; }
  return 'sunny';
}

/** Growth speed from the day's weather: rain helps a little. */
export function weatherGrowth(w: Weather): number {
  return w === 'rain' || w === 'drizzle' ? 1.1 : 1;
}
