// Clouds below the camera (M14 visual upgrades): zoomed right out, the camera rises above a thin
// layer of fair-weather cloud that drifts with the wind between you and the farm. The puffs come from
// the same tile as the cloud shadows (atmos.ts), shifted along the sun, so each cloud floats above
// its own shadow. Two layers at different heights give a little parallax as they slide past.
// Render-only (Math.* is fine here). cloudFade is pure (tested).
import { Color, Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3, type Scene } from 'three';
import { ATMOS_U, CLOUD_SCALE } from './atmos';

/** Layer heights above the ground (m) and how close the camera must come before each shows. */
const STORM_LIT = new Color('#565D66'), STORM_SHADE = new Color('#2C3238');
const LAYERS = [{ h: 250, from: 0.56, to: 0.36, a: 0.62 }, { h: 330, from: 0.46, to: 0.32, a: 0.4 }];

/** How much of a layer shows (0..1) for the camera's zoom and height above the ground. */
export function cloudFade(zoom: number, camH: number, layer: number): number {
  const L = LAYERS[layer];
  const z = Math.min(1, Math.max(0, (L.from - zoom) / (L.from - L.to)));
  const clear = Math.min(1, Math.max(0, (camH - L.h - 25) / 90)); // never slice through the camera
  return z * z * (3 - 2 * z) * clear;
}

const vert = /* glsl */`
varying vec2 vW; varying vec2 vUv;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xz; vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const frag = /* glsl */`
uniform sampler2D uCloudMap, uPudMap; uniform vec2 uCloudOff, uShift, uDrift; uniform float uCloudCov, uAmt;
uniform vec3 uLit, uShade;
varying vec2 vW; varying vec2 vUv;
void main() {
  vec2 g = vW + uShift; // the ground point this bit of cloud shades
  float v = texture2D(uCloudMap, g / ${CLOUD_SCALE}.0 + uCloudOff).r * 1.6;
  float n = texture2D(uPudMap, vW / 900.0 + uDrift).r;
  // only the thick cores of the shadow clouds: a few separate puffs, soft at the edges
  float lo = 1.08 - uCloudCov * 0.6;
  float d = smoothstep(lo, lo + 0.4, v + (n - 0.5) * 0.18);
  float edge = 1.0 - smoothstep(0.32, 0.5, length(vUv - 0.5));
  float a = d * uAmt * edge;
  if (a < 0.004) discard;
  // sunlit tops, a touch greyer where the cloud is thin
  gl_FragColor = vec4(mix(uShade, uLit, smoothstep(0.1, 0.9, d)), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Clouds3D {
  private layers: Mesh<PlaneGeometry, ShaderMaterial>[] = [];
  private lit = new Color(); private shade = new Color();

  constructor(scene: Scene) {
    LAYERS.forEach((_, i) => {
      const g = new PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2);
      const m = new Mesh(g, new ShaderMaterial({
        vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false, fog: false,
        uniforms: {
          uCloudMap: ATMOS_U.uCloudMap, uPudMap: ATMOS_U.uPudMap, uCloudOff: ATMOS_U.uCloudOff, uCloudCov: ATMOS_U.uCloudCov,
          uShift: { value: new Vector2() }, uDrift: { value: new Vector2() }, uAmt: { value: 0 },
          uLit: { value: new Color() }, uShade: { value: new Color() },
        },
      }));
      m.frustumCulled = false; m.visible = false; m.renderOrder = 40 + i;
      this.layers.push(m); scene.add(m);
    });
  }

  /**
   * zoom/camPos/target from the orbit camera (`on` false in the chase view or the lightest quality step);
   * sunDir toward the sun; night 0..1; overcast 0..1; fog colour for the shaded side; rain 0..1 (dark storm cloud,
   * thicker). Returns true while showing.
   */
  update(t: number, on: boolean, zoom: number, camPos: Vector3, tx: number, tz: number, sunDir: Vector3,
    night: number, overcast: number, fogCol: Color, rain = 0): boolean {
    // white tops by day, grey under a dull sky, storm-dark in rain, dim blue-grey at night
    this.lit.setRGB(1, 0.98, 0.95).lerp(fogCol, 0.25 + 0.4 * overcast).lerp(STORM_LIT, 0.8 * rain).multiplyScalar(1 - 0.8 * night);
    this.shade.copy(fogCol).multiplyScalar(0.8).lerp(STORM_SHADE, 0.8 * rain).multiplyScalar(1 - 0.6 * night);
    let any = false;
    this.layers.forEach((m, i) => {
      const f = on ? cloudFade(zoom, camPos.y, i) : 0;
      m.visible = f > 0.005;
      if (!m.visible) return;
      any = true;
      const L = LAYERS[i], u = m.material.uniforms;
      // centre the layer where the view ray crosses it; big enough to fill the screen
      const k = (camPos.y - L.h) / Math.max(1, camPos.y);
      m.position.set(camPos.x + (tx - camPos.x) * k, L.h, camPos.z + (tz - camPos.z) * k);
      const size = Math.max(300, (camPos.y - L.h) * 5);
      m.scale.set(size, 1, size);
      const sy = Math.max(0.3, sunDir.y);
      u.uShift.value.set(-sunDir.x / sy * L.h, -sunDir.z / sy * L.h);
      u.uDrift.value.set(-0.8 * t * (2 + i) / 900, -0.6 * t * (2 + i) / 900);
      u.uDrift.value.set(u.uDrift.value.x % 1, u.uDrift.value.y % 1);
      u.uAmt.value = Math.min(0.95, f * L.a * (1 + 0.45 * rain) * (1 - 0.5 * night));
      u.uLit.value.copy(this.lit); u.uShade.value.copy(this.shade);
    });
    return any;
  }
}
