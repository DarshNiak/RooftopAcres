// Valley ground (§4.2 in 3D): a flat playable valley with rolling hills beyond the
// map edge, a soft macro colour texture, detail texture close up, real road ribbons,
// a bridge, and an animated river and ponds.
import { clippable } from './clip';
import { SEASON_U } from './seasonlook';
import { ATMOS_U, CLOUD_GLSL, PUDDLE_GLSL } from './atmos';
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, Group, Mesh, MeshLambertMaterial, PlaneGeometry,
  ShaderMaterial, SRGBColorSpace, UniformsLib, UniformsUtils, Vector3, type Scene, BoxGeometry, CylinderGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BRIDGES, FIELDS, MAP_SIZE, PASTURES, PONDS, POIS, RIVER, ROADS, type Pt } from '../data/map';
import { PAL } from './palette';
import { detailTexture, maxAniso, patch, roadTexture } from './textures';
import { generateTrees } from './objects';

const M = MAP_SIZE;
const RIM = 30; // flat margin outside the map before hills rise

function vnoise(x: number, y: number) {
  return Math.sin(x * 0.011 + Math.sin(y * 0.007) * 2) * 0.5 + Math.sin(y * 0.013 + x * 0.004) * 0.35 + Math.sin((x + y) * 0.023) * 0.15;
}
/** Ground height (m): 0 inside the valley, hills outside. */
export function heightAt(x: number, y: number): number {
  const ox = Math.max(-x, x - M, 0), oy = Math.max(-y, y - M, 0);
  const out = Math.hypot(ox, oy) - RIM;
  if (out <= 0) return 0;
  const t = Math.min(1, out / 260);
  const s = t * t * (3 - 2 * t);
  return s * (38 + vnoise(x, y) * 26) + Math.max(0, out - 260) * 0.05;
}

