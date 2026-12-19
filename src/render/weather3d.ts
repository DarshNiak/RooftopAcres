// Falling rain and snow (M14 step 1): one box of streaks / flakes that travels with the camera
// target and loops in the vertex shader, so it costs one draw call and no per-frame uploads.
import { clippable } from './clip';
import { AdditiveBlending, BufferAttribute, BufferGeometry, LineSegments, Points, ShaderMaterial, Vector3, NormalBlending, type Scene } from 'three';

const rainVert = /* glsl */`
uniform float uTime, uSize, uAmount; uniform vec3 uCentre;
attribute float aEnd; attribute float aSeed;
varying float vA;
void main() {
  vec3 p = position;
  float H = uSize * 0.7;
  // each drop loops down through the box; streak end trails behind along the fall
  float y = mod(p.y - uTime * 38.0 * (0.8 + aSeed * 0.4), H);
  vec3 w = vec3(uCentre.x + (p.x - 0.5) * uSize, uCentre.y + y, uCentre.z + (p.z - 0.5) * uSize);
  w.x += y * 0.12; // a little wind slant
  float len = clamp(uSize * 0.03, 1.6, 6.0);
  w.y += aEnd * len; w.x -= aEnd * len * 0.12;
  vA = step(aSeed, uAmount) * (0.5 + 0.35 * aEnd);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const rainFrag = /* glsl */`
varying float vA;
void main() { if (vA <= 0.0) discard; gl_FragColor = vec4(0.8, 0.86, 0.95, vA); }`;

const snowVert = /* glsl */`
uniform float uTime, uSize, uAmount, uPx; uniform vec3 uCentre;
attribute float aSeed;
varying float vA;
void main() {
  vec3 p = position;
  float H = uSize * 0.7;
  float y = mod(p.y - uTime * 2.2 * (0.7 + aSeed * 0.6), H);
  vec3 w = vec3(uCentre.x + (p.x - 0.5) * uSize, uCentre.y + y, uCentre.z + (p.z - 0.5) * uSize);
  w.x += sin(uTime * 0.7 + aSeed * 40.0) * 1.2;
  w.z += cos(uTime * 0.5 + aSeed * 23.0) * 1.0;
  vA = step(aSeed, uAmount);
  vec4 mv = viewMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPx * (0.6 + aSeed) * 120.0 / max(4.0, -mv.z);
}`;
const snowFrag = /* glsl */`
varying float vA;
void main() {
  if (vA <= 0.0) discard;
  vec2 d = gl_PointCoord - 0.5;
  float r = dot(d, d);
  if (r > 0.25) discard;
  gl_FragColor = vec4(1.0, 1.0, 1.0, (1.0 - r * 4.0) * 0.9);
}`;

export class Weather3D {
  private rain: LineSegments<BufferGeometry, ShaderMaterial>;
  private snow: Points<BufferGeometry, ShaderMaterial>;

  constructor(scene: Scene, mobile: boolean) {
    const n = mobile ? 2200 : 5000;
    // rain: two vertices per drop (head and tail)
    {
      const pos = new Float32Array(n * 6), end = new Float32Array(n * 2), seed = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        const x = Math.random(), y = Math.random() * 400, z = Math.random(), s = Math.random();
        pos.set([x, y, z, x, y, z], i * 6); end.set([0, 1], i * 2); seed.set([s, s], i * 2);
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos, 3)); g.setAttribute('aEnd', new BufferAttribute(end, 1)); g.setAttribute('aSeed', new BufferAttribute(seed, 1));
      this.rain = new LineSegments(g, clippable(new ShaderMaterial({
        vertexShader: rainVert, fragmentShader: rainFrag, transparent: true, depthWrite: false, blending: NormalBlending,
        uniforms: { uTime: { value: 0 }, uSize: { value: 100 }, uAmount: { value: 0 }, uCentre: { value: new Vector3() } },
      }), '(viewMatrix * vec4(w, 1.0)).xyz'));
    }
    {
      const m = Math.round(n * 0.8);
      const pos = new Float32Array(m * 3), seed = new Float32Array(m);
      for (let i = 0; i < m; i++) { pos.set([Math.random(), Math.random() * 400, Math.random()], i * 3); seed[i] = Math.random(); }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos, 3)); g.setAttribute('aSeed', new BufferAttribute(seed, 1));
      this.snow = new Points(g, clippable(new ShaderMaterial({
        vertexShader: snowVert, fragmentShader: snowFrag, transparent: true, depthWrite: false, blending: AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uSize: { value: 100 }, uAmount: { value: 0 }, uPx: { value: 1 }, uCentre: { value: new Vector3() } },
      }), 'mv.xyz'));
    }
    for (const o of [this.rain, this.snow]) { o.frustumCulled = false; o.visible = false; o.renderOrder = 50; scene.add(o); }
  }

  /** rain / snowfall 0..1; the box sits around the view target and scales with the zoom. */
  update(t: number, rain: number, snowfall: number, x: number, z: number, camDist: number, px: number) {
    const size = Math.min(260, Math.max(40, camDist * 0.9));
    for (const [o, amt] of [[this.rain, rain], [this.snow, snowfall]] as const) {
      o.visible = amt > 0.02;
      if (!o.visible) continue;
      const u = o.material.uniforms;
      u.uTime.value = t; u.uSize.value = size; u.uAmount.value = amt; u.uCentre.value.set(x, 0, z);
      if ('uPx' in u) u.uPx.value = px;
    }
  }
}
