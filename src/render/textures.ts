// Procedural textures (generated once at start, nothing to download) and a helper
// that teaches built-in three.js materials about world position.
import {
  CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat, RepeatWrapping, SRGBColorSpace,
  type Material, type WebGLProgramParametersWithUniforms,
} from 'three';

export let maxAniso = 4;
export function setMaxAniso(n: number) { maxAniso = n; }

function canvas(w: number, h: number) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return { c, g: c.getContext('2d')! };
}

/** Grey detail texture (0.5 = no change) for grass, soil and gravel close-ups. */
let detail: CanvasTexture | null = null;
export function detailTexture(): CanvasTexture {
  if (detail) return detail;
  const N = 256;
  const { c, g } = canvas(N, N);
  g.fillStyle = '#808080'; g.fillRect(0, 0, N, N);
  // soft blotches
  for (let i = 0; i < 260; i++) {
    const x = Math.random() * N, y = Math.random() * N, r = 6 + Math.random() * 22, v = Math.random() < 0.5 ? 0 : 255;
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gr.addColorStop(0, `rgba(${v},${v},${v},0.05)`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
      g.fillStyle = gr; g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    }
  }
  // tiny strokes (grass blades / grit)
  for (let i = 0; i < 9000; i++) {
    const x = Math.random() * N, y = Math.random() * N, v = Math.random() < 0.5 ? 60 + Math.random() * 40 : 170 + Math.random() * 50;
    g.fillStyle = `rgba(${v},${v},${v},0.35)`;
    g.fillRect(x, y, 1, 1 + Math.random() * 2);
  }
  detail = new CanvasTexture(c);
  detail.wrapS = detail.wrapT = RepeatWrapping;
  detail.anisotropy = maxAniso;
  detail.minFilter = LinearMipmapLinearFilter;
  return detail;
}

/** Smooth tiling noise (R8) used for crop blades. */
let noise: DataTexture | null = null;
export function noiseTexture(): DataTexture {
  if (noise) return noise;
  const N = 128, d = new Uint8Array(N * N);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 255;
  noise = new DataTexture(d, N, N, RedFormat);
  noise.wrapS = noise.wrapT = RepeatWrapping;
  noise.magFilter = LinearFilter; noise.minFilter = LinearFilter;
  noise.needsUpdate = true;
  return noise;
}

/** Soft tileable cloud blobs (cloud shadows drifting over the valley): brighter = more cloud. */
let clouds: CanvasTexture | null = null;
export function cloudTexture(): CanvasTexture {
  if (clouds) return clouds;
  const N = 256;
  const { c, g } = canvas(N, N);
  g.fillStyle = '#000'; g.fillRect(0, 0, N, N);
  g.globalCompositeOperation = 'lighter';
  // clusters of puffs, wrapped so the tile repeats without seams
  for (let k = 0; k < 14; k++) {
    const cx = Math.random() * N, cy = Math.random() * N;
    for (let i = 0; i < 9; i++) {
      const x = cx + (Math.random() - 0.5) * 70, y = cy + (Math.random() - 0.5) * 40, r = 14 + Math.random() * 26;
      for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
        const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        gr.addColorStop(0, 'rgba(255,255,255,0.32)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
  }
  clouds = new CanvasTexture(c);
  clouds.wrapS = clouds.wrapT = RepeatWrapping;
  return clouds;
}

/** Radial glow (headlight pools, selection rings). */
let glow: CanvasTexture | null = null;
export function glowTexture(): CanvasTexture {
  if (glow) return glow;
  const { c, g } = canvas(128, 128);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  glow = new CanvasTexture(c);
  glow.colorSpace = SRGBColorSpace;
  return glow;
}

/** Road surface tile: u across (0..1), v along (one tile = `len` metres). */
export function roadTexture(kind: 'asphalt' | 'gravel'): CanvasTexture {
  const W = 64, H = 256;
  const { c, g } = canvas(W, H);
  if (kind === 'asphalt') {
    g.fillStyle = '#5F5B57'; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 2600; i++) { const v = 70 + Math.random() * 60; g.fillStyle = `rgba(${v},${v - 3},${v - 6},0.5)`; g.fillRect(Math.random() * W, Math.random() * H, 1, 1); }
    g.fillStyle = '#D8D2C4'; g.fillRect(3, 0, 2, H); g.fillRect(W - 5, 0, 2, H);
    g.fillStyle = '#F2EAD3'; g.fillRect(W / 2 - 1, 20, 2, 90); g.fillRect(W / 2 - 1, 148, 2, 90);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, 2, H); g.fillRect(W - 2, 0, 2, H);
  } else {
    g.fillStyle = '#B4A383'; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 3800; i++) { const v = Math.random(); g.fillStyle = v < 0.5 ? 'rgba(120,100,70,0.45)' : 'rgba(230,220,195,0.45)'; g.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random(), 1 + Math.random()); }
    // wheel tracks
    g.fillStyle = 'rgba(110,92,64,0.35)'; g.fillRect(W * 0.22, 0, W * 0.12, H); g.fillRect(W * 0.66, 0, W * 0.12, H);
    g.fillStyle = 'rgba(100,140,60,0.45)'; g.fillRect(W * 0.46, 0, W * 0.08, H); // grass strip in the middle
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = maxAniso;
  return t;
}

/**
 * Patch a built-in material: adds `vWPos` (world position) and lets the caller inject
 * code at the start of `main()` in the fragment shader and after `<map_fragment>`.
 */
export function patch(m: Material, o: {
  uniforms?: Record<string, { value: unknown }>; vertPre?: string; vertMain?: string; fragPre?: string; frag?: string; replaceMap?: boolean; key: string;
  /** code after the vertex colours are applied */ fragColor?: string;
  /** code after lighting, before tone mapping and fog (changes gl_FragColor, linear) */ fragEnd?: string;
}) {
  m.onBeforeCompile = (sh: WebGLProgramParametersWithUniforms) => {
    Object.assign(sh.uniforms, o.uniforms ?? {});
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\n${o.vertPre ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vertMain ?? ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 wp4 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp4 = instanceMatrix * wp4;
        #endif
        vWPos = (modelMatrix * wp4).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\n${o.fragPre ?? ''}`)
      .replace('#include <map_fragment>', o.replaceMap ? (o.frag ?? '') : `#include <map_fragment>\n${o.frag ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${o.fragColor ?? ''}`)
      .replace('#include <tonemapping_fragment>', `${o.fragEnd ?? ''}\n#include <tonemapping_fragment>`);
  };
  m.customProgramCacheKey = () => o.key;
}
