// Fields in 3D (§22.6): each field is a soil surface textured by its state, plus a
// stack of "shell" layers that grow real-looking crops, stubble or grass. A per-cell
// mask texture blends the job's result in as machines work (§7.1 painting the field).
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DataTexture, Group, LinearFilter, Mesh, MeshLambertMaterial,
  RedFormat, Sphere, SRGBColorSpace, Vector3, type Scene,
} from 'three';
import { CELL } from '../data/map';
import type { FieldView } from './world';
import { paintField } from './ground';
import { PAL, shade } from './palette';
import { detailTexture, maxAniso, noiseTexture, patch } from './textures';

const FT = 4; // texture px per metre
const LAYERS = 14;
/** Shell layers in draw order, spread out so any first n of them cover the full height evenly
 *  (lets the chase camera draw fewer layers without the crop looking shorter). */
const ORDER: number[] = (() => {
  const out = [LAYERS - 1, 0];
  while (out.length < LAYERS) {
    let best = -1, bd = -1;
    for (let i = 0; i < LAYERS; i++) if (!out.includes(i)) { const d = Math.min(...out.map(o => Math.abs(o - i))); if (d > bd) { bd = d; best = i; } }
    out.push(best);
  }
  return out;
})();

// ---- state textures, shared between fields with the same look, LRU by pixels
const texCache = new Map<string, { t: CanvasTexture; px: number; used: number; refs: number }>();
let texPx = 0, clock = 0;
const BUDGET = 7_000_000;
function texFor(v: FieldView): CanvasTexture {
  const key = `${v.num}|${v.state}|${v.cropGreen}|${v.cropRipe}`;
  let e = texCache.get(key);
  if (!e) {
    const c = document.createElement('canvas');
    c.width = Math.round(v.rect.w * FT); c.height = Math.round(v.rect.h * FT);
    const g = c.getContext('2d')!;
    g.setTransform(FT, 0, 0, FT, -v.rect.x * FT, -v.rect.y * FT);
    paintField(g, v, FT);
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace; t.anisotropy = maxAniso;
    e = { t, px: c.width * c.height, used: 0, refs: 0 };
    texCache.set(key, e); texPx += e.px;
    if (texPx > BUDGET) {
      for (const [k, o] of [...texCache].sort((a, b) => a[1].used - b[1].used)) {
        if (texPx <= BUDGET * 0.75) break;
        if (k === key || o.refs > 0) continue;
        o.t.dispose(); texCache.delete(k); texPx -= o.px;
      }
    }
  }
  e.used = ++clock;
  return e.t;
}
function ref(t: CanvasTexture | null, d: number) {
  if (!t) return;
  for (const e of texCache.values()) if (e.t === t) { e.refs += d; return; }
}

/** Shell look for a field state: blade height (m), coverage, colours, rows. */
interface Look { h: number; cov: number; base: Color; tip: Color; rows: number; soil: Color; soilAmt: number }
function lookFor(v: FieldView): Look {
  const c = (h: string) => new Color(h);
  switch (v.state) {
    case 'STUBBLE': return { h: 0.16, cov: 0.38, base: c('#7F6A40'), tip: c('#CDB77E'), rows: 0, soil: c('#A08654'), soilAmt: 0.45 };
    case 'GROW1': return { h: 0.16, cov: 0.4, base: c(shade(v.cropGreen, -0.35)), tip: c(shade(v.cropGreen, 0.15)), rows: 1, soil: c('#7A5536'), soilAmt: 0.9 };
    case 'GROW2': return { h: 0.5, cov: 0.7, base: c(shade(v.cropGreen, -0.45)), tip: c(v.cropGreen), rows: 1, soil: c('#6E4B30'), soilAmt: 1 };
    case 'GROW3': return { h: 0.85, cov: 0.9, base: c(shade(v.cropGreen, -0.4)), tip: c(v.cropRipe), rows: 1, soil: c('#5E4129'), soilAmt: 1 };
    case 'READY': return { h: 0.95, cov: 0.95, base: c(shade(v.cropRipe, -0.5)), tip: c(shade(v.cropRipe, 0.14)), rows: 0.7, soil: c('#5E4129'), soilAmt: 1 };
    case 'GRASS_SHORT': return { h: 0.14, cov: 0.9, base: c('#4F8F35'), tip: c(PAL.grassLight), rows: 0, soil: c('#4A7F30'), soilAmt: 0.8 };
    case 'GRASS_MID': return { h: 0.3, cov: 0.92, base: c('#4A8A33'), tip: c('#8FCB62'), rows: 0, soil: c('#44792C'), soilAmt: 0.8 };
    case 'GRASS_READY': return { h: 0.48, cov: 0.95, base: c('#47862F'), tip: c('#A6D46E'), rows: 0, soil: c('#41752A'), soilAmt: 0.8 };
    default: return { h: 0, cov: 0, base: c('#000000'), tip: c('#000000'), rows: 0, soil: c('#000000'), soilAmt: 0 };
  }
}

