// Premium look (M14 visual pass): optional screen effects, each with its own switch in ⚙️ Settings.
//   ao    soft shading where things meet (from the depth buffer, no extra scene pass)
//   bloom bright lamps, windows, sun glints and sunsets glow
//   grade a gentle cinematic colour grade and vignette
//   tilt  "miniature" tilt-shift blur at the top and bottom of the screen
//   drops raindrops on the screen while it rains (raindrops.ts): little lenses that bend the picture
// With every effect off (or on the lightest quality steps) the scene is drawn straight to the screen as before.
// The scene goes into one off-screen image (with depth); glow and blur work at a quarter of the size, so they
// cost little; one full-size pass puts it all together, then tone mapping and the existing day grade.
import {
  Camera, Color, DepthTexture, HalfFloatType, LinearFilter, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial,
  UnsignedIntType, Vector2, Vector3, WebGLRenderTarget, type PerspectiveCamera, type WebGLRenderer,
} from 'three';

import { gradeOf } from './grades';
import { DROPS_GLSL, dropLight } from './raindrops';

/** `drops`: how wet the screen is (0 dry … 1 pouring); `still`: Reduce motion, the drops don't slide */
export interface PostFx { ao: boolean; bloom: boolean; grade: boolean; tilt: boolean; look?: string; drops?: number; still?: boolean }
export const anyFx = (f: PostFx) => f.ao || f.bloom || f.grade || f.tilt || (f.drops ?? 0) > 0;

const quadVert = /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const downFrag = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
void main() {
  // 4 bilinear taps = a 4×4 box: a smooth quarter-size copy
  vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  gl_FragColor = vec4(c * 0.25, 1.0);
}`;
const brightFrag = /* glsl */`
uniform sampler2D tSrc; uniform float uThr; varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb;
  float l = max(c.r, max(c.g, c.b));
  gl_FragColor = vec4(c * smoothstep(uThr, uThr + 0.5, l), 1.0);
}`;
const blurFrag = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
void main() {
  // 9-tap gaussian in 5 bilinear fetches
  vec3 c = texture2D(tSrc, vUv).rgb * 0.227;
  c += (texture2D(tSrc, vUv + uDir * 1.385).rgb + texture2D(tSrc, vUv - uDir * 1.385).rgb) * 0.316;
  c += (texture2D(tSrc, vUv + uDir * 3.231).rgb + texture2D(tSrc, vUv - uDir * 3.231).rgb) * 0.070;
  gl_FragColor = vec4(c, 1.0);
}`;
const finalFrag = /* glsl */`
#include <packing>
uniform sampler2D tScene, tDepth, tBloom, tSoft, tQuarter;
uniform vec2 uTexel; uniform float uNear, uFar, uProjY;
uniform float uDrops, uDropT, uDropSlide, uDropLight, uDropK;
uniform float uAo, uBloom, uGrade, uTilt, uNight;
uniform vec3 uDayGrade;
uniform float uSat, uCon, uLift, uVig; uniform vec3 uShadowT, uLightT;
varying vec2 vUv;
float viewZ(vec2 uv) { return -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, uNear, uFar); }
${DROPS_GLSL}
void main() {
  // ---- raindrops on the glass: each drop is a little lens, it shows the farm behind it from its far side, upside
  // down and soft; the rest of the effects then work on that bent picture
  vec2 uv = vUv; float dm = 0.0; vec4 dr = vec4(0.0);
  if (uDrops > 0.0) {
    dr = drops(gl_FragCoord.xy * uDropK, uDropT, uDropSlide, uDrops);
    dm = dr.w * smoothstep(0.0, 0.12, uDrops);
    uv = clamp(vUv - dr.xy * dr.z * 1.6 * dm * uTexel / uDropK, 0.0, 1.0);
  }
  vec3 c = texture2D(tScene, uv).rgb;
  if (dm > 0.0) c = mix(c, texture2D(tQuarter, uv).rgb, 0.55 * dm);
  // ---- soft shading where things meet: pairs of opposite neighbours; on a flat surface their inverse depths
  // average to this point's, in a crease (a wall on the ground, a machine on the yard) the pair sits nearer
  if (uAo > 0.0) {
    float z = viewZ(uv);
    if (z < uFar * 0.9) {
      float rad = clamp(2.4 * uProjY / z, 3.0, 36.0); // ~1.2 m on screen, in pixels
      float occ = 0.0;
      float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); // per-pixel twist: noise, not bands
      for (int i = 0; i < 6; i++) {
        float a = float(i) * 0.5236 + jit * 0.5236, r = 0.3 + 0.7 * fract(float(i) / 6.0 + jit);
        vec2 o = vec2(cos(a), sin(a)) * rad * r * uTexel;
        float za = viewZ(uv + o), zb = viewZ(uv - o);
        float mid = 2.0 / (1.0 / za + 1.0 / zb);
        float d = z - mid;                             // > 0: a crease
        float near = 1.0 - smoothstep(1.0, 3.0, max(abs(z - za), abs(z - zb))); // not across a big depth jump
        occ += smoothstep(0.03, 0.35, d) * near;
      }
      c *= 1.0 - uAo * 0.5 * clamp(occ / 6.0 * 1.5, 0.0, 1.0);
    }
  }
  // ---- miniature: sharp band across the middle, soft towards the top and bottom
  if (uTilt > 0.0) {
    float band = smoothstep(0.18, 0.46, abs(vUv.y - 0.52));
    c = mix(c, texture2D(tSoft, uv).rgb, band * uTilt);
  }
  // ---- glow
  if (uBloom > 0.0) c += texture2D(tBloom, uv).rgb * uBloom * (0.6 + 0.6 * uNight);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // ---- colour grade (after tone mapping, on screen colours)
  vec3 g = gl_FragColor.rgb;
  if (uGrade > 0.0) {
    float l = dot(g, vec3(0.2126, 0.7152, 0.0722));
    vec3 graded = mix(vec3(l), g, uSat);                           // colour
    graded = (graded - 0.5) * uCon + 0.5;                          // contrast
    graded *= mix(uShadowT, uLightT, smoothstep(0.2, 0.85, l));    // tint the shadows and the light
    graded = uLift + graded * (1.0 - uLift);                       // faded blacks
    vec2 q = vUv - 0.5;
    graded *= 1.0 - uVig * smoothstep(0.25, 0.85, dot(q, q) * 2.2); // vignette
    g = mix(g, graded, uGrade);
  }
  // ---- the drops' dark rims and a glint of sky at the top of each
  if (dm > 0.0) {
    g *= 1.0 - 0.32 * smoothstep(0.45, 1.0, length(dr.xy)) * dm;
    float gl = smoothstep(0.42, 0.0, length(dr.xy - vec2(-0.32, 0.38)));
    g += vec3(0.92, 0.96, 1.0) * gl * gl * uDropLight * dm;
  }
  gl_FragColor = vec4(clamp(g, 0.0, 1.0) * uDayGrade, 1.0);
}`;

