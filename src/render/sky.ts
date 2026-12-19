// Sky dome, sun / moon light, hemisphere fill and fog, all driven by the game clock (§22.7).
import {
  BackSide, Color, DirectionalLight, Fog, HemisphereLight, Mesh, ShaderMaterial, SphereGeometry, Vector3, type Scene,
} from 'three';
import { ATMOS_U } from './atmos';
import { SUNRISE, SUNSET, sunElevation } from '../data/daylight';

interface Look { sun: string; sunI: number; sky: string; gnd: string; hemiI: number; top: string; hor: string; fog: string; exp: number }
const DAY: Look = { sun: '#FFF3DE', sunI: 2.7, sky: '#D6ECFF', gnd: '#86A45C', hemiI: 1.25, top: '#4FA6EA', hor: '#D3ECFA', fog: '#CFE5F3', exp: 1.0 };
const GOLD: Look = { sun: '#FFAE62', sunI: 2.1, sky: '#FFD7B0', gnd: '#8A8350', hemiI: 0.95, top: '#5D8FCF', hor: '#FFC48C', fog: '#F0C9A2', exp: 1.0 };
const NIGHT: Look = { sun: '#A9BEFF', sunI: 0.85, sky: '#4A5E9C', gnd: '#26324A', hemiI: 0.8, top: '#08112A', hor: '#22355F', fog: '#1A2847', exp: 1.15 };

const ca = new Color(), cb = new Color();
function mixHex(a: string, b: string, t: number, out: Color) { return out.copy(ca.set(a)).lerp(cb.set(b), t); }
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export interface DayState {
  sunDir: Vector3; sun: Color; sunI: number; sky: Color; gnd: Color; hemiI: number; top: Color; hor: Color; fog: Color;
  /** 0 day … 1 full night (lamps, headlights, windows) */
  night: number; exposure: number;
  /** whole-frame multiply grade (white = none): warm at golden hour, blue at night */
  grade: Color;
}

/** Light and colours for a minute of the day. */
export function dayState(minute: number): DayState {
  // long days, short nights (src/data/daylight.ts): the sun rises and sets smoothly, so dusk fades over about an hour
  const f = (minute - SUNRISE) / (SUNSET - SUNRISE);
  const e = sunElevation(minute); // degrees
  const az = (-105 + 210 * Math.min(1, Math.max(0, f))) * Math.PI / 180; // east → south → west
  const dayT = smooth(6, 24, e), duskT = smooth(-12, 5, e);
  const pick = (k: keyof Look, out: Color) => {
    mixHex(NIGHT[k] as string, GOLD[k] as string, duskT, out);
    return out.lerp(ca.set(DAY[k] as string), dayT);
  };
  const num = (k: 'sunI' | 'hemiI' | 'exp') => NIGHT[k] + (GOLD[k] - NIGHT[k]) * duskT + (DAY[k] - (NIGHT[k] + (GOLD[k] - NIGHT[k]) * duskT)) * dayT;
  // light direction: the sun when up, otherwise a high moon from the south-west
  const el = Math.max(e, 0) * Math.PI / 180;
  const le = Math.max(el, 0.33);
  const sunDir = duskT > 0.02
    ? new Vector3(Math.sin(az) * Math.cos(le), Math.sin(le), Math.cos(az) * Math.cos(le))
    : new Vector3(-0.35, 0.8, 0.45);
  return {
    sunDir: sunDir.normalize(), sun: pick('sun', new Color()), sunI: num('sunI'), sky: pick('sky', new Color()), gnd: pick('gnd', new Color()),
    hemiI: num('hemiI'), top: pick('top', new Color()), hor: pick('hor', new Color()), fog: pick('fog', new Color()),
    night: 1 - smooth(-10, 4, e), exposure: num('exp'),
    grade: new Color('#FFFFFF').lerp(ca.set('#FFC796'), (1 - dayT) * duskT * 0.55).lerp(cb.set('#8394CC'), 1 - duskT),
  };
}

