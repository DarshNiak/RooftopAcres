// Fields in 3D (§22.6): each field is a soil surface textured by its state, plus a
// stack of "shell" layers that grow real-looking crops, stubble or grass. A per-cell
// texture picks, cell by cell, which of up to four looks it shows: fields are worked patch by
// patch (v0.44), so one field can be part stubble, part ploughed, part sown, part growing.
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DataTexture, Group, LinearFilter, Mesh, MeshLambertMaterial,
  RGBAFormat, Sphere, SRGBColorSpace, Vector3, Vector4, type Scene,
} from 'three';
import { CELL } from '../data/map';
import type { FieldLook, FieldView } from './world';
import { paintField } from './ground';
import { PAL, shade } from './palette';
import { detailTexture, maxAniso, noiseTexture, patch } from './textures';
import { ATMOS_U, CLOUD_GLSL, PUDDLE_GLSL } from './atmos';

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
function texFor(v: FieldLook): CanvasTexture {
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
function lookFor(v: FieldLook): Look {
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
  num: number; soil: Mesh; shell: Mesh; mask: DataTexture; fertMap: DataTexture; cols: number; rows: number;
  key: string; rev: number; tint?: string; maps: (CanvasTexture | null)[];
  su: Record<string, { value: any }>; gu: Record<string, { value: any }>;
}

const time = { value: 0 };
const fade = { value: 260 };
/** looks a field can show at once (worked patch by patch: e.g. stubble, ploughed, sown, growing) */
export const LOOKS = 4;

/** Pick the strongest of the four one-hot look weights (bilinear filtering rounds the 1 m cells off). */
const PICK = `
  vec4 lw = texture2D(maskMap, fuv);
  int lk = 0; float lb = lw.r;
  if (lw.g > lb) { lb = lw.g; lk = 1; }
  if (lw.b > lb) { lb = lw.b; lk = 2; }
  if (lw.a > lb) { lb = lw.a; lk = 3; }`;

export class Fields3D {
  readonly group = new Group();
  private objs = new Map<number, FieldObj>();

  constructor(scene: Scene) { scene.add(this.group); }

  private create(v: FieldView): FieldObj {
    const r = v.rect, cols = Math.round(r.w / CELL), rows = Math.round(r.h / CELL);
    // one RGBA texel per 1 m cell: which look it shows, one-hot (R = look 0 … A = look 3)
    const mask = new DataTexture(new Uint8Array(cols * rows * 4), cols, rows, RGBAFormat);
    mask.magFilter = LinearFilter; mask.minFilter = LinearFilter; mask.needsUpdate = true;
    // and where fertiliser is spread (R = 255): darker, richer soil and a lusher crop
    const fertMap = new DataTexture(new Uint8Array(cols * rows * 4), cols, rows, RGBAFormat);
    fertMap.magFilter = LinearFilter; fertMap.minFilter = LinearFilter; fertMap.needsUpdate = true;
    const rect = { value: [r.x, r.y, r.w, r.h] };
    // ---- soil
    const gu = { ...ATMOS_U, map0: { value: null }, map1: { value: null }, map2: { value: null }, map3: { value: null }, maskMap: { value: mask }, fertMap: { value: fertMap }, uRect: rect, detailMap: { value: detailTexture() },
      uSoil: { value: [new Color(), new Color(), new Color(), new Color()] }, uSoilAmt: { value: [0, 0, 0, 0] }, uFade: fade };
    const soilMat = new MeshLambertMaterial({ color: '#ffffff' });
    patch(soilMat, {
      key: 'fieldSoil4', uniforms: gu,
      fragPre: 'uniform sampler2D map0, map1, map2, map3, maskMap, fertMap, detailMap; uniform float uFade; uniform vec4 uRect; uniform vec3 uSoil[4]; uniform float uSoilAmt[4];' + CLOUD_GLSL + PUDDLE_GLSL,
      frag: `
        vec2 fuv = (vWPos.xz - uRect.xy) / uRect.zw;
        vec2 tuv = vec2(fuv.x, 1.0 - fuv.y);
        vec3 c0 = texture2D(map0, tuv).rgb, c1 = texture2D(map1, tuv).rgb, c2 = texture2D(map2, tuv).rgb, c3 = texture2D(map3, tuv).rgb;
        ${PICK}
        vec3 painted = lk == 0 ? c0 : lk == 1 ? c1 : lk == 2 ? c2 : c3;
        // close up, crops stand on real soil (the painted look is for far away)
        float near = 1.0 - smoothstep(uFade * 0.55, uFade * 0.95, distance(cameraPosition, vWPos));
        diffuseColor.rgb *= mix(painted, uSoil[lk], near * uSoilAmt[lk]);
        vec3 dA = texture2D(detailMap, vWPos.xz * 0.43).rgb;
        diffuseColor.rgb *= mix(vec3(1.0), dA * 2.0, 0.75);
        // fertilised: darker, moister soil, and up close the pale pellets lying on it
        float fw = texture2D(fertMap, fuv).r;
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.6, 0.55, 0.52), fw);
        vec2 pg = vWPos.xz * 9.0;
        float pel = step(0.8, fract(sin(dot(floor(pg), vec2(12.9898, 78.233))) * 43758.5453)) * step(length(fract(pg) - 0.5), 0.22);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.93, 0.88), pel * fw * (0.35 + 0.65 * near));
        float pud = puddleAt(vWPos.xz, 1.0);
        diffuseColor.rgb *= cloudShade(vWPos.xz);`,
      fragEnd: 'gl_FragColor.rgb = wetLook(gl_FragColor.rgb, pud, uPuddle * 0.6);',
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
      ...ATMOS_U,
      uRect: rect, maskMap: { value: mask }, fertMap: { value: fertMap }, uLush: { value: [0, 0, 0, 0] }, noiseMap: { value: noiseTexture() }, uTime: time, uFade: fade, uMaxH: { value: 0 },
      // per look: x height, y coverage, z rows, w along-x (1) or along-y (0)
      uLook: { value: [new Vector4(), new Vector4(), new Vector4(), new Vector4()] },
      uBase: { value: [new Color(), new Color(), new Color(), new Color()] }, uTip: { value: [new Color(), new Color(), new Color(), new Color()] },
    };
    const shellMat = new MeshLambertMaterial({ color: '#ffffff' });
    patch(shellMat, {
      key: 'fieldShell4', uniforms: su,
      vertPre: 'attribute float aLayer; varying float vLayer; uniform float uMaxH;',
      vertMain: 'vLayer = aLayer; transformed.y += aLayer * uMaxH;',
      fragPre: `uniform sampler2D maskMap, noiseMap, fertMap; uniform vec4 uRect; uniform vec4 uLook[4]; uniform float uTime, uFade, uMaxH, uLush[4];
        uniform vec3 uBase[4], uTip[4]; varying float vLayer; uniform float uWind;` + CLOUD_GLSL,
      replaceMap: true,
      frag: `
        float camD = distance(cameraPosition, vWPos);
        if (camD > uFade) discard;
        vec2 fuv = (vWPos.xz - uRect.xy) / uRect.zw;
        ${PICK}
        vec4 P = uLook[lk];
        if (P.x <= 0.001) discard;
        float L = vLayer;
        // wind: upper layers lean with travelling gusts
        vec2 wp = vWPos.xz;
        float gust = sin(wp.x * 0.09 + wp.y * 0.05 - uTime * 1.6) * 0.5 + 0.5;
        vec2 lean = vec2(0.9, 0.35) * (0.25 + gust * 0.55) * L * L * (P.x / 0.9) * 0.22 * uWind;
        vec2 q = (wp - lean) * vec2(8.0, 8.0);
        float n = texture2D(noiseMap, q / 128.0).r;
        float n2 = texture2D(noiseMap, q / 128.0 * 0.37 + 0.31).r;
        // planted rows along the long side (1 m apart)
        float across = mix(wp.x, wp.y, P.w) + (texture2D(noiseMap, wp * 0.011).r - 0.5) * 0.35;
        float rowD = abs(fract(across * 1.25) - 0.5);
        float rowOK = mix(1.0, smoothstep(0.34, 0.12, rowD), P.z);
        // fertilised: a denser, taller crop — deep green while it grows, rich gold once it ripens
        float fz = texture2D(fertMap, fuv).r * step(0.01, uLush[lk]);
        float present = step(1.0 - min(1.0, P.y * (1.0 + 0.45 * fz)) * rowOK, n);
        float bladeH = P.x * (0.55 + 0.45 * n2) * (1.0 + 0.28 * fz);
        float y = L * uMaxH;
        if (present < 0.5 || y > bladeH) discard;
        float t = y / max(bladeH, 0.01);
        vec3 col = mix(uBase[lk], uTip[lk], smoothstep(0.0, 1.0, t));
        col *= 0.5 + 0.5 * t;                // self-shadow toward the ground
        col *= mix(vec3(1.0), uLush[lk] > 0.75 ? vec3(0.62, 0.92, 0.5) : vec3(1.02, 0.86, 0.5), fz);
        col *= 0.86 + 0.28 * n2;             // plant-to-plant variation
        col *= 1.0 + gust * 0.14 * t;        // light rolling over the crop
        diffuseColor.rgb *= col * cloudShade(wp);`,
    });
    const shell = new Mesh(sg, shellMat);
    shell.receiveShadow = true;
    const o: FieldObj = { num: v.num, soil, shell, mask, fertMap, cols, rows, key: '', rev: -1, maps: [null, null, null, null], su, gu };
    this.group.add(soil, shell);
    this.objs.set(v.num, o);
    return o;
  }

  /** Bring a field's look up to date (cheap if nothing changed). */
  sync(v: FieldView) {
    const o = this.objs.get(v.num) ?? this.create(v);
    const looks = v.looks;
    const key = looks.map(l => `${l.state}|${l.cropGreen}|${l.cropRipe}`).join('/');
    if (key !== o.key) {
      o.key = key;
      const alongX = v.rect.w >= v.rect.h ? 0 : 1; // rows run along the long side: measure across it
      let maxH = 0;
      for (let k = 0; k < LOOKS; k++) {
        const l = looks[k] ?? looks[0];
        const tex = texFor(l);
        ref(o.maps[k], -1); ref(tex, 1); o.maps[k] = tex;
        o.gu[`map${k}`].value = tex;
        const a = lookFor(l);
        o.su.uLook.value[k].set(a.h, a.cov, a.rows, alongX ? 0 : 1);
        o.su.uBase.value[k].copy(a.base); o.su.uTip.value[k].copy(a.tip);
        o.gu.uSoil.value[k].copy(a.soil); o.gu.uSoilAmt.value[k] = a.soilAmt;
        o.su.uLush.value[k] = a.h <= 0 ? 0 : l.state === 'READY' || l.state === 'GROW3' ? 0.5 : 1;
        maxH = Math.max(maxH, a.h);
      }
      o.su.uMaxH.value = maxH;
      o.shell.visible = maxH > 0;
      o.rev = -1;
    }
    // which look each cell shows (only when the field's cells changed)
    if (v.rev !== o.rev) {
      o.rev = v.rev;
      const d = o.mask.image.data as Uint8Array, cl = v.cellLook;
      d.fill(0);
      if (cl && cl.length * 4 === d.length) for (let i = 0; i < cl.length; i++) d[i * 4 + cl[i]] = 255;
      else for (let i = 0; i < d.length; i += 4) d[i] = 255;
      o.mask.needsUpdate = true;
      const fd = o.fertMap.image.data as Uint8Array, fe = v.fert;
      fd.fill(0);
      if (fe) for (let i = 0; i < fd.length / 4; i++) fd[i * 4] = fe.length === 1 ? 255 : fe[i] ? 255 : 0;
      o.fertMap.needsUpdate = true;
    }
    // the soil keeps a faint (8 %) trace of the colour of whoever last worked it (§17.2)
    if (v.tint !== o.tint) {
      o.tint = v.tint;
      const m = o.soil.material as MeshLambertMaterial;
      m.color.set('#ffffff');
      if (v.tint) m.color.lerp(new Color(v.tint), 0.08);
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