const quad = new PlaneGeometry(2, 2);
const mat = (frag: string, uniforms: Record<string, { value: unknown }>, tone = false) =>
  new ShaderMaterial({ vertexShader: quadVert, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: tone });

export class Post {
  private scene: WebGLRenderTarget;
  private q = [0, 1, 2, 3].map(() => new WebGLRenderTarget(1, 1, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false }));
  private s = new Scene();
  private cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mesh = new Mesh(quad);
  private down = mat(downFrag, { tSrc: { value: null }, uTexel: { value: new Vector2() } });
  private bright = mat(brightFrag, { tSrc: { value: null }, uThr: { value: 1.25 } });
  private blur = mat(blurFrag, { tSrc: { value: null }, uDir: { value: new Vector2() } });
  private fin = mat(finalFrag, {
    tScene: { value: null }, tDepth: { value: null }, tBloom: { value: null }, tSoft: { value: null }, tQuarter: { value: null },
    uDrops: { value: 0 }, uDropT: { value: 0 }, uDropSlide: { value: 0 }, uDropLight: { value: 0 }, uDropK: { value: 1 },
    uTexel: { value: new Vector2() }, uNear: { value: 1 }, uFar: { value: 4000 }, uProjY: { value: 1 },
    uAo: { value: 0 }, uBloom: { value: 0 }, uGrade: { value: 0 }, uTilt: { value: 0 }, uNight: { value: 0 }, uDayGrade: { value: new Color(1, 1, 1) },
    uSat: { value: 1 }, uCon: { value: 1 }, uLift: { value: 0 }, uVig: { value: 0 }, uShadowT: { value: new Vector3(1, 1, 1) }, uLightT: { value: new Vector3(1, 1, 1) },
  }, true);
  private w = 0; private h = 0;
  /** raindrops: when the last frame was drawn, and how far the sliding drops have slid (seconds) */
  private last = 0; private slideT = 0;

  constructor(private r: WebGLRenderer, samples: number) {
    this.scene = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples, depthTexture: new DepthTexture(1, 1, UnsignedIntType) });
    this.mesh.frustumCulled = false;
    this.s.add(this.mesh);
  }

  private size() {
    const v = this.r.getDrawingBufferSize(new Vector2());
    if (v.x === this.w && v.y === this.h) return;
    this.w = v.x; this.h = v.y;
    this.scene.setSize(v.x, v.y);
    const qw = Math.max(1, Math.round(v.x / 4)), qh = Math.max(1, Math.round(v.y / 4));
    for (const t of this.q) t.setSize(qw, qh);
  }
  private pass(m: ShaderMaterial, to: WebGLRenderTarget | null) {
    this.mesh.material = m;
    this.r.setRenderTarget(to);
    this.r.render(this.s, this.cam);
  }

  /** Draw the scene with the chosen effects. `dayGrade` is the day's screen tint (sRGB), `night` 0..1. */
  render(scene: Scene, camera: Camera, fx: PostFx, dayGrade: Color, night: number) {
    this.size();
    const r = this.r;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    const [q0, q1, q2, q3] = this.q;
    const qt = new Vector2(1 / q0.width, 1 / q0.height);
    const drops = fx.drops ?? 0;
    if (fx.bloom || fx.tilt || drops > 0) {
      this.down.uniforms.tSrc.value = this.scene.texture;
      (this.down.uniforms.uTexel.value as Vector2).set(1 / this.w, 1 / this.h);
      this.pass(this.down, q0);
    }
    if (fx.bloom) {
      this.bright.uniforms.tSrc.value = q0.texture;
      this.pass(this.bright, q1);
      this.blur.uniforms.tSrc.value = q1.texture; (this.blur.uniforms.uDir.value as Vector2).set(qt.x, 0); this.pass(this.blur, q2);
      this.blur.uniforms.tSrc.value = q2.texture; (this.blur.uniforms.uDir.value as Vector2).set(0, qt.y); this.pass(this.blur, q1);
    }
    if (fx.tilt) {
      this.blur.uniforms.tSrc.value = q0.texture; (this.blur.uniforms.uDir.value as Vector2).set(qt.x * 1.5, 0); this.pass(this.blur, q2);
      this.blur.uniforms.tSrc.value = q2.texture; (this.blur.uniforms.uDir.value as Vector2).set(0, qt.y * 1.5); this.pass(this.blur, q3);
    }
    const u = this.fin.uniforms;
    const pc = camera as PerspectiveCamera;
    u.tScene.value = this.scene.texture; u.tDepth.value = this.scene.depthTexture;
    u.tBloom.value = q1.texture; u.tSoft.value = q3.texture;
    (u.uTexel.value as Vector2).set(1 / this.w, 1 / this.h);
    u.uNear.value = pc.near; u.uFar.value = pc.far;
    u.uProjY.value = pc.projectionMatrix.elements[5] * this.h / 2;
    u.uAo.value = fx.ao ? 1 : 0; u.uBloom.value = fx.bloom ? 0.55 : 0; u.uGrade.value = fx.grade ? 1 : 0; u.uTilt.value = fx.tilt ? 1 : 0;
    u.uNight.value = night;
    const gr = gradeOf(fx.look);
    u.uSat.value = gr.sat; u.uCon.value = gr.con; u.uLift.value = gr.lift; u.uVig.value = gr.vig;
    (u.uShadowT.value as Vector3).set(...gr.shadow); (u.uLightT.value as Vector3).set(...gr.light);
    (u.uDayGrade.value as Color).copy(dayGrade);
    // raindrops: their own clocks, wrapped so they keep their precision on phones through long sessions
    const now = performance.now() / 1000, dt = this.last ? Math.min(0.1, now - this.last) : 0;
    this.last = now;
    if (!fx.still) this.slideT = (this.slideT + dt) % 1800;
    u.uDrops.value = drops; u.tQuarter.value = q0.texture;
    u.uDropT.value = now % 1800; u.uDropSlide.value = this.slideT; u.uDropLight.value = dropLight(night);
    u.uDropK.value = 1 / Math.min(this.w, this.h);
    this.pass(this.fin, null);
  }

  dispose() { this.scene.dispose(); for (const t of this.q) t.dispose(); }
}
