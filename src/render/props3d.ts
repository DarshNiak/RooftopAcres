// Static world in 3D: trees (instanced per 128 m chunk so off-screen ones are culled),
// buildings with gable roofs, silos, the windmill and mill wheel (animated), fences.
import { SEASON_U } from './seasonlook';
import { ATMOS_U, CLOUD_GLSL, PUDDLE_GLSL } from './atmos';
import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DodecahedronGeometry, Group,
  IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, Object3D, Quaternion, Vector2, Vector3, DoubleSide, CanvasTexture, type Scene,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FIELDS, MAP_SIZE, PASTURES, PONDS, POIS, RIVER, ROADS, WINDMILL, inRect, inRiver, onRoad } from '../data/map';
import { BUILDINGS, generateTrees, type Building } from './objects';
import { shade } from './palette';
import { patch } from './textures';
import { GROUND_U, heightAt, smoothLine } from './terrain';

const tint = new Color();
/** Non-indexed copy of a geometry with a flat vertex colour. */
export function colored(g: BufferGeometry, hex: string, jitter = 0): BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  const n = ng.attributes.position.count;
  const c = new Float32Array(n * 3);
  tint.set(hex);
  for (let i = 0; i < n; i++) {
    const j = jitter ? 1 + (Math.random() - 0.5) * jitter : 1;
    c[i * 3] = tint.r * j; c[i * 3 + 1] = tint.g * j; c[i * 3 + 2] = tint.b * j;
  }
  ng.setAttribute('color', new BufferAttribute(c, 3));
  if (ng.attributes.uv) ng.deleteAttribute('uv');
  return ng;
}
const at = (g: BufferGeometry, x: number, y: number, z: number) => { g.translate(x, y, z); return g; };

// ------------------------------------------------------------------ trees
function treeGeometry(type: number): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const bark = type === 2 ? '#E9E2D2' : '#6E4A2E';
  if (type === 1) { // pine
    parts.push(colored(at(new CylinderGeometry(0.22, 0.32, 2.4, 6), 0, 1.2, 0), bark));
    for (let i = 0; i < 3; i++) parts.push(colored(at(new ConeGeometry(2.4 - i * 0.6, 3.2 - i * 0.3, 7), 0, 3.0 + i * 1.9, 0), shade('#3E8A48', i * 0.06), 0.08));
  } else if (type === 2) { // birch
    parts.push(colored(at(new CylinderGeometry(0.16, 0.22, 6, 6), 0, 3, 0), bark));
    parts.push(colored(at(new IcosahedronGeometry(1.7, 0).scale(1, 1.35, 1), 0.2, 6.2, 0), '#8CC85E', 0.1));
    parts.push(colored(at(new IcosahedronGeometry(1.25, 0), -0.6, 7.6, 0.3), '#9DD36A', 0.1));
  } else if (type === 3) { // fruit tree
    parts.push(colored(at(new CylinderGeometry(0.2, 0.28, 2.0, 6), 0, 1.0, 0), bark));
    parts.push(colored(at(new DodecahedronGeometry(2.0, 0), 0, 3.4, 0), '#6DB34B', 0.1));
    for (let i = 0; i < 7; i++) {
      const a = i * 0.9, r = 1.7;
      parts.push(colored(at(new IcosahedronGeometry(0.2, 0), Math.cos(a) * r, 3.0 + (i % 3) * 0.6, Math.sin(a) * r), '#E2453A'));
    }
  } else { // oak
    parts.push(colored(at(new CylinderGeometry(0.28, 0.42, 3.2, 6), 0, 1.6, 0), bark));
    parts.push(colored(at(new IcosahedronGeometry(2.4, 0), 0, 4.6, 0), '#5FA84A', 0.1));
    parts.push(colored(at(new IcosahedronGeometry(1.8, 0), 1.4, 4.0, 0.6), '#6BB453', 0.1));
    parts.push(colored(at(new IcosahedronGeometry(1.7, 0), -1.2, 4.3, -0.7), '#56A043', 0.1));
    parts.push(colored(at(new IcosahedronGeometry(1.5, 0), 0.2, 6.0, -0.2), '#72BA58', 0.1));
  }
  const g = mergeGeometries(parts);
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ buildings
function gable(x0: number, z0: number, w: number, d: number, wallH: number, roofH: number, wall: string, roof: string, out: BufferGeometry[]) {
  const alongX = w >= d, ov = 0.45;
  // two roof slabs, from the ridge down past the eaves
  const span = alongX ? d : w, len = (alongX ? w : d) + ov * 2;
  const ang = Math.atan2(roofH, span / 2);
  const slope = Math.hypot(span / 2, roofH) + ov;
  for (const s of [-1, 1]) {
    const slab = new BoxGeometry(alongX ? len : slope, 0.22, alongX ? slope : len);
    slab.applyMatrix4(alongX ? new Matrix4().makeRotationX(s * ang) : new Matrix4().makeRotationZ(-s * ang));
    const ox = Math.cos(ang) * slope / 2, oy = Math.sin(ang) * slope / 2;
    slab.translate(x0 + w / 2 + (alongX ? 0 : s * ox), wallH + roofH - oy + 0.12, z0 + d / 2 + (alongX ? s * ox : 0));
    out.push(colored(slab, roof));
  }
  // gable triangles
  const tri = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([ax, wallH, az, bx, wallH, bz, cx, wallH + roofH, cz, ax, wallH, az, cx, wallH + roofH, cz, bx, wallH, bz]), 3));
    g.computeVertexNormals();
    out.push(colored(g, wall));
  };
  if (alongX) { tri(x0, z0, x0, z0 + d, x0, z0 + d / 2); tri(x0 + w, z0 + d, x0 + w, z0, x0 + w, z0 + d / 2); }
  else { tri(x0 + w, z0, x0, z0, x0 + w / 2, z0); tri(x0, z0 + d, x0 + w, z0 + d, x0 + w / 2, z0 + d); }
  // ridge cap
  const ridge = new BoxGeometry(alongX ? len : 0.4, 0.3, alongX ? 0.4 : len);
  out.push(colored(at(ridge, x0 + w / 2, wallH + roofH + 0.1, z0 + d / 2), shade(roof, -0.2)));
}

