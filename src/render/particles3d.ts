// Draws the Fx particle pool as soft GPU point sprites in the 3D world (§22.8),
// plus extra points such as the grain stream, and field glow frames.
import { clippable } from './clip';
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, Mesh, MeshBasicMaterial, Points,
  ShaderMaterial, BoxGeometry, type Scene,
} from 'three';
import type { Fx, PKind } from './fx';

const CAP = 5200;
const SHAPE: Record<PKind, number> = { dust: 0, smoke: 0, puff: 0, chaff: 1, seed: 1, confetti: 1, sparkle: 2, coin: 3, gull: 4 };

const vert = /* glsl */`
attribute float aSize; attribute float aAlpha; attribute float aShape; attribute float aRot; attribute vec3 aColor;
uniform float uScale;
varying float vAlpha; varying float vShape; varying float vRot; varying vec3 vColor;
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp(aSize * uScale / -mvPosition.z, 1.5, 256.0);
  vAlpha = aAlpha; vShape = aShape; vRot = aRot; vColor = aColor;
  #include <fog_vertex>
}`;
const frag = /* glsl */`
varying float vAlpha; varying float vShape; varying float vRot; varying vec3 vColor;
uniform float uLight;
#include <fog_pars_fragment>
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float c = cos(vRot), s = sin(vRot);
  vec2 r = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  float a = 0.0; vec3 col = vColor * uLight;
  if (vShape < 0.5) {            // soft puff
    a = smoothstep(1.0, 0.15, length(p));
  } else if (vShape < 1.5) {     // flake
    a = step(abs(r.x), 0.85) * step(abs(r.y), 0.42);
  } else if (vShape < 2.5) {     // four-point sparkle (unlit, glowing)
    float d = abs(p.x) * abs(p.y) * 18.0 + length(p) * 0.9;
    a = smoothstep(1.0, 0.2, d); col = vColor * 1.6;
  } else if (vShape < 3.5) {     // spinning coin
    vec2 q = vec2(p.x / max(abs(c), 0.15), p.y);
    float d = length(q);
    a = step(d, 0.9);
    col = mix(vColor, vColor * 0.62, smoothstep(0.6, 0.9, d)) * uLight;
  } else {                       // gull: a white "v"
    float y = p.y - (abs(p.x) * -0.5 + 0.15);
    a = step(abs(y), 0.16) * step(abs(p.x), 0.95);
    col = mix(vec3(1.0), vec3(0.45), step(0.78, abs(p.x))) * uLight;
  }
  a *= vAlpha;
  if (a < 0.02) discard;
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export interface ExtraPoint { x: number; y: number; z: number; size: number; color: Color; alpha: number }

export class Particles3D {
  private geo = new BufferGeometry();
  private pos = new Float32Array(CAP * 3);
  private col = new Float32Array(CAP * 3);
  private size = new Float32Array(CAP);
  private alpha = new Float32Array(CAP);
  private shape = new Float32Array(CAP);
  private rot = new Float32Array(CAP);
  readonly mat: ShaderMaterial;
  private glows = new Group();
  private glowPool: Mesh[] = [];
  private c = new Color();

  constructor(scene: Scene) {
    const add = (name: string, a: Float32Array, n: number) => { const b = new BufferAttribute(a, n); b.setUsage(DynamicDrawUsage); this.geo.setAttribute(name, b); };
    add('position', this.pos, 3); add('aColor', this.col, 3); add('aSize', this.size, 1); add('aAlpha', this.alpha, 1); add('aShape', this.shape, 1); add('aRot', this.rot, 1);
    this.mat = clippable(new ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false, fog: true,
      uniforms: { uScale: { value: 800 }, uLight: { value: 1 }, fogColor: { value: new Color() }, fogNear: { value: 1 }, fogFar: { value: 2000 } },
    }));
    const pts = new Points(this.geo, this.mat);
    pts.frustumCulled = false;
    pts.renderOrder = 5;
    scene.add(pts, this.glows);
  }

  /** Rebuild the point buffers from the pool. `pxScale` = screen px per metre at distance 1. */
  update(fx: Fx, extra: ExtraPoint[], pxScale: number, light: number, fog: { color: Color; near: number; far: number }) {
    let n = 0;
    const put = (x: number, y: number, z: number, sz: number, c: Color, a: number, sh: number, r: number) => {
      if (n >= CAP) return;
      this.pos[n * 3] = x; this.pos[n * 3 + 1] = z; this.pos[n * 3 + 2] = y;
      this.col[n * 3] = c.r; this.col[n * 3 + 1] = c.g; this.col[n * 3 + 2] = c.b;
      this.size[n] = sz; this.alpha[n] = a; this.shape[n] = sh; this.rot[n] = r;
      n++;
    };
    for (const p of fx.ps) {
      if (p.delay > 0) continue;
      const f = p.life / p.max;
      this.c.set(p.c);
      switch (p.k) {
        case 'dust': case 'puff':
          put(p.x, p.y, p.z + 0.2, p.size * 2 * (1 + f * 1.8), this.c, (1 - f) * (p.k === 'dust' ? 0.5 : 0.55), 0, 0); break;
        // exhaust: thin, light wisps (they hang right in front of the chase camera)
        case 'smoke': put(p.x, p.y, p.z + 0.2, p.size * 1.3 * (1 + f * 1.4), this.c, (1 - f) * (1 - f) * 0.32, 0, 0); break;
        case 'chaff': case 'seed': put(p.x, p.y, p.z, p.size * 1.2, this.c, 1 - f * 0.6, 1, p.rot); break;
        case 'sparkle': put(p.x, p.y, p.z, p.size * 3.2, this.c, Math.sin(f * Math.PI), 2, 0); break;
        case 'coin': put(p.x, p.y, p.z, p.size * 2, this.c, 1, 3, p.rot); break;
        case 'confetti': put(p.x, p.y, p.z, p.size * 2, this.c, 1 - Math.max(0, f - 0.7) / 0.3, 1, p.rot); break;
        case 'gull': {
          const flap = p.z > 0.3 ? Math.sin(fx.time * 14 + p.rot) : -0.3;
          put(p.x, p.y, p.z + flap * 0.15, p.size * 1.5, this.c, Math.min(1, (1 - f) * 4), 4, 0);
          // soft shadow under the gull
          this.c.setRGB(0.1, 0.12, 0.08);
          put(p.x, p.y, 0.15, p.size * 1.6, this.c, 0.18 * Math.min(1, (1 - f) * 4), 0, 0);
          break;
        }
      }
    }
    for (const e of extra) put(e.x, e.y, e.z, e.size, e.color, e.alpha, 1, (e.x * 7.1) % 6.28);
    this.geo.setDrawRange(0, n);
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha', 'aShape', 'aRot']) {
      const a = this.geo.attributes[name] as BufferAttribute;
      a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true;
    }
    const u = this.mat.uniforms;
    u.uScale.value = pxScale; u.uLight.value = light;
    u.fogColor.value.copy(fog.color); u.fogNear.value = fog.near; u.fogFar.value = fog.far;

    // field glows: a bright frame that grows and fades around the field
    let gi = 0;
    for (const g of fx.glows) {
      const f = g.t / g.max, pad = 1 + f * 4, r = g.r;
      const parts: [number, number, number, number][] = [
        [r.x + r.w / 2, r.y - pad, r.w + pad * 2, 0.6], [r.x + r.w / 2, r.y + r.h + pad, r.w + pad * 2, 0.6],
        [r.x - pad, r.y + r.h / 2, 0.6, r.h + pad * 2], [r.x + r.w + pad, r.y + r.h / 2, 0.6, r.h + pad * 2],
      ];
      for (const [cx, cy, w, h] of parts) {
        let m = this.glowPool[gi];
        if (!m) {
          m = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false }));
          this.glowPool.push(m); this.glows.add(m);
        }
        m.visible = true;
        m.position.set(cx, 0.6, cy);
        m.scale.set(w + (1 - f) * 0.6, 0.5 + (1 - f) * 1.2, h + (1 - f) * 0.6);
        (m.material as MeshBasicMaterial).color.set(g.c);
        (m.material as MeshBasicMaterial).opacity = (1 - f) * 0.75;
        gi++;
      }
    }
    for (; gi < this.glowPool.length; gi++) this.glowPool[gi].visible = false;
  }
}
