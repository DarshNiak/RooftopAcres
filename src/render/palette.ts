// Colour palette (Appendix C) plus the in-between tones the painters need.
export const PAL = {
  grass: '#7CC45A', grassDark: '#73BB52', grassLight: '#86CB64', grassPatch: '#6AB24A', flowerA: '#FFF7E6', flowerB: '#F7D94C',
  pasture: '#86CC60',
  stubble: '#C9B07A', stubbleDark: '#B89C64', stubbleTick: '#E2CC92',
  cultivated: '#8B5E3C', cultivatedDark: '#7A5233', cultivatedLight: '#9C6C47',
  ploughed: '#6B4329', furrow: '#5A3720', seedRow: '#7A5233',
  fieldGrass: '#74BE52', fieldGrassStripe: '#68B048',
  leafLight: '#9FD86E',
  hedge: '#4E8E3A', fence: '#8A6A45',
  asphalt: '#6E6A66', roadEdge: '#5A5652', roadLine: '#F5F0E1',
  gravel: '#B9A98A', gravelEdge: '#A08F6E', paving: '#C8BBA4',
  water: '#5DB7E8', waterDeep: '#4AA3D6', waterLight: '#8FD0F2', foam: '#E6F6FF', shore: '#B9A98A',
  bridge: '#A27B52', bridgeRail: '#6B4C2E',
  panel: '#FFF7E6', outline: '#8A6A45', text: '#3E2F22',
  green: '#5BAA45', coin: '#F2B632', sky: '#7FC8F8', coral: '#F06B5A',
  night: '#2B3A6B',
} as const;

/** Farmer colours (CB-safe 12, Appendix C). */
export const FARMER_COLOURS = ['#E6194B', '#3CB44B', '#FFE119', '#4363D8', '#F58231', '#911EB4', '#42D4F4', '#F032E6', '#BFEF45', '#FABED4', '#469990', '#9A6324'];
/** Colour-blind safe set (Settings → Colour-blind friendly): Okabe–Ito and Paul Tol colours that stay apart
 *  for red-green and blue-yellow colour blindness, alternating light and dark so neighbours differ in brightness too. */
export const FARMER_COLOURS_CB = ['#D55E00', '#56B4E9', '#009E73', '#E69F00', '#0072B2', '#CC79A7', '#332288', '#B8A040', '#882255', '#44AA99', '#5D5D5D', '#117733'];
/** which set colourFor uses (set from the settings) */
export const FARMER_PALETTE = { cb: false };

/** Lighten (amt > 0) or darken (amt < 0) a #rrggbb colour. */
export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (amt >= 0) { r += (255 - r) * amt; g += (255 - g) * amt; b += (255 - b) * amt; }
  else { r *= 1 + amt; g *= 1 + amt; b *= 1 + amt; }
  return '#' + ((1 << 24) | (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)).toString(16).slice(1);
}
