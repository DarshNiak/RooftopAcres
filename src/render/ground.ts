// Field state painting (§22.6): the 2D look of each field state, used as the soil
// texture under the 3D crop shells and as the distant view of every field.
import { hash2 } from '../sim/rng';
import { PAL } from './palette';
import type { FieldView } from './world';
import type { Rect } from '../data/map';

function speckle(g: CanvasRenderingContext2D, r: Rect, seed: number, col: string, density: number) {
  g.fillStyle = col;
  for (let y = Math.floor(r.y); y < r.y + r.h; y++) for (let x = Math.floor(r.x); x < r.x + r.w; x++) {
    if (hash2(x, y, seed) < density) g.fillRect(x + 0.3, y + 0.3, 0.35, 0.35);
  }
}

/** Field texture by state (§22.6). Rows run along the field's long axis. */
export function paintField(g: CanvasRenderingContext2D, f: FieldView, res: number) {
  const { x, y, w, h } = f.rect;
  const alongX = w >= h;
  const st = f.state;
  let base: string = PAL.stubble;
  if (st === 'CULTIVATED' || st === 'SOWN') base = PAL.cultivated;
  else if (st === 'PLOUGHED') base = PAL.ploughed;
  else if (st === 'GROW1' || st === 'GROW2' || st === 'GROW3' || st === 'READY') base = PAL.cultivated;
  else if (st.startsWith('GRASS')) base = PAL.fieldGrass;
  g.fillStyle = base;
  g.fillRect(x, y, w, h);

  const rows = (period: number, col: string, width: number, jitterSeed = 0) => {
    g.fillStyle = col;
    if (alongX) for (let yy = y + period / 2; yy < y + h; yy += period) g.fillRect(x, yy - width / 2, w, width);
    else for (let xx = x + period / 2; xx < x + w; xx += period) g.fillRect(xx - width / 2, y, width, h);
    void jitterSeed;
  };
  const dots = (period: number, along: number, col: string, size: number, seed: number, chance = 1) => {
    g.fillStyle = col;
    const L = alongX ? w : h, A = alongX ? h : w;
    for (let a = period / 2; a < A; a += period) {
      for (let l = along / 2; l < L; l += along) {
        const hv = hash2(Math.round(a * 10), Math.round(l * 10), seed + f.num);
        if (hv > chance) continue;
        const px = alongX ? x + l : x + a, py = alongX ? y + a : y + l;
        g.fillRect(px - size / 2, py - size / 2, size, size);
      }
    }
  };

  switch (st) {
    case 'STUBBLE':
      speckle(g, f.rect, 40 + f.num, PAL.stubbleDark, 0.18);
      if (res >= 6) dots(1.0, 0.6, PAL.stubbleTick, 0.22, 3, 0.7);
      break;
    case 'CULTIVATED':
      speckle(g, f.rect, 50 + f.num, PAL.cultivatedDark, 0.3);
      speckle(g, f.rect, 60 + f.num, PAL.cultivatedLight, 0.12);
      break;
    case 'PLOUGHED':
      rows(2, PAL.furrow, 0.9);
      break;
    case 'SOWN':
      speckle(g, f.rect, 50 + f.num, PAL.cultivatedDark, 0.25);
      rows(1, PAL.seedRow, 0.18);
      break;
    case 'GROW1':
      rows(1, PAL.seedRow, 0.18);
      dots(1, 0.8, f.cropGreen, 0.35, 7, 0.85);
      break;
    case 'GROW2':
      rows(1, f.cropGreen, 0.5);
      dots(1, 0.6, PAL.leafLight, 0.3, 9, 0.5);
      break;
    case 'GROW3':
      g.fillStyle = f.cropRipe; g.fillRect(x, y, w, h);
      rows(1, f.cropGreen, 0.35);
      dots(1, 0.5, PAL.leafLight, 0.25, 13, 0.35);
      break;
    case 'READY':
      g.fillStyle = f.cropRipe; g.fillRect(x, y, w, h);
      rows(1, f.cropRipeDark, 0.25);
      break;
    case 'GRASS_SHORT':
    case 'GRASS_MID':
    case 'GRASS_READY':
      rows(8, PAL.fieldGrassStripe, 4);
      speckle(g, f.rect, 70 + f.num, PAL.grassLight, 0.15);
      break;
  }
  // soft inner edge
  g.strokeStyle = 'rgba(60,40,20,0.18)'; g.lineWidth = 0.6;
  g.strokeRect(x + 0.3, y + 0.3, w - 0.6, h - 0.6);
}