/** Smooth a polyline with Catmull-Rom (for the river). */
export function smoothLine(pts: Pt[], seg = 8): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 0; s < seg; s++) {
      const t = s / seg, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** A flat ribbon along a polyline (v runs along in metres / tile). */
function ribbon(pts: Pt[], width: number, y: number | ((x: number, z: number) => number), tile: number): BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let along = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    // miter so corners keep their width
    let mx = -dy, my = dx, scale = 1;
    if (i > 0 && i < pts.length - 1) {
      const d0x = p[0] - a[0], d0y = p[1] - a[1], l0 = Math.hypot(d0x, d0y) || 1;
      const n0x = -d0y / l0, n0y = d0x / l0;
      scale = 1 / Math.max(0.5, mx * n0x + my * n0y);
    }
    mx *= scale; my *= scale;
    if (i > 0) along += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    for (const s of [-1, 1]) {
      const x = p[0] + mx * width / 2 * s, z = p[1] + my * width / 2 * s;
      pos.push(x, typeof y === 'number' ? y : y(x, z), z);
      uv.push(s < 0 ? 0 : 1, along / tile);
    }
    if (i > 0) { const k = (i - 1) * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Soft macro colour of the valley floor, 1 px per metre. */
function macroTexture(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = M; c.height = M;
  const g = c.getContext('2d')!;
  g.fillStyle = PAL.grass; g.fillRect(0, 0, M, M);
  // large soft patches of lighter / darker grass
  for (let i = 0; i < 1100; i++) {
    const x = Math.random() * M, y = Math.random() * M, r = 8 + Math.random() * 40;
    const col = Math.random() < 0.5 ? '98,170,68' : '150,210,112';
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${col},0.42)`); gr.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // soft shade under every tree (cheap ambient occlusion)
  for (const t of generateTrees()) {
    const r = 3.2 * t.size * 1.45;
    const gr = g.createRadialGradient(t.x, t.y, 0, t.x, t.y, r);
    gr.addColorStop(0, 'rgba(40,80,30,0.45)'); gr.addColorStop(1, 'rgba(40,80,30,0)');
    g.fillStyle = gr; g.fillRect(t.x - r, t.y - r, r * 2, r * 2);
  }
  // forest floor along the north edge
  const fg = g.createLinearGradient(0, 0, 0, 44);
  fg.addColorStop(0, 'rgba(70,120,50,0.9)'); fg.addColorStop(1, 'rgba(70,120,50,0)');
  g.fillStyle = fg; g.fillRect(0, 0, M, 44);
  // river banks and pond shores
  g.lineCap = 'round'; g.lineJoin = 'round';
  const river = smoothLine(RIVER.pts);
  const stroke = (w: number, col: string) => { g.beginPath(); river.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.strokeStyle = col; g.lineWidth = w; g.stroke(); };
  stroke(RIVER.width + 14, 'rgba(120,170,80,0.6)');
  stroke(RIVER.width + 6, '#C9B88E');
  for (const p of PONDS) {
    g.fillStyle = '#C9B88E'; g.beginPath(); g.ellipse(p.x, p.y, p.rx + 3, p.ry + 3, 0, 0, Math.PI * 2); g.fill();
  }
  // road shoulders (the asphalt itself is a mesh)
  for (const r of ROADS) {
    g.beginPath(); r.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.strokeStyle = 'rgba(150,135,100,0.55)'; g.lineWidth = r.width + 3; g.stroke();
  }
  // farmyard / co-op gravel, town paving
  for (const p of POIS) {
    const r = p.rect;
    g.fillStyle = p.kind === 'town' ? PAL.paving : PAL.gravel;
    g.beginPath(); g.roundRect(r.x, r.y, r.w, r.h, 6); g.fill();
    g.strokeStyle = 'rgba(140,120,90,0.5)'; g.lineWidth = 2; g.stroke();
  }
  for (const p of PASTURES) { g.fillStyle = PAL.pasture; g.fillRect(p.rect.x, p.rect.y, p.rect.w, p.rect.h); }
  // bare soil under every field (no frame round it: the meadow runs right up to the field)
  for (const f of FIELDS) {
    const r = f.rect;
    g.fillStyle = '#7A6040'; g.fillRect(r.x, r.y, r.w, r.h);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = maxAniso;
  return t;
}

const waterVert = /* glsl */`
varying vec2 vUv; varying vec3 vW;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vec4 mvPosition = viewMatrix * w;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const waterFrag = /* glsl */`
uniform float uTime; uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uSky; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform float uFlow; uniform float uRain;
varying vec2 vUv; varying vec3 vW;
#include <fog_pars_fragment>
float h(vec2 p) {
  return sin(p.x * 0.9 + uTime * 1.1) * 0.5 + sin(p.y * 1.3 - uTime * 0.8 + p.x * 0.4) * 0.35 + sin((p.x + p.y) * 2.7 + uTime * 2.3) * 0.15;
}
void main() {
  vec2 p = vW.xz + vec2(uTime * uFlow, 0.0);
  float e = 0.15;
  vec3 n = normalize(vec3(h(p) - h(p + vec2(e, 0.0)), 1.8, h(p) - h(p + vec2(0.0, e))));
  vec3 v = normalize(cameraPosition - vW);
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  float edge = abs(vUv.x - 0.5) * 2.0; // 0 centre … 1 bank (river) / radius (ponds)
  vec3 col = mix(uDeep, uShallow, smoothstep(0.25, 1.0, edge));
  col = mix(col, uSky, fres * 0.55);
  vec3 r = reflect(-uSunDir, n);
  col += uSunCol * pow(max(dot(r, v), 0.0), 120.0) * 1.4;
  // rain: rings spreading where drops land (one drop per 1.6 m cell, each on its own beat)
  if (uRain > 0.01) {
    vec2 cell = floor(vW.xz / 1.6), f = fract(vW.xz / 1.6) - 0.5;
    float ph = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
    float age = fract(uTime * 0.9 + ph);
    vec2 off = vec2(fract(ph * 7.3), fract(ph * 3.1)) * 0.5 - 0.25;
    float d = length(f - off);
    float ring = smoothstep(0.05, 0.0, abs(d - age * 0.42)) * (1.0 - age);
    col += vec3(0.85, 0.9, 1.0) * ring * 0.35 * uRain;
  }
  // foam line along the bank
  col = mix(col, vec3(0.95, 0.98, 1.0), smoothstep(0.86, 1.0, edge) * (0.55 + 0.25 * sin(vW.x * 0.7 + uTime * 2.0)));
  gl_FragColor = vec4(col, 0.92);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export class Terrain {
  readonly group = new Group();
  readonly water: ShaderMaterial;

  constructor(scene: Scene) {
    // ---- ground with hills: dense in the middle, coarse outside
    const SIZE = M * 3, SEG = 192;
    const geo = new PlaneGeometry(SIZE, SIZE, SEG, SEG);
    geo.rotateX(-Math.PI / 2);
    geo.translate(M / 2, 0, M / 2);
    const pos = geo.attributes.position as BufferAttribute;
    const uv = geo.attributes.uv as BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const base = new Color(PAL.grass), hill = new Color('#6FAF4E'), top = new Color('#9BC86A');
    const c = new Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i), hgt = heightAt(x, z);
      pos.setY(i, hgt);
      uv.setXY(i, x / M, 1 - z / M);
      const inside = x >= -2 && x <= M + 2 && z >= -2 && z <= M + 2;
      if (inside) c.setRGB(1, 1, 1);
      else { c.copy(hill).lerp(top, Math.min(1, hgt / 60)); c.setRGB(c.r / base.r, c.g / base.g, c.b / base.b); }
      col.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const macro = macroTexture();
    const groundMat = new MeshLambertMaterial({ map: macro, vertexColors: true });
    patch(groundMat, {
      key: 'ground',
      uniforms: { detailMap: { value: detailTexture() }, ...SEASON_U, ...ATMOS_U },
      fragPre: 'uniform sampler2D detailMap; uniform float uSnow, uAutumn, uWet;' + CLOUD_GLSL + PUDDLE_GLSL,
      frag: `
        vec2 gw = vWPos.xz;
        float inside = step(0.0, gw.x) * step(gw.x, ${M}.0) * step(0.0, gw.y) * step(gw.y, ${M}.0);
        diffuseColor.rgb = mix(vec3(${base.r.toFixed(4)}, ${base.g.toFixed(4)}, ${base.b.toFixed(4)}), diffuseColor.rgb, inside);
        vec3 dA = texture2D(detailMap, gw * 0.31).rgb, dB = texture2D(detailMap, gw * 0.043).rgb;
        diffuseColor.rgb *= mix(vec3(1.0), (dA * 0.55 + dB * 0.45) * 2.0, 0.9);
        // seasons (M14): autumn browns the grass, rain darkens it, winter covers it with snow
        vec3 gc = diffuseColor.rgb;
        float gr = clamp((gc.g - max(gc.r, gc.b)) * 5.0, 0.0, 1.0);
        float gl = dot(gc, vec3(0.3, 0.59, 0.11));
        gc = mix(gc, vec3(0.6, 0.5, 0.22) * (gl / 0.55), gr * uAutumn * 0.75);
        gc = mix(gc, vec3(dot(gc, vec3(0.3, 0.59, 0.11))), uWet * 0.4) * (1.0 - uWet * 0.18);
        gc = mix(gc, vec3(0.9, 0.93, 0.98) * (0.92 + 0.16 * dA.g), uSnow * (0.8 + 0.2 * dB.g));
        // weather touches: drifting cloud shadows; puddles on bare ground in the rain
        float bareG = (1.0 - gr) * inside * (1.0 - uSnow);
        float pud = puddleAt(gw, bareG);
        diffuseColor.rgb = gc * cloudShade(gw);`,
      fragEnd: 'gl_FragColor.rgb = wetLook(gl_FragColor.rgb, pud, uPuddle * bareG);',
    });
    const ground = new Mesh(geo, groundMat);
    ground.receiveShadow = true;
    this.group.add(ground);

    // ---- roads (continue out of the valley over the hills)
    const asphalt = new MeshLambertMaterial({ map: roadTexture('asphalt'), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const gravel = new MeshLambertMaterial({ map: roadTexture('gravel'), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    // roads under cloud shadows; in the rain they darken, shine and hold puddles
    for (const [m, key, sheen] of [[asphalt, 'road-asphalt', '1.0'], [gravel, 'road-gravel', '0.7']] as const) {
      patch(m, {
        key, uniforms: { ...ATMOS_U }, fragPre: CLOUD_GLSL + PUDDLE_GLSL,
        frag: 'float pud = puddleAt(vWPos.xz, 1.0) * 0.8; diffuseColor.rgb *= cloudShade(vWPos.xz);',
        fragEnd: `gl_FragColor.rgb = wetLook(gl_FragColor.rgb, pud, uPuddle * ${sheen}); gl_FragColor.rgb = mix(gl_FragColor.rgb, uSkyCol * 0.6, uPuddle * 0.18 * ${sheen});`,
      });
    }
    ROADS.forEach((r, i) => {
      let pts = r.pts.slice();
      // extend edge roads off the map
      const ext = (a: Pt, b: Pt): Pt => { const dx = a[0] - b[0], dy = a[1] - b[1], l = Math.hypot(dx, dy); return [a[0] + dx / l * 700, a[1] + dy / l * 700]; };
      const onEdge = (p: Pt) => p[0] <= 0 || p[0] >= M || p[1] <= 0 || p[1] >= M;
      if (onEdge(pts[0])) pts = [ext(pts[0], pts[1]), ...pts];
      if (onEdge(pts[pts.length - 1])) pts = [...pts, ext(pts[pts.length - 1], pts[pts.length - 2])];
      // densify so the ribbon follows the hills
      const dense: Pt[] = [];
      for (let k = 0; k < pts.length - 1; k++) {
        const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 12));
        for (let s = 0; s < n; s++) dense.push([ax + (bx - ax) * s / n, ay + (by - ay) * s / n]);
      }
      dense.push(pts[pts.length - 1]);
      const yOff = 0.03 + i * 0.004;
      const m = new Mesh(ribbon(dense, r.width, (x, z) => heightAt(x, z) + yOff, r.kind === 'asphalt' ? 20 : 12), r.kind === 'asphalt' ? asphalt : gravel);
      m.receiveShadow = true;
      this.group.add(m);
    });

    // ---- bridge: wooden deck, rails and posts
    for (const b of BRIDGES) {
      const parts: BufferGeometry[] = [];
      const deck = new BoxGeometry(b.w, 0.5, b.h); deck.translate(b.x + b.w / 2, 0.45, b.y + b.h / 2); parts.push(deck);
      for (const sx of [b.x + 0.3, b.x + b.w - 0.3]) {
        const rail = new BoxGeometry(0.25, 0.18, b.h); rail.translate(sx, 1.35, b.y + b.h / 2); parts.push(rail);
        for (let yy = b.y + 1; yy <= b.y + b.h - 1; yy += 3) {
          const post = new BoxGeometry(0.25, 1.1, 0.25); post.translate(sx, 0.9, yy); parts.push(post);
        }
      }
      for (const yy of [b.y + 8, b.y + b.h - 8]) for (const sx of [b.x + 1.5, b.x + b.w - 1.5]) {
        const pier = new CylinderGeometry(0.6, 0.7, 4, 8); pier.translate(sx, -1.6, yy); parts.push(pier);
      }
      const m = new Mesh(mergeGeometries(parts.map(p => p.toNonIndexed())), new MeshLambertMaterial({ color: '#9A6E45' }));
      m.castShadow = true; m.receiveShadow = true;
      this.group.add(m);
    }

    // ---- water
    this.water = clippable(new ShaderMaterial({
      vertexShader: waterVert, fragmentShader: waterFrag, transparent: true, fog: true, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      uniforms: UniformsUtils.merge([UniformsLib.fog, {
        uTime: { value: 0 }, uDeep: { value: new Color('#2E86C8') }, uShallow: { value: new Color('#62C2EE') },
        uSky: { value: new Color('#CFEAFB') }, uSunDir: { value: new Vector3(0, 1, 0) }, uSunCol: { value: new Color('#fff') }, uFlow: { value: 0.9 }, uRain: { value: 0 },
      }]),
    }));
    const river = new Mesh(ribbon(smoothLine(RIVER.pts), RIVER.width, 0.07, 30), this.water);
    this.group.add(river);
    const pondMat = this.water.clone();
    pondMat.uniforms.uFlow.value = 0;
    this.pondMat = pondMat;
    for (const p of PONDS) {
      // ring mesh so the shader's uv.x gives the distance to the shore
      const N = 40, pos: number[] = [], uvs: number[] = [], idx: number[] = [];
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        pos.push(p.x, 0.07, p.y); uvs.push(0.5, 0);
        pos.push(p.x + Math.cos(a) * p.rx, 0.07, p.y + Math.sin(a) * p.ry); uvs.push(1, 0);
        if (i < N) { const k = i * 2; idx.push(k, k + 1, k + 3, k, k + 3, k + 2); }
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
      g.setIndex(idx);
      this.group.add(new Mesh(g, pondMat));
    }
    scene.add(this.group);
  }
  private pondMat: ShaderMaterial;

  update(t: number, sky: { hor: Color; sun: Color; sunDir: Vector3; night: number }, rain = 0) {
    for (const m of [this.water, this.pondMat]) {
      const u = m.uniforms;
      u.uTime.value = t;
      u.uRain.value = rain;
      u.uSky.value.copy(sky.hor);
      u.uSunCol.value.copy(sky.sun).multiplyScalar(1 - sky.night * 0.8);
      u.uSunDir.value.copy(sky.sunDir);
      u.uDeep.value.set('#2E86C8').multiplyScalar(1 - sky.night * 0.7);
      u.uShallow.value.set('#62C2EE').multiplyScalar(1 - sky.night * 0.7);
    }
  }
}