function building(b: Building, solid: BufferGeometry[], glass: BufferGeometry[]) {
  const { x, y, w, h: d } = b.rect, H = b.h;
  if (b.kind === 'silo') {
    const r = w / 2, cx = x + w / 2, cz = y + d / 2;
    solid.push(colored(at(new CylinderGeometry(r, r, H, 28), cx, H / 2, cz), b.wall));
    for (let k = 1; k < H / 2.2; k++) solid.push(colored(at(new CylinderGeometry(r + 0.06, r + 0.06, 0.18, 28), cx, k * 2.2, cz), shade(b.wall, -0.15)));
    solid.push(colored(at(new ConeGeometry(r + 0.25, b.roofH ?? 3, 28), cx, H + (b.roofH ?? 3) / 2, cz), b.roof ?? '#AEB5BA'));
    solid.push(colored(at(new BoxGeometry(0.5, H, 0.12), cx, H / 2, cz + r + 0.1), '#6E7378')); // ladder
    return;
  }
  if (b.kind === 'wheel') return; // animated separately
  if (b.kind === 'windmill') {
    const cx = x + w / 2, cz = y + d / 2;
    solid.push(colored(at(new CylinderGeometry(w * 0.3, w * 0.48, H, 8), cx, H / 2, cz), b.wall));
    solid.push(colored(at(new ConeGeometry(w * 0.42, b.roofH ?? 4, 8), cx, H + (b.roofH ?? 4) / 2, cz), b.roof ?? '#C8463A'));
    solid.push(colored(at(new BoxGeometry(1.2, 2.2, 0.2), cx, 1.1, cz + w * 0.47), '#6B4329'));
    for (const hh of [H * 0.4, H * 0.7]) glass.push(colored(at(new BoxGeometry(0.8, 0.9, 0.2), cx, hh, cz + w * 0.4), '#A9D3E6'));
    return;
  }
  if (b.kind === 'tent') {
    const cx = x + w / 2, cz = y + d / 2;
    const cone = new ConeGeometry(w * 0.6, b.roofH ?? 8, 12, 1, true);
    const cc = cone.attributes.position.count, col = new Float32Array(cc * 3);
    const a = new Color(b.wall), bb = new Color(b.roof ?? '#FFF7E6');
    for (let i = 0; i < cc; i++) {
      const px = cone.attributes.position.getX(i), pz = cone.attributes.position.getZ(i);
      const seg = Math.floor(((Math.atan2(pz, px) + Math.PI) / (Math.PI * 2)) * 12 + 0.5) % 2;
      const c = seg ? a : bb; col.set([c.r, c.g, c.b], i * 3);
    }
    const ng = cone.toNonIndexed();
    const cc2 = ng.attributes.position.count, col2 = new Float32Array(cc2 * 3);
    for (let i = 0; i < cc2; i += 3) {
      let sx = 0, sz = 0;
      for (let k = 0; k < 3; k++) { sx += ng.attributes.position.getX(i + k); sz += ng.attributes.position.getZ(i + k); }
      const seg = Math.floor(((Math.atan2(sz, sx) + Math.PI) / (Math.PI * 2)) * 12) % 2;
      const c = seg ? a : bb;
      for (let k = 0; k < 3; k++) col2.set([c.r, c.g, c.b], (i + k) * 3);
    }
    void col;
    ng.setAttribute('color', new BufferAttribute(col2, 3)); ng.deleteAttribute('uv');
    solid.push(at(ng, cx, H + (b.roofH ?? 8) / 2, cz));
    for (const [px, pz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solid.push(colored(at(new CylinderGeometry(0.15, 0.15, H, 6), cx + px * w * 0.4, H / 2, cz + pz * d * 0.4), '#E9E2D2'));
    for (let i = 0; i < 4; i++) solid.push(colored(at(new BoxGeometry(2.4, 0.9, 1.2), cx - 6 + i * 4, 0.45, cz + 4), ['#B07A45', '#9C6C47'][i % 2]));
    return;
  }
  // box house / shed / barn
  if (H < 1) { solid.push(colored(at(new BoxGeometry(w, H, d), x + w / 2, H / 2, y + d / 2), b.wall)); return; }
  if (w < 2) { // mailbox on a post
    solid.push(colored(at(new BoxGeometry(0.12, H * 0.7, 0.12), x + w / 2, H * 0.35, y + d / 2), '#6E4A2E'));
    solid.push(colored(at(new BoxGeometry(w * 0.9, w * 0.55, w * 0.6), x + w / 2, H * 0.8, y + d / 2), b.wall));
    return;
  }
  solid.push(colored(at(new BoxGeometry(w, H, d), x + w / 2, H / 2, y + d / 2), b.wall));
  // plinth
  solid.push(colored(at(new BoxGeometry(w + 0.2, 0.5, d + 0.2), x + w / 2, 0.25, y + d / 2), shade(b.wall, -0.35)));
  if (b.roof && (b.roofH ?? 0) > 0) gable(x, y, w, d, H, b.roofH!, b.wall, b.roof, solid);
  else solid.push(colored(at(new BoxGeometry(w + 0.4, 0.3, d + 0.4), x + w / 2, H + 0.15, y + d / 2), b.roof ?? shade(b.wall, -0.25)));
  // doors + windows on the south and east faces
  const big = w * d > 300;
  const doorW = big ? Math.min(6, w * 0.35) : 1.2, doorH = big ? Math.min(H * 0.8, 4.5) : 2.1;
  solid.push(colored(at(new BoxGeometry(doorW, doorH, 0.15), x + w / 2, doorH / 2, y + d + 0.05), big ? shade(b.wall, -0.3) : '#6B4329'));
  if (big) { // barn door cross braces
    solid.push(colored(at(new BoxGeometry(doorW, 0.25, 0.2), x + w / 2, doorH * 0.5, y + d + 0.08), '#F3E6C8'));
    solid.push(colored(at(new BoxGeometry(0.25, doorH, 0.2), x + w / 2, doorH / 2, y + d + 0.08), '#F3E6C8'));
  }
  const winY = Math.min(H - 1, 2.3);
  for (let wx = x + 2; wx < x + w - 1.5; wx += 3.2) {
    if (Math.abs(wx + 0.5 - (x + w / 2)) < doorW / 2 + 0.8) continue;
    glass.push(colored(at(new BoxGeometry(1.1, 1.0, 0.12), wx + 0.5, winY, y + d + 0.04), '#A9D3E6'));
  }
  for (let wz = y + 2; wz < y + d - 1.5; wz += 3.2) glass.push(colored(at(new BoxGeometry(0.12, 1.0, 1.1), x + w + 0.04, winY, wz + 0.5), '#A9D3E6'));
  // chimney on homes
  if (!big && b.roof && (b.roofH ?? 0) >= 3.5) solid.push(colored(at(new BoxGeometry(0.8, 2.4, 0.8), x + w * 0.72, H + (b.roofH ?? 0) * 0.6, y + d * 0.3), '#8E5B45'));
}

/** A clump of grass blades: three crossed, tapering cards. */
function tuftGeometry(): BufferGeometry {
  const pos: number[] = [], col: number[] = [];
  const base = new Color('#5A9F40'), tip = new Color('#A8DC78');
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI + Math.random() * 0.4, w = 0.08, h = 0.25 + Math.random() * 0.25;
    const ox = (Math.random() - 0.5) * 0.25, oz = (Math.random() - 0.5) * 0.25, lean = (Math.random() - 0.5) * 0.2;
    const cx = Math.cos(a) * w, cz = Math.sin(a) * w;
    // both windings so either side faces the camera (lit from above either way)
    pos.push(ox - cx, 0, oz - cz, ox + cx, 0, oz + cz, ox + lean, h, oz + lean * 0.5);
    pos.push(ox + cx, 0, oz + cz, ox - cx, 0, oz - cz, ox + lean, h, oz + lean * 0.5);
    for (let r = 0; r < 2; r++) col.push(base.r, base.g, base.b, base.r, base.g, base.b, tip.r, tip.g, tip.b);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.computeVertexNormals();
  // blades are lit like the ground beneath them
  const n = g.attributes.normal as BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}

/** Open grass (not a field, road, river, yard or pond)? */
function meadow(x: number, y: number): boolean {
  if (x < 2 || y < 36 || x > MAP_SIZE - 2 || y > MAP_SIZE - 2) return false;
  if (FIELDS.some(f => inRect(x, y, f.rect, 3.5))) return false;
  if (POIS.some(p => inRect(x, y, p.rect, 1))) return false;
  if (PONDS.some(p => ((x - p.x) / (p.rx + 3)) ** 2 + ((y - p.y) / (p.ry + 3)) ** 2 < 1)) return false;
  return !onRoad(x, y, 2) && !inRiver(x, y, 5);
}

export class Props3D {
  readonly group = new Group();
  private treeMat: MeshLambertMaterial;
  private blades: Object3D;
  private wheel: Object3D | null = null;
  readonly windowMat: MeshLambertMaterial;
  private time = { value: 0 };
  private tuftFar = { value: 150 };
  private carpetCentre = { value: new Vector2() };
  private carpetOn = { value: 1 };
  private carpet: InstancedMesh | null = null;

  constructor(scene: Scene, mobile: boolean) {
    // ---- trees in chunks
    this.treeMat = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
    patch(this.treeMat, {
      key: 'tree', uniforms: { uTime: this.time, ...SEASON_U, ...ATMOS_U }, vertPre: 'uniform float uTime, uWind;',
      fragPre: 'uniform float uSnow, uAutumn;' + CLOUD_GLSL,
      // seasons (M14): leaves turn orange / gold / red in autumn; snow settles on the tops in winter
      fragColor: `
        vec3 tc = diffuseColor.rgb;
        float green = clamp((tc.g - max(tc.r, tc.b)) * 6.0, 0.0, 1.0);
        float th = fract(sin(dot(floor(vWPos.xz * 0.3), vec2(12.9898, 78.233))) * 43758.5453);
        vec3 au = mix(vec3(0.86, 0.4, 0.1), vec3(0.92, 0.72, 0.16), th);
        au = mix(au, vec3(0.74, 0.18, 0.1), step(0.78, th));
        float L = dot(tc, vec3(0.3, 0.59, 0.11));
        tc = mix(tc, au * (L / 0.32), green * uAutumn * 0.85);
        vec3 nW = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
        float up = smoothstep(0.35, 0.75, abs(nW.y));
        tc = mix(tc, vec3(0.93, 0.95, 1.0), uSnow * max(up * 0.9, green * 0.3));
        diffuseColor.rgb = tc * cloudShade(vWPos.xz);`,
      vertMain: `
        #ifdef USE_INSTANCING
          vec3 ip = instanceMatrix[3].xyz;
          float sway = max(0.0, position.y - 2.0) * 0.045 * uWind;
          transformed.x += sin(uTime * 1.2 + ip.x * 0.21 + ip.z * 0.13) * sway;
          transformed.z += cos(uTime * 0.9 + ip.x * 0.17) * sway * 0.6;
        #endif`,
    });
    const geos = [0, 1, 2, 3].map(treeGeometry);
    const trees = generateTrees().map(t => ({ ...t, h: 0 }));
    // more trees on the hills around the valley (render-only scenery)
    const extra = mobile ? 600 : 1500;
    for (let i = 0; i < extra; i++) {
      const side = Math.floor(Math.random() * 4), along = Math.random() * (MAP_SIZE + 600) - 300, out = 35 + Math.pow(Math.random(), 1.6) * 520;
      const x = side === 0 ? along : side === 1 ? MAP_SIZE + out : side === 2 ? along : -out;
      const y = side === 0 ? -out : side === 1 ? along : side === 2 ? MAP_SIZE + out : along;
      trees.push({ x, y, type: Math.random() < 0.55 ? 1 : 0, size: 0.9 + Math.random() * 0.6, h: heightAt(x, y) });
    }
    const CH = 256;
    const buckets = new Map<string, typeof trees>();
    for (const t of trees) {
      const key = `${Math.floor(t.x / CH)},${Math.floor(t.y / CH)},${t.type}`;
      (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(t);
    }
    const m = new Matrix4(), q = new Quaternion(), s = new Vector3(), p = new Vector3(), up = new Vector3(0, 1, 0), c = new Color();
    for (const [key, list] of buckets) {
      const type = Number(key.split(',')[2]);
      const im = new InstancedMesh(geos[type], this.treeMat, list.length);
      list.forEach((t, i) => {
        q.setFromAxisAngle(up, Math.random() * Math.PI * 2);
        s.setScalar(t.size * 1.45);
        p.set(t.x, t.h - 0.1, t.y);
        im.setMatrixAt(i, m.compose(p, q, s));
        im.setColorAt(i, c.setScalar(0.88 + Math.random() * 0.24));
      });
      im.castShadow = true; im.receiveShadow = true;
      im.computeBoundingSphere();
      this.group.add(im);
    }

    // ---- meadow: grass tufts, wildflowers and bushes in 64 m chunks (fade out with distance)
    const tuftMat = new MeshLambertMaterial({ vertexColors: true });
    patch(tuftMat, {
      key: 'tuft', uniforms: { uTime: this.time, uFar: this.tuftFar, ...SEASON_U }, vertPre: 'uniform float uTime, uFar, uBloom, uSnow;',
      vertMain: `
        #ifdef USE_INSTANCING
          vec3 ip = instanceMatrix[3].xyz;
          float camD = distance(cameraPosition, ip);
          transformed *= (1.0 - smoothstep(uFar * 0.6, uFar, camD)) * uBloom * (1.0 - uSnow);
          float sw = position.y * 0.35;
          transformed.x += sin(uTime * 2.1 + ip.x * 0.31 + ip.z * 0.23) * sw;
          transformed.z += cos(uTime * 1.7 + ip.x * 0.19) * sw * 0.6;
        #endif`,
    });
    const flowerGeo = (hex: string) => {
      const stem = colored(at(new CylinderGeometry(0.015, 0.015, 0.4, 3), 0, 0.2, 0), '#4F9A38');
      const head = colored(at(new IcosahedronGeometry(0.08, 0), 0, 0.42, 0), hex);
      return mergeGeometries([stem, head]);
    };
    const bushGeo = mergeGeometries([
      colored(at(new DodecahedronGeometry(0.9, 0), 0, 0.55, 0), '#4E9A3C', 0.12),
      colored(at(new DodecahedronGeometry(0.7, 0), 0.7, 0.45, 0.2), '#5CA647', 0.12),
      colored(at(new DodecahedronGeometry(0.6, 0), -0.6, 0.4, -0.2), '#47903A', 0.12),
    ]);
    bushGeo.computeVertexNormals();
    const kinds: { geo: BufferGeometry; mat: MeshLambertMaterial; n: number; shadow: boolean; scale: [number, number] }[] = [
      { geo: flowerGeo('#FFF7E6'), mat: tuftMat, n: mobile ? 2500 : 5000, shadow: false, scale: [0.8, 1.3] },
      { geo: flowerGeo('#F7D94C'), mat: tuftMat, n: mobile ? 2500 : 5000, shadow: false, scale: [0.8, 1.3] },
      { geo: flowerGeo('#B07BD6'), mat: tuftMat, n: mobile ? 1200 : 2400, shadow: false, scale: [0.8, 1.3] },
      { geo: bushGeo, mat: this.treeMat, n: 900, shadow: true, scale: [0.7, 1.4] },
    ];
    const MC = 256;
    for (const k of kinds) {
      const cells = new Map<string, Matrix4[]>();
      let placed = 0, tries = 0;
      while (placed < k.n && tries < k.n * 4) {
        tries++;
        // clump: flowers and tufts gather in patches
        const x = Math.random() * MAP_SIZE, y = Math.random() * MAP_SIZE;
        if (!meadow(x, y)) continue;
        q.setFromAxisAngle(up, Math.random() * Math.PI * 2);
        s.setScalar(k.scale[0] + Math.random() * (k.scale[1] - k.scale[0]));
        p.set(x, 0, y);
        const key = `${Math.floor(x / MC)},${Math.floor(y / MC)}`;
        (cells.get(key) ?? cells.set(key, []).get(key)!).push(new Matrix4().compose(p, q, s));
        placed++;
      }
      for (const list of cells.values()) {
        const im = new InstancedMesh(k.geo, k.mat, list.length);
        list.forEach((mm, i) => im.setMatrixAt(i, mm));
        im.castShadow = k.shadow; im.receiveShadow = true;
        im.computeBoundingSphere();
        this.group.add(im);
      }
    }

    // ---- grass carpet: a tile of tufts that travels with the camera; a meadow mask hides it
    // on fields, roads, yards and water (vertex texture fetch), and it fades at the tile edge
    {
      const T = 150, N = mobile ? 22000 : 40000;
      const mc = document.createElement('canvas'); mc.width = mc.height = 512;
      const g = mc.getContext('2d')!;
      g.scale(0.5, 0.5);
      g.fillStyle = '#fff'; g.fillRect(0, 0, MAP_SIZE, MAP_SIZE);
      g.fillStyle = '#000';
      g.fillRect(0, 0, MAP_SIZE, 36);
      for (const f of FIELDS) g.fillRect(f.rect.x - 0.5, f.rect.y - 0.5, f.rect.w + 1, f.rect.h + 1);
      for (const pp of POIS) g.fillRect(pp.rect.x - 1, pp.rect.y - 1, pp.rect.w + 2, pp.rect.h + 2);
      for (const pd of PONDS) { g.beginPath(); g.ellipse(pd.x, pd.y, pd.rx + 3, pd.ry + 3, 0, 0, Math.PI * 2); g.fill(); }
      g.strokeStyle = '#000'; g.lineCap = 'round'; g.lineJoin = 'round';
      for (const r of ROADS) { g.beginPath(); r.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.lineWidth = r.width + 4; g.stroke(); }
      g.beginPath(); smoothLine(RIVER.pts).forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.lineWidth = RIVER.width + 10; g.stroke();
      const maskTex = new CanvasTexture(mc);
      const carpetMat = new MeshLambertMaterial({ vertexColors: true });
      patch(carpetMat, {
        key: 'carpet', uniforms: { uTime: this.time, uCam: this.carpetCentre, uMask: { value: maskTex }, uT: { value: T }, uOn: this.carpetOn, ...SEASON_U, ...ATMOS_U, ...GROUND_U },
        vertPre: 'uniform float uTime, uT, uOn, uSnow, uWind; uniform vec2 uCam; uniform sampler2D uMask;',
        fragPre: 'uniform float uAutumn, uWet, uTone;' + CLOUD_GLSL,
        fragColor: `
          diffuseColor.rgb *= 0.25 + 0.75 * uTone; // in step with the ground under them (terrain.ts)
          float cg = clamp((diffuseColor.g - max(diffuseColor.r, diffuseColor.b)) * 5.0, 0.0, 1.0);
          float cl = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.5, 0.22) * (cl / 0.55), cg * uAutumn * 0.75);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), uWet * 0.4) * (1.0 - uWet * 0.18);
          diffuseColor.rgb *= cloudShade(vWPos.xz);`,
        vertMain: `
          #ifdef USE_INSTANCING
            vec3 ip = instanceMatrix[3].xyz;
            vec2 wpos = mod(ip.xz - uCam + 0.5 * uT, uT) + uCam - 0.5 * uT;
            float hh = fract(sin(dot(ip.xz, vec2(12.9898, 78.233))) * 43758.5453);
            float ang = hh * 6.2832, sc = 0.7 + hh * 0.9;
            transformed.xz = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * transformed.xz * sc;
            transformed.y *= sc;
            float m = texture2D(uMask, vec2(wpos.x / ${MAP_SIZE}.0, 1.0 - wpos.y / ${MAP_SIZE}.0)).r;
            float d = distance(uCam, wpos);
            transformed *= (1.0 - smoothstep(uT * 0.3, uT * 0.48, d)) * smoothstep(0.35, 0.75, m) * uOn * (1.0 - uSnow * 0.9);
            float sw = position.y * 0.3 * uWind;
            transformed.x += sin(uTime * 2.1 + wpos.x * 0.31 + wpos.y * 0.23) * sw;
            transformed.z += cos(uTime * 1.7 + wpos.x * 0.19) * sw * 0.6;
            transformed.xz += wpos - ip.xz;
            #ifdef USE_COLOR
              vColor *= 0.8 + 0.4 * fract(hh * 7.13);
            #endif
          #endif`,
      });
      const im = new InstancedMesh(tuftGeometry(), carpetMat, N);
      const mm = new Matrix4();
      for (let i = 0; i < N; i++) im.setMatrixAt(i, mm.makeTranslation(Math.random() * T, 0, Math.random() * T));
      im.frustumCulled = false; im.receiveShadow = true;
      this.group.add(im);
      this.carpet = im;
    }

    // ---- buildings: one merged mesh + one for windows (they glow at night)
    const solid: BufferGeometry[] = [], glass: BufferGeometry[] = [];
    for (const b of BUILDINGS) building(b, solid, glass);
    // pasture fences: posts and two rails
    for (const pa of PASTURES) {
      const r = pa.rect;
      const edges: [number, number, number, number][] = [[r.x, r.y, r.x + r.w, r.y], [r.x + r.w, r.y, r.x + r.w, r.y + r.h], [r.x + r.w, r.y + r.h, r.x, r.y + r.h], [r.x, r.y + r.h, r.x, r.y]];
      for (const [ax, ay, bx, by] of edges) {
        const L = Math.hypot(bx - ax, by - ay), n = Math.ceil(L / 2.6);
        for (let i = 0; i < n; i++) solid.push(colored(at(new BoxGeometry(0.18, 1.2, 0.18), ax + (bx - ax) * i / n, 0.6, ay + (by - ay) * i / n), '#8A6A45'));
        for (const hy of [0.55, 1.0]) {
          const rail = new BoxGeometry(Math.abs(bx - ax) + 0.1 || 0.08, 0.1, Math.abs(by - ay) + 0.1 || 0.08);
          solid.push(colored(at(rail, (ax + bx) / 2, hy, (ay + by) / 2), '#A0805A'));
        }
      }
    }
    // a few hay bales and a water trough in the farmyard for life
    for (const [bx, by] of [[590, 700], [593, 703], [588, 706], [530, 676], [533, 676]]) {
      const bale = new CylinderGeometry(0.75, 0.75, 1.2, 14); bale.rotateZ(Math.PI / 2);
      solid.push(colored(at(bale, bx, 0.75, by), '#E2C46A', 0.06));
    }
    // farmyard dressing: fence on the north, east and south sides (west stays open for
    // the gate), barrels, crates, a woodpile and a water trough
    {
      const yard = POIS.find(pp => pp.kind === 'farmyard')!.rect;
      const fence = (ax: number, ay: number, bx: number, by: number) => {
        const L = Math.hypot(bx - ax, by - ay), n = Math.ceil(L / 3);
        for (let i = 0; i <= n; i++) solid.push(colored(at(new BoxGeometry(0.2, 1.1, 0.2), ax + (bx - ax) * i / n, 0.55, ay + (by - ay) * i / n), '#7A5A3A'));
        for (const hy of [0.45, 0.9]) solid.push(colored(at(new BoxGeometry(Math.abs(bx - ax) + 0.1 || 0.08, 0.12, Math.abs(by - ay) + 0.1 || 0.08), (ax + bx) / 2, hy, (ay + by) / 2), '#9A7650'));
      };
      const x0 = yard.x + 1, y0 = yard.y + 1, x1 = yard.x + yard.w - 1, y1 = yard.y + yard.h - 1;
      fence(x0 + 30, y0, x1, y0); fence(x1, y0, x1, y1); fence(x0 + 70, y1, x1, y1);
      const barrel = (bx: number, by: number, col: string) => {
        solid.push(colored(at(new CylinderGeometry(0.42, 0.42, 1.0, 12), bx, 0.5, by), col));
        solid.push(colored(at(new CylinderGeometry(0.44, 0.44, 0.08, 12), bx, 0.25, by), '#4A4540'));
        solid.push(colored(at(new CylinderGeometry(0.44, 0.44, 0.08, 12), bx, 0.78, by), '#4A4540'));
      };
      for (const [bx, by, c] of [[511, 652, '#3E7FB8'], [512.1, 653, '#3E7FB8'], [511.2, 654.1, '#C8463A'], [578, 712, '#5BAA45'], [579, 713.2, '#5BAA45']] as [number, number, string][]) barrel(bx, by, c);
      for (const [cx, cy, sz] of [[540, 668, 1], [541.2, 668.2, 0.8], [540.5, 669.3, 0.9], [540.6, 668.4, 0.7]]) {
        solid.push(colored(at(new BoxGeometry(sz, sz, sz), cx, sz / 2 + (cx === 540.6 ? 1 : 0), cy), '#B88A55', 0.1));
      }
      // woodpile
      for (let i = 0; i < 18; i++) {
        const log = new CylinderGeometry(0.22, 0.22, 2.4, 8); log.rotateX(Math.PI / 2);
        const row = Math.floor(i / 6), col = i % 6;
        solid.push(colored(at(log, 596 - col * 0.46 - row * 0.23, 0.22 + row * 0.4, 664), '#8E6A45', 0.12));
      }
      // water trough by the pasture
      solid.push(colored(at(new BoxGeometry(3, 0.7, 1.1), 505, 0.35, 796), '#8A8580'));
      solid.push(colored(at(new BoxGeometry(2.7, 0.05, 0.85), 505, 0.66, 796), '#5DB7E8'));
    }
    const sm = new Mesh(mergeGeometries(solid), new MeshLambertMaterial({ vertexColors: true }));
    sm.castShadow = true; sm.receiveShadow = true;
    this.windowMat = new MeshLambertMaterial({ vertexColors: true, emissive: '#FFC870', emissiveIntensity: 0 });
    const gm = new Mesh(mergeGeometries(glass), this.windowMat);
    this.group.add(sm, gm);

    // ---- windmill blades (spin slowly) and mill wheel
    this.blades = new Group();
    const bl: BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) {
      const g = new BoxGeometry(0.35, 7.5, 0.12); g.translate(0, 3.9, 0);
      const sail = new BoxGeometry(1.6, 5.6, 0.06); sail.translate(0.95, 4.4, 0.05);
      const rot = new Matrix4().makeRotationZ(i * Math.PI / 2);
      bl.push(colored(g.applyMatrix4(rot), '#8A6A45'), colored(sail.applyMatrix4(rot), '#F5EFE0'));
    }
    bl.push(colored(new CylinderGeometry(0.5, 0.5, 0.6, 10).rotateX(Math.PI / 2), '#6B4329'));
    const bm = new Mesh(mergeGeometries(bl), new MeshLambertMaterial({ vertexColors: true }));
    bm.castShadow = true;
    this.blades.add(bm);
    const wm = BUILDINGS.find(b => b.kind === 'windmill')!;
    this.blades.position.set(WINDMILL[0] + 2.6, wm.h * 0.86, WINDMILL[1] + 2.6);
    this.blades.rotation.y = Math.PI / 4;
    this.group.add(this.blades);
    const wb = BUILDINGS.find(b => b.kind === 'wheel');
    if (wb) {
      const wg: BufferGeometry[] = [];
      const R = wb.h / 2;
      const ring = new CylinderGeometry(R, R, 1.6, 20, 1, true); ring.rotateX(Math.PI / 2);
      wg.push(colored(ring, '#8A6A45'));
      for (let i = 0; i < 10; i++) {
        const pad = new BoxGeometry(0.2, R * 0.55, 1.7); pad.translate(0, R * 0.78, 0); pad.applyMatrix4(new Matrix4().makeRotationZ(i * Math.PI / 5));
        wg.push(colored(pad, '#A27B52'));
      }
      wg.push(colored(new CylinderGeometry(0.35, 0.35, 2.4, 8).rotateX(Math.PI / 2), '#4A4540'));
      const whm = new Mesh(mergeGeometries(wg), new MeshLambertMaterial({ vertexColors: true }));
      whm.castShadow = true;
      this.wheel = new Group(); this.wheel.add(whm);
      this.wheel.position.set(wb.rect.x + wb.rect.w / 2, R - 0.6, wb.rect.y + wb.rect.h / 2);
      this.wheel.rotation.y = Math.PI / 2;
      this.group.add(this.wheel);
    }
    scene.add(this.group);
  }

  /** density < 1 draws fewer grass tufts (the chase camera sees them up close, so the full carpet is the costliest thing on screen) */
  private carpetN = 0;
  update(t: number, dt: number, night: number, camDist = 200, cx = 0, cy = 0, density = 1) {
    this.time.value = t;
    if (this.carpet) { if (!this.carpetN) this.carpetN = this.carpet.count; this.carpet.count = Math.floor(this.carpetN * density); }
    this.carpetCentre.value.set(cx, cy);
    this.carpetOn.value = camDist < 330 ? 1 : 0;
    if (this.carpet) this.carpet.visible = camDist < 330;
    this.tuftFar.value = Math.min(260, 60 + camDist * 0.9);
    this.blades.children[0].rotation.z -= dt * 0.6;
    if (this.wheel) this.wheel.children[0].rotation.z -= dt * 0.5;
    this.windowMat.emissiveIntensity = night * 1.6;
  }
}