const skyVert = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;
const skyFrag = /* glsl */`
uniform vec3 uTop; uniform vec3 uHor; uniform vec3 uSunCol; uniform vec3 uSunDir; uniform float uNight;
uniform sampler2D uCloudMap; uniform vec2 uCloudOff; uniform float uCloudCov, uStorm, uSkyCloud;
varying vec3 vDir;
float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(uHor, uTop, pow(h, 0.55));
  float s = max(dot(d, uSunDir), 0.0);
  col += uSunCol * (pow(s, 600.0) * 3.0 + pow(s, 18.0) * 0.35) * (1.0 - uNight * 0.85);
  // weather clouds (v0.63): the same drifting puff tile as the cloud shadows, spread over the sky; more of them
  // the harder it rains, and darker: light grey in drizzle, near-black storm cloud in a downpour
  if (uSkyCloud > 0.003 && d.y > 0.0) {
    vec2 p = d.xz / (d.y + 0.12) * 0.55 + uCloudOff * 3.0;
    float v = texture2D(uCloudMap, p).r * 1.1 + texture2D(uCloudMap, p * 2.3 + 0.41).r * 0.6;
    float lo = 1.15 - uCloudCov * 0.95;
    float c = smoothstep(lo, lo + 0.45, v) * smoothstep(0.0, 0.12, d.y) * uSkyCloud;
    vec3 lit = mix(vec3(0.80, 0.82, 0.85), vec3(0.17, 0.19, 0.22), uStorm), dark = lit * (0.72 - 0.2 * uStorm);
    vec3 cc = mix(lit, dark, smoothstep(0.4, 1.4, v)) * (1.0 - 0.85 * uNight);
    col = mix(col, cc, clamp(c, 0.0, 0.97));
  }
  // stars at night
  vec3 q = floor(d * 380.0);
  float st = step(0.9965, hash(q)) * smoothstep(0.05, 0.4, h) * uNight;
  col += vec3(st) * 0.9;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export class Sky {
  readonly sun = new DirectionalLight('#ffffff', 2.5);
  readonly hemi = new HemisphereLight('#ffffff', '#88aa55', 1.2);
  readonly fog = new Fog('#cfe5f3', 600, 2400);
  private dome: Mesh<SphereGeometry, ShaderMaterial>;
  state: DayState = dayState(720);

  constructor(scene: Scene, mobile: boolean) {
    const sz = mobile ? 2048 : 4096;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(sz, sz);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.radius = 3;
    scene.add(this.sun, this.sun.target, this.hemi);
    scene.fog = this.fog;
    this.dome = new Mesh(new SphereGeometry(1, 32, 16), new ShaderMaterial({
      vertexShader: skyVert, fragmentShader: skyFrag, side: BackSide, depthWrite: false, depthTest: false, fog: false,
      uniforms: { uTop: { value: new Color() }, uHor: { value: new Color() }, uSunCol: { value: new Color() }, uSunDir: { value: new Vector3() }, uNight: { value: 0 },
        uCloudMap: ATMOS_U.uCloudMap, uCloudOff: ATMOS_U.uCloudOff, uCloudCov: ATMOS_U.uCloudCov, uStorm: ATMOS_U.uStorm, uSkyCloud: ATMOS_U.uSkyCloud },
    }));
    this.dome.renderOrder = -10;
    this.dome.frustumCulled = false;
    scene.add(this.dome);
  }

  /** The sky dome: hidden in the headset's passthrough mode, where your room is the sky. */
  set domeShown(v: boolean) { this.dome.visible = v; }
  /** Sun shadow detail (quality ladder): a new size frees the old map; no shader rebuild. */
  setShadowSize(n: number) {
    const sh = this.sun.shadow;
    if (sh.mapSize.x === n) return;
    sh.mapSize.set(n, n);
    if (sh.map) { sh.map.dispose(); (sh as { map: unknown }).map = null; }
  }
  /** Update for the clock; place the shadow box around the view target. */
  update(minute: number, tx: number, ty: number, camPos: Vector3, viewRadius: number, look?: { overcast: number; fog: number; snow: number; rain?: number }, nightLift = 0) {
    const s = this.state = dayState(minute);
    // Settings → Night darkness (§26): lighter nights lift the light and drop the blue tint; `night` itself stays,
    // so lamps, headlights, windows and the night music still come on
    if (nightLift > 0) {
      const k = nightLift * s.night;
      s.hemiI *= 1 + 0.9 * k; s.sunI *= 1 + 0.5 * k; s.exposure *= 1 + 0.45 * k;
      s.grade.lerp(ca.set('#FFFFFF'), 0.65 * k);
    }
    if (look) {
      // weather (M14): grey sky and weaker sun when overcast; snow brightens the bounce light
      const o = look.overcast, dim = 1 - s.night * 0.85, g = Math.max(o, look.fog * 0.8);
      s.sunI *= 1 - 0.65 * o;
      s.hemiI *= 1 + 0.12 * o;
      s.top.lerp(ca.set('#8E99A6').multiplyScalar(dim), 0.75 * g);
      s.hor.lerp(cb.set('#B9C1C9').multiplyScalar(dim), 0.6 * g);
      s.fog.lerp(cb, 0.7 * g);
      s.sky.lerp(cb, 0.35 * g);
      s.sun.lerp(cb.set('#E6EBF0'), 0.5 * o);
      s.gnd.lerp(ca.set('#E8EEF5').multiplyScalar(dim), 0.55 * look.snow);
      // a dull, cooler picture under a grey sky
      s.grade.lerp(ca.set('#8E99A8'), 0.5 * o);
      // rain: storm clouds close in, darker the harder it rains
      const r = Math.min(1, Math.max(0, look.rain ?? 0));
      if (r > 0) {
        s.sunI *= 1 - 0.3 * r;
        s.top.lerp(ca.set('#454D57').multiplyScalar(dim), 0.65 * r);
        s.hor.lerp(cb.set('#747C86').multiplyScalar(dim), 0.5 * r);
        s.fog.lerp(cb, 0.4 * r);
        s.grade.lerp(ca.set('#7C8592'), 0.3 * r);
      }
    }
    this.sun.color.copy(s.sun); this.sun.intensity = s.sunI;
    this.hemi.color.copy(s.sky); this.hemi.groundColor.copy(s.gnd); this.hemi.intensity = s.hemiI;
    this.fog.color.copy(s.hor).lerp(s.fog, 0.5);
    // shadows cover the area around the target; snapped to texels so they do not shimmer while panning
    const r = Math.min(320, Math.max(40, viewRadius));
    const cam = this.sun.shadow.camera;
    cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r; cam.near = 1; cam.far = 900;
    cam.updateProjectionMatrix();
    const texel = (2 * r) / this.sun.shadow.mapSize.x;
    const sx = Math.round(tx / texel) * texel, sy = Math.round(ty / texel) * texel;
    this.sun.target.position.set(sx, 0, sy);
    this.sun.position.set(sx + s.sunDir.x * 400, s.sunDir.y * 400, sy + s.sunDir.z * 400);
    this.sun.target.updateMatrixWorld();
    const u = this.dome.material.uniforms;
    u.uTop.value.copy(s.top); u.uHor.value.copy(s.hor); u.uSunCol.value.copy(s.sun); u.uSunDir.value.copy(s.sunDir); u.uNight.value = s.night;
    this.dome.position.copy(camPos);
    this.dome.scale.setScalar(3000);
  }
}