interface FieldObj {
  num: number; soil: Mesh; shell: Mesh; mask: DataTexture; cols: number; rows: number;
  key: string; tint?: string; base: CanvasTexture | null; pend: CanvasTexture | null;
  su: Record<string, { value: any }>; gu: Record<string, { value: any }>;
}

const time = { value: 0 };
const fade = { value: 260 };

export class Fields3D {
  readonly group = new Group();
  private objs = new Map<number, FieldObj>();

  constructor(scene: Scene) { scene.add(this.group); }

  private create(v: FieldView): FieldObj {
    const r = v.rect, cols = Math.round(r.w / CELL), rows = Math.round(r.h / CELL);
    const mask = new DataTexture(new Uint8Array(cols * rows), cols, rows, RedFormat);
    // linear filtering + the shaders' step(0.5) turn the 1 m cells into a soft, rounded edge instead of squares
    mask.magFilter = LinearFilter; mask.minFilter = LinearFilter; mask.needsUpdate = true;
    const rect = { value: [r.x, r.y, r.w, r.h] };
    // ---- soil
    const gu = { baseMap: { value: null }, pendMap: { value: null }, maskMap: { value: mask }, uPend: { value: 0 }, uRect: rect, detailMap: { value: detailTexture() },
      uSoilA: { value: new Color() }, uSoilB: { value: new Color() }, uSoilAmt: { value: [0, 0] }, uFade: fade };
    const soilMat = new MeshLambertMaterial({ color: '#ffffff' });
    patch(soilMat, {
      key: 'fieldSoil', uniforms: gu,
      fragPre: 'uniform sampler2D baseMap, pendMap, maskMap, detailMap; uniform float uPend, uFade; uniform vec4 uRect; uniform vec3 uSoilA, uSoilB; uniform vec2 uSoilAmt;',
      frag: `
        vec2 fuv = (vWPos.xz - uRect.xy) / uRect.zw;
        vec2 tuv = vec2(fuv.x, 1.0 - fuv.y);
        vec4 ca = texture2D(baseMap, tuv), cb = texture2D(pendMap, tuv);
        float fm = step(0.5, texture2D(maskMap, fuv).r * uPend);
        vec3 painted = mix(ca.rgb, cb.rgb, fm);
        // close up, crops stand on real soil (the painted look is for far away)
        float near = 1.0 - smoothstep(uFade * 0.55, uFade * 0.95, distance(cameraPosition, vWPos));
        vec3 soil = mix(uSoilA, uSoilB, fm);
        diffuseColor.rgb *= mix(painted, soil, near * mix(uSoilAmt.x, uSoilAmt.y, fm));
        vec3 dA = texture2D(detailMap, vWPos.xz * 0.43).rgb;
        diffuseColor.rgb *= mix(vec3(1.0), dA * 2.0, 0.75);`,
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([r.x, 0, r.y, r.x + r.w, 0, r.y, r.x + r.w, 0, r.y + r.h, r.x, 0, r.y + r.h]), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    soilMat.polygonOffset = true; soilMat.polygonOffsetFactor = -1; soilMat.polygonOffsetUnits = -1;
    const soil = new Mesh(g, soilMat);
    soil.position.y = 0.02;
    soil.receiveShadow = true;
    // ---- crop shells: LAYERS stacked quads; height and look come from uniforms
    const pos: number[] = [], lay: number[] = [], nrm: number[] = [], idx: number[] = [];
    for (let j = 0; j < LAYERS; j++) {
      const L = (ORDER[j] + 1) / LAYERS, k = j * 4;
      pos.push(r.x, 0, r.y, r.x + r.w, 0, r.y, r.x + r.w, 0, r.y + r.h, r.x, 0, r.y + r.h);
      lay.push(L, L, L, L); nrm.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
      idx.push(k, k + 2, k + 1, k, k + 3, k + 2);
    }
    const sg = new BufferGeometry();
    sg.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    sg.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
    sg.setAttribute('aLayer', new BufferAttribute(new Float32Array(lay), 1));
    sg.setIndex(idx);
    sg.setDrawRange(0, this.layers * 6);
    sg.boundingSphere = new Sphere(new Vector3(r.x + r.w / 2, 0.5, r.y + r.h / 2), Math.hypot(r.w, r.h) / 2 + 2);
    const su = {
      uRect: rect, maskMap: { value: mask }, noiseMap: { value: noiseTexture() }, uTime: time, uFade: fade, uMaxH: { value: 0 }, uPend: { value: 0 },
      // x height, y coverage, z rows, w along-x (1) or along-y (0)
      uA: { value: [0, 0, 0, 1] }, uB: { value: [0, 0, 0, 1] },
      uBaseA: { value: new Color() }, uTipA: { value: new Color() }, uBaseB: { value: new Color() }, uTipB: { value: new Color() },
    };
    const shellMat = new MeshLambertMaterial({ color: '#ffffff' });
    patch(shellMat, {
      key: 'fieldShell', uniforms: su,
      vertPre: 'attribute float aLayer; varying float vLayer; uniform float uMaxH;',
      vertMain: 'vLayer = aLayer; transformed.y += aLayer * uMaxH;',
      fragPre: `uniform sampler2D maskMap, noiseMap; uniform vec4 uRect, uA, uB; uniform float uTime, uFade, uMaxH, uPend;
        uniform vec3 uBaseA, uTipA, uBaseB, uTipB; varying float vLayer;`,
      replaceMap: true,
      frag: `
        float camD = distance(cameraPosition, vWPos);
        if (camD > uFade) discard;
        vec2 fuv = (vWPos.xz - uRect.xy) / uRect.zw;
        float fm = step(0.5, texture2D(maskMap, fuv).r) * uPend;
        vec4 P = mix(uA, uB, fm);
        if (P.x <= 0.001) discard;
        float L = vLayer;
        // wind: upper layers lean with travelling gusts
        vec2 wp = vWPos.xz;
        float gust = sin(wp.x * 0.09 + wp.y * 0.05 - uTime * 1.6) * 0.5 + 0.5;
        vec2 lean = vec2(0.9, 0.35) * (0.25 + gust * 0.55) * L * L * (P.x / 0.9) * 0.22;
        vec2 q = (wp - lean) * vec2(8.0, 8.0);
        float n = texture2D(noiseMap, q / 128.0).r;
        float n2 = texture2D(noiseMap, q / 128.0 * 0.37 + 0.31).r;
        // planted rows along the long side (1 m apart)
        float across = mix(wp.x, wp.y, P.w) + (texture2D(noiseMap, wp * 0.011).r - 0.5) * 0.35;
        float rowD = abs(fract(across * 1.25) - 0.5);
        float rowOK = mix(1.0, smoothstep(0.34, 0.12, rowD), P.z);
        float present = step(1.0 - P.y * rowOK, n);
        float bladeH = P.x * (0.55 + 0.45 * n2);
        float y = L * uMaxH;
        if (present < 0.5 || y > bladeH) discard;
        float t = y / max(bladeH, 0.01);
        vec3 base = mix(uBaseA, uBaseB, fm), tip = mix(uTipA, uTipB, fm);
        vec3 col = mix(base, tip, smoothstep(0.0, 1.0, t));
        col *= 0.5 + 0.5 * t;                // self-shadow toward the ground
        col *= 0.86 + 0.28 * n2;             // plant-to-plant variation
        col *= 1.0 + gust * 0.14 * t;        // light rolling over the crop
        diffuseColor.rgb *= col;`,
    });
    const shell = new Mesh(sg, shellMat);
    shell.receiveShadow = true;
    const o: FieldObj = { num: v.num, soil, shell, mask, cols, rows, key: '', base: null, pend: null, su, gu };
    this.group.add(soil, shell);
    this.objs.set(v.num, o);
    return o;
  }

  /** Bring a field's look up to date (cheap if nothing changed). */
  sync(v: FieldView) {
    const o = this.objs.get(v.num) ?? this.create(v);
    const key = `${v.state}|${v.cropGreen}|${v.cropRipe}|${v.pending ? v.pending.state + v.pending.cropGreen : '-'}`;
    if (key !== o.key) {
      o.key = key;
      const base = texFor(v), pend = v.pending ? texFor(v.pending) : null;
      ref(o.base, -1); ref(o.pend, -1); ref(base, 1); ref(pend, 1);
      o.base = base; o.pend = pend;
      o.gu.baseMap.value = base; o.gu.pendMap.value = pend ?? base; o.gu.uPend.value = pend ? 1 : 0;
      const a = lookFor(v), b = v.pending ? lookFor(v.pending) : a;
      const alongX = v.rect.w >= v.rect.h ? 0 : 1; // rows run along the long side: measure across it
      o.su.uA.value = [a.h, a.cov, a.rows, alongX ? 0 : 1];
      o.su.uB.value = [b.h, b.cov, b.rows, alongX ? 0 : 1];
      o.su.uBaseA.value.copy(a.base); o.su.uTipA.value.copy(a.tip); o.su.uBaseB.value.copy(b.base); o.su.uTipB.value.copy(b.tip);
      o.su.uPend.value = v.pending ? 1 : 0;
      o.gu.uSoilA.value.copy(a.soil); o.gu.uSoilB.value.copy(b.soil); o.gu.uSoilAmt.value = [a.soilAmt, b.soilAmt];
      o.su.uMaxH.value = Math.max(a.h, b.h);
      o.shell.visible = o.su.uMaxH.value > 0;
      if (!v.pending) { o.mask.image.data!.fill(0); o.mask.needsUpdate = true; }
    }
    // the soil keeps a faint (8 %) trace of the colour of whoever last worked it (§17.2)
    if (v.tint !== o.tint) {
      o.tint = v.tint;
      const m = o.soil.material as MeshLambertMaterial;
      m.color.set('#ffffff');
      if (v.tint) m.color.lerp(new Color(v.tint), 0.08);
    }
    // mask from the job (full refresh is cheap: one byte per 1 × 1 m cell)
    if (v.mask) {
      const d = o.mask.image.data as Uint8Array;
      let changed = false;
      for (let i = 0; i < v.mask.length && i < d.length; i++) {
        const val = v.mask[i] ? 255 : 0;
        if (d[i] !== val) { d[i] = val; changed = true; }
      }
      if (changed) o.mask.needsUpdate = true;
    }
  }

  setTime(t: number, fadeDist: number) { time.value = t; fade.value = fadeDist; }
  /** How many crop layers to draw (fewer = less overdraw when the camera is low over a field). */
  setLayers(n: number) {
    n = Math.max(0, Math.min(LAYERS, n));
    if (n === this.layers) return;
    this.layers = n;
    for (const o of this.objs.values()) o.shell.geometry.setDrawRange(0, n * 6);
  }
  private layers = LAYERS;
}
