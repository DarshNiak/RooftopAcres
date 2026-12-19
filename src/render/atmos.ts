// Atmosphere touches (M14 performance pass, visual upgrades): cloud shadows drifting over the valley,
// wind that follows the weather, puddles and wet sheen in the rain. Shared shader uniforms (like
// seasonlook's SEASON_U) so the ground, fields, grass, trees and roads all read the same numbers.
// The numbers come from the season look, the time of day and the quality step; atmosOf is pure (tested).
import { Color, Vector2, type Texture } from 'three';
import { cloudTexture, noiseTexture } from './textures';
import type { Look } from './seasonlook';

export interface Atmos {
  /** cloud-shadow strength 0..1 (none at night, under a grey sky or in fog) */ cloud: number;
  /** share of the ground under a cloud 0..1 */ cover: number;
  /** wind: 1 a breezy day, up to ~2 in rain */ wind: number;
  /** puddles and wet sheen 0..1 (rain only) */ puddle: number;
  /** how dark the clouds are 0..1: storm grey as hard as it rains */ storm: number;
  /** how much of the sky dome is cloud 0..1: none on a clear day, a grey lid in drizzle, packed in heavy rain */ sky: number;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function atmosOf(l: Look, night: number): Atmos {
  const sunny = clamp01(1 - l.overcast * 1.25) * clamp01(1 - l.fog * 1.5) * clamp01(1 - night * 1.4);
  return {
    cloud: sunny,
    cover: Math.min(1, 0.3 + 0.3 * l.overcast + 0.4 * l.rain),
    wind: 0.85 + 0.45 * l.overcast + 0.7 * l.rain,
    puddle: clamp01((l.wet - 0.3) / 0.6),
    storm: clamp01(l.rain),
    sky: clamp01(l.overcast * 0.7 + l.rain * 0.5),
  };
}

/** The wind's direction over the valley (where clouds drift and things lean), metres. */
const WIND = new Vector2(0.8, 0.6);
export const CLOUD_SCALE = 640; // metres per cloud tile
const CLOUD_SPEED = 4.5; // metres per second

export const ATMOS_U = {
  uCloudMap: { value: null as Texture | null }, uCloudOff: { value: new Vector2() }, uCloud: { value: 0 }, uCloudCov: { value: 0.3 },
  uWind: { value: 1 }, uPuddle: { value: 0 }, uStorm: { value: 0 }, uSkyCloud: { value: 0 }, uPudMap: { value: null as Texture | null }, uSkyCol: { value: new Color('#B9C1C9') },
};

/** Cloud shadow factor at a world point (multiply the colour by it). */
export const CLOUD_GLSL = /* glsl */`
uniform sampler2D uCloudMap; uniform vec2 uCloudOff; uniform float uCloud, uCloudCov;
float cloudShade(vec2 w) {
  if (uCloud < 0.002) return 1.0;
  float v = texture2D(uCloudMap, w / ${CLOUD_SCALE}.0 + uCloudOff).r;
  float c = smoothstep(1.0 - uCloudCov - 0.16, 1.0 - uCloudCov + 0.16, v * 1.6);
  return 1.0 - uCloud * 0.34 * c;
}`;

/** Rain puddles: how much of a point is standing water (0..1), on bare ground only (`bare` 0..1). */
export const PUDDLE_GLSL = /* glsl */`
uniform sampler2D uPudMap; uniform float uPuddle; uniform vec3 uSkyCol;
float puddleAt(vec2 w, float bare) {
  if (uPuddle < 0.002) return 0.0;
  float n = texture2D(uPudMap, w / 1536.0).r * 0.6 + texture2D(uPudMap, w / 420.0 + 0.37).r * 0.4;
  return smoothstep(0.86 - 0.14 * uPuddle, 0.9 - 0.14 * uPuddle, n) * bare * uPuddle;
}
// standing water mirrors the grey sky; wet ground and roads darken and pick up a faint sheen
vec3 wetLook(vec3 lit, float pud, float sheen) {
  lit *= 1.0 - 0.16 * sheen;
  lit = mix(lit, uSkyCol * 0.75 + lit * 0.25, pud * 0.85);
  return lit;
}`;

/** Each frame: follow the look and time; `onOff` false (the lightest quality steps) turns cloud shadows off. */
export function applyAtmos(a: Atmos, t: number, fogCol: Color, onOff = true) {
  // made on first use (the textures need a browser)
  if (!ATMOS_U.uCloudMap.value) { ATMOS_U.uCloudMap.value = cloudTexture(); ATMOS_U.uPudMap.value = noiseTexture(); }
  ATMOS_U.uCloud.value = onOff ? a.cloud : 0;
  ATMOS_U.uCloudCov.value = a.cover;
  ATMOS_U.uWind.value = a.wind;
  ATMOS_U.uPuddle.value = a.puddle;
  ATMOS_U.uStorm.value = a.storm; ATMOS_U.uSkyCloud.value = a.sky;
  const f = (x: number) => x - Math.floor(x); // keep the offset small (float precision over a long session)
  ATMOS_U.uCloudOff.value.set(f(-WIND.x * t * CLOUD_SPEED / CLOUD_SCALE), f(-WIND.y * t * CLOUD_SPEED / CLOUD_SCALE));
  ATMOS_U.uSkyCol.value.copy(fogCol);
}
